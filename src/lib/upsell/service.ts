import { getProductById, getProductBySlug, type ResolvedProduct } from "@/lib/db/products";
import {
  acquireChargeLock,
  createOrder,
  getOrderById,
  getOrderByUpsellToken,
  getUpsellOrder,
  releaseChargeLock,
  updateOrderFields,
} from "@/lib/db/orders";
import { createOrderItems } from "@/lib/db/order-items";
import { getProductTrackers } from "@/lib/db/product-trackers";
import { getPaystackSecretKey, getPaystackSplitCode } from "@/lib/paystack/credentials";
import {
  chargeAuthorization,
  initializeTransaction,
  isTransactionPaidFor,
  resolvePaystackCurrency,
  verifyTransaction,
  type PaystackTransaction,
} from "@/lib/paystack/client";
import { fulfillPaidOrder } from "@/lib/orders/fulfill";
import { generateEventId } from "@/lib/utils/event-id";
import { resolveOfferPrice, safeNextUrl } from "./offer";
import { withUpsellToken } from "./token";
import type { Order, Product, ProductWithBumpsAndTrackers } from "@/lib/supabase/types";

/**
 * One-click upsell (see UPSELL.md). The buyer's first purchase left a Paystack
 * card authorization on their order and a short-lived token in the upsell page
 * URL. Accepting an offer charges that card again — no card or personal details
 * typed. When the card can't be charged silently, the buyer gets Paystack's popup
 * for the offer with everything pre-filled.
 */

export interface PurchaseInfo {
  value: number; // major units
  currency: string;
  event_id: string;
  content_name: string;
  pixel_ids: string[];
}

export type UpsellResult =
  | { status: "paid" | "already_paid"; order_id: string; next_url: string; purchase?: PurchaseInfo }
  | { status: "processing"; order_id: string; next_url: string }
  | { status: "action_required"; order_id: string; access_code: string }
  | { status: "error"; code: string; message: string; httpStatus: number };

const IN_FLIGHT = ["pending", "processing", "ongoing", "queued"];

function fail(code: string, message: string, httpStatus = 400): UpsellResult {
  return { status: "error", code, message, httpStatus };
}

interface Context {
  parent: Order;
  parentProduct: Product;
  token: string;
  appUrl: string;
  next: string | null;
}

async function loadContext(token: unknown, next: unknown, appUrl: string): Promise<Context | UpsellResult> {
  if (typeof token !== "string" || token.length < 16) {
    return fail("missing_token", "This offer link has no buyer token.", 401);
  }
  const parent = await getOrderByUpsellToken(token);
  if (!parent) return fail("expired", "This offer has expired.", 401);
  if (parent.status !== "paid") return fail("not_paid", "The original purchase isn't paid.", 403);

  const parentProduct = await getProductById(parent.product_id).catch(() => null);
  if (!parentProduct) return fail("not_found", "Original product not found.", 404);

  return { parent, parentProduct, token, appUrl, next: safeNextUrl(next) };
}

function isResult(value: Context | UpsellResult): value is UpsellResult {
  return "status" in value;
}

function nextUrlFor(ctx: Context, offer: Product, child: Order): string {
  const destination =
    ctx.next ||
    offer.upsell_url ||
    `${ctx.appUrl}/checkout/${offer.slug}/success?lang=${offer.checkout_language}&order_id=${child.id}`;
  // Keep the token on external pages so the next offer is one click too
  return destination.startsWith(ctx.appUrl) ? destination : withUpsellToken(destination, ctx.token);
}

function purchaseInfo(child: Order, offer: ProductWithBumpsAndTrackers): PurchaseInfo {
  const trackers = offer.product_trackers || [];
  return {
    value: child.total_amount / 100,
    currency: child.currency,
    event_id: ((child.tracking_params as unknown as Record<string, unknown>)?.event_id as string) || child.id,
    content_name: offer.name,
    pixel_ids: trackers.filter((t) => t.type === "facebook" && t.side === "client").map((t) => t.tracker_id),
  };
}

/**
 * Marks the upsell order paid + UTMify + email/WhatsApp (once). Facebook CAPI and
 * the other server trackers fire from the Paystack webhook, same as the main checkout.
 */
async function finalize(child: Order, offer: Product): Promise<void> {
  const full = await getOrderById(child.id);
  if (!full) return;
  const trackers = await getProductTrackers(offer.id);
  await fulfillPaidOrder(full, offer, trackers, { utmify: true });
}

/** Finds or creates the pending order for this offer, copying the buyer's details. */
async function getOrCreateChild(ctx: Context, offer: ResolvedProduct): Promise<Order | UpsellResult> {
  const existing = await getUpsellOrder(ctx.parent.id, offer.id);
  if (existing) return existing;

  if (offer.type === "physical" && !ctx.parent.shipping_address) {
    return fail("shipping_required", "This offer needs a delivery address the first purchase didn't have.");
  }

  const { amount, currency } = resolveOfferPrice(offer, ctx.parent.currency, !!offer.activeOffer);
  try {
    resolvePaystackCurrency(currency);
  } catch {
    return fail("currency", `Currency ${currency} is not supported by Paystack.`);
  }

  try {
    const child = await createOrder({
      product_id: offer.id,
      yoco_payment_id: null,
      status: "pending",
      buyer_name: ctx.parent.buyer_name,
      buyer_email: ctx.parent.buyer_email,
      buyer_phone: ctx.parent.buyer_phone,
      total_amount: amount,
      currency,
      tracking_params: { ...ctx.parent.tracking_params, event_id: generateEventId() } as Order["tracking_params"],
      shipping_address: offer.type === "physical" ? ctx.parent.shipping_address : null,
      parent_order_id: ctx.parent.id,
    });
    await createOrderItems([
      { order_id: child.id, type: "product", reference_id: offer.id, name: offer.name, price: amount },
    ]);
    return child;
  } catch (err) {
    // Two clicks raced: the other request created it (unique parent+product index)
    const raced = await getUpsellOrder(ctx.parent.id, offer.id);
    if (raced) return raced;
    throw err;
  }
}

async function openPopup(
  ctx: Context,
  child: Order,
  secretKey: string,
  splitCode: string | null
): Promise<UpsellResult> {
  const reference = `${child.id}-${Date.now().toString(36)}p`;
  const tx = await initializeTransaction({
    secretKey,
    email: ctx.parent.buyer_email,
    amountInCents: child.total_amount,
    currency: resolvePaystackCurrency(child.currency),
    reference,
    splitCode,
    metadata: { order_id: child.id, parent_order_id: ctx.parent.id, upsell: true },
  });
  await updateOrderFields(child.id, { yoco_payment_id: reference });
  return { status: "action_required", order_id: child.id, access_code: tx.access_code };
}

export async function chargeUpsell(input: {
  token: unknown;
  offer: unknown;
  next?: unknown;
  appUrl: string;
}): Promise<UpsellResult> {
  const ctx = await loadContext(input.token, input.next, input.appUrl);
  if (isResult(ctx)) return ctx;

  if (typeof input.offer !== "string" || !input.offer.trim()) {
    return fail("missing_offer", "data-upsell needs the offer's slug.");
  }
  const offer = await getProductBySlug(input.offer.trim()).catch(() => null);
  if (!offer) return fail("offer_not_found", `No offer with slug "${input.offer}".`, 404);

  // Only the same merchant's offers can charge this buyer's card
  if (!offer.user_id || offer.user_id !== ctx.parentProduct.user_id) {
    return fail("offer_not_allowed", "This offer belongs to another account.", 403);
  }
  if (offer.payment_provider !== "paystack") {
    return fail("offer_not_paystack", "One-click offers must use Paystack as the payment provider.");
  }
  const offerKey = await getPaystackSecretKey(offer);
  if (!offerKey) return fail("not_configured", "Paystack isn't configured for this offer.", 500);
  // The offer's own split — upsells land in the offer's subaccount(s)
  const offerSplit = await getPaystackSplitCode(offer);

  const childOrResult = await getOrCreateChild(ctx, offer);
  if ("status" in childOrResult && (childOrResult as UpsellResult).status === "error") {
    return childOrResult as UpsellResult;
  }
  const child = childOrResult as Order;

  if (child.status === "paid") {
    return { status: "already_paid", order_id: child.id, next_url: nextUrlFor(ctx, offer, child) };
  }

  if (!(await acquireChargeLock(child.id))) {
    return { status: "processing", order_id: child.id, next_url: nextUrlFor(ctx, offer, child) };
  }

  try {
    // A saved card only works with the Paystack account that created it
    const parentKey = await getPaystackSecretKey(ctx.parentProduct);
    const canChargeSilently =
      !!ctx.parent.payment_authorization_code &&
      ctx.parent.payment_authorization_reusable &&
      parentKey === offerKey;

    if (canChargeSilently) {
      const reference = `${child.id}-${Date.now().toString(36)}`;
      await updateOrderFields(child.id, { yoco_payment_id: reference });

      let tx: (PaystackTransaction & { paused?: boolean }) | null = null;
      try {
        tx = await chargeAuthorization({
          secretKey: offerKey,
          authorizationCode: ctx.parent.payment_authorization_code!,
          email: ctx.parent.buyer_email,
          amountInCents: child.total_amount,
          currency: resolvePaystackCurrency(child.currency),
          reference,
          splitCode: offerSplit,
          metadata: { order_id: child.id, parent_order_id: ctx.parent.id, upsell: true },
        });
      } catch (err) {
        console.error("Upsell: charge_authorization failed:", err);
        // The charge may still have gone through (e.g. timeout) — never risk a
        // second charge through the popup without checking first.
        tx = await verifyTransaction(offerKey, reference).catch(() => null);
      }

      if (tx && tx.status === "success" && isTransactionPaidFor(tx, child)) {
        await finalize(child, offer);
        return {
          status: "paid",
          order_id: child.id,
          next_url: nextUrlFor(ctx, offer, child),
          purchase: purchaseInfo(child, offer),
        };
      }
      if (tx && IN_FLIGHT.includes(tx.status) && !tx.paused) {
        // Paystack is still processing — the webhook will confirm and email the buyer
        return { status: "processing", order_id: child.id, next_url: nextUrlFor(ctx, offer, child) };
      }
      // failed / paused (bank wants the customer) / unknown → ask the customer
    }

    return await openPopup(ctx, child, offerKey, offerSplit);
  } finally {
    await releaseChargeLock(child.id).catch(() => {});
  }
}

/** After the popup fallback reports success: verify with Paystack, then finalize. */
export async function confirmUpsell(input: {
  token: unknown;
  orderId: unknown;
  next?: unknown;
  appUrl: string;
}): Promise<UpsellResult> {
  const ctx = await loadContext(input.token, input.next, input.appUrl);
  if (isResult(ctx)) return ctx;

  if (typeof input.orderId !== "string") return fail("missing_order", "order_id is required.");
  const child = await getOrderById(input.orderId).catch(() => null);
  if (!child || child.parent_order_id !== ctx.parent.id) {
    return fail("not_found", "Upsell order not found.", 404);
  }
  const offer = await getProductById(child.product_id).catch(() => null);
  if (!offer) return fail("offer_not_found", "Offer not found.", 404);

  if (child.status === "paid") {
    return { status: "already_paid", order_id: child.id, next_url: nextUrlFor(ctx, offer, child) };
  }

  const offerKey = await getPaystackSecretKey(offer);
  if (!offerKey || !child.yoco_payment_id) return fail("not_confirmed", "Payment not confirmed.", 402);

  const tx = await verifyTransaction(offerKey, child.yoco_payment_id).catch(() => null);
  if (!tx || !isTransactionPaidFor(tx, child)) {
    return fail("not_confirmed", "Payment not confirmed.", 402);
  }

  await finalize(child, offer);
  return {
    status: "paid",
    order_id: child.id,
    next_url: nextUrlFor(ctx, offer, child),
    purchase: purchaseInfo(child, offer),
  };
}
