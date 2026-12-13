import { NextRequest, NextResponse } from "next/server";
import { getOrderById, updateOrderFields } from "@/lib/db/orders";
import { getProductById } from "@/lib/db/products";
import { getProductTrackers } from "@/lib/db/product-trackers";
import { verifyOrderPayment } from "@/lib/payments/verify-order-payment";
import { fulfillPaidOrder } from "@/lib/orders/fulfill";
import { issueUpsellToken, withUpsellToken } from "@/lib/upsell/token";
import type { OrderWithItems } from "@/lib/supabase/types";

/**
 * Stripe redirects here after payment; the Whop and Paystack embeds call it from
 * the browser with `format=json`.
 *
 * Handles: verify with the provider → mark paid → UTMify / email / WhatsApp
 * (once, see fulfillPaidOrder) → save Paystack card for one-click upsells →
 * upsell token → pixel Purchase → redirect.
 *
 * Not confirmed yet? The buyer goes to /checkout/[slug]/confirming, which keeps
 * polling this route with `format=json&fallback=1`. Those 402 answers carry a
 * `fallback_url` (upsell page with its token) so the buyer can move on to the
 * offers while the provider/webhook catches up — the token only charges once
 * the order is really paid.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const orderId = params.get("order_id");
  const json = params.get("format") === "json";
  // Set when the checkout ran inside the popup iframe (public/embed.js)
  const embed = params.get("embed") === "1";
  const stripeSessionId = params.get("session_id");
  // The confirming screen wants a destination even while the payment is unconfirmed
  const wantsFallback = json && params.get("fallback") === "1";
  let redirectTo = params.get("redirect_to");

  if (!orderId || (!redirectTo && !json)) {
    return NextResponse.json(
      { error: "Missing order_id or redirect_to" },
      { status: 400 }
    );
  }

  let processedOrder: OrderWithItems | null = null;
  let fbPixelIds: string[] = [];
  let productName = "";
  let upsellToken: string | null = null;

  const order = await getOrderById(orderId).catch(() => null);
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  const [product, trackers] = await Promise.all([
    getProductById(order.product_id).catch(() => null),
    getProductTrackers(order.product_id),
  ]);

  // Browser-driven calls decide the destination server-side (never trust the page)
  if (json || !redirectTo) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
    const lang = params.get("lang") || product?.checkout_language || "en";
    redirectTo =
      product?.upsell_url ||
      `${appUrl}/checkout/${product?.slug}/success?lang=${lang}&order_id=${order.id}`;
  }

  // Reaching this URL is not proof of payment — ask the provider first.
  if (order.status !== "paid") {
    if (!product) {
      return NextResponse.json({ error: "Payment not confirmed" }, { status: 402 });
    }
    let verified = false;
    try {
      // A Stripe session id means a Stripe checkout (the Espyral store always uses
      // Stripe, whatever provider the product has selected)
      const verifyAs = stripeSessionId ? { ...product, payment_provider: "stripe" as const } : product;
      const result = await verifyOrderPayment(order, verifyAs, { stripeSessionId });
      verified = result.paid;
      if (verified && result.splitCode && result.splitCode !== order.payment_split_code) {
        await updateOrderFields(order.id, { payment_split_code: result.splitCode }).catch((err) =>
          console.error("payment-callback: saving split code failed:", err)
        );
      }
      if (verified && result.authorization?.authorization_code) {
        await updateOrderFields(order.id, {
          payment_authorization_code: result.authorization.authorization_code,
          payment_authorization_reusable: !!result.authorization.reusable,
        }).catch((err) => console.error("payment-callback: saving authorization failed:", err));
      }
    } catch (err) {
      console.error("payment-callback: payment verification failed:", err);
    }
    if (!verified) {
      if (json) {
        let fallbackUrl: string | undefined;
        if (wantsFallback) {
          // Upsell token is safe to hand out now: the charge endpoints refuse it
          // until the order is marked paid (by a later poll or the webhook).
          const token =
            product.upsell_url && redirectTo === product.upsell_url
              ? await issueUpsellToken(order).catch(() => null)
              : null;
          fallbackUrl = buildDestinationUrl(redirectTo!, order, token);
        }
        return NextResponse.json(
          { error: "Payment not confirmed", pending: order.status !== "failed", fallback_url: fallbackUrl },
          { status: 402 }
        );
      }
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
      if (order.status === "failed") {
        return NextResponse.redirect(`${appUrl}/checkout/${product.slug}/cancel`);
      }
      // The provider sent the buyer back, so they finished paying — its record is
      // just lagging (or the payment is still processing). Wait for it on screen.
      const confirming = new URL(`${appUrl}/checkout/${product.slug}/confirming`);
      for (const key of ["order_id", "session_id", "redirect_to", "embed", "lang"]) {
        const value = params.get(key);
        if (value) confirming.searchParams.set(key, value);
      }
      return NextResponse.redirect(confirming.toString());
    }
  }

  try {
    processedOrder = order;
    productName = product?.name || "";

    // Client-side Facebook pixel IDs — fired via HTML below before redirecting
    fbPixelIds = trackers
      .filter((t) => t.type === "facebook" && t.side === "client")
      .map((t) => t.tracker_id);

    // Mark paid + UTMify + email/WhatsApp — only if a webhook hasn't already.
    // Facebook CAPI fires only from the webhooks to avoid FB double-counting.
    await fulfillPaidOrder(order, product, trackers, { utmify: true });

    // One-click upsell: the upsell page gets a short-lived token identifying this buyer
    if (product?.upsell_url && redirectTo === product.upsell_url) {
      upsellToken = await issueUpsellToken(order);
    }
  } catch (err) {
    console.error("payment-callback: error processing order:", err);
  }

  const finalUrl = processedOrder
    ? buildDestinationUrl(redirectTo!, processedOrder, upsellToken)
    : redirectTo!;

  if (json) {
    return NextResponse.json({ ok: true, order_id: order.id, redirect_url: finalUrl });
  }

  // Fire browser-side Facebook pixel Purchase before redirecting.
  // This ensures Purchase fires even when redirecting to an upsell URL
  // (which would skip the success page where the pixel would otherwise fire).
  const pixel =
    fbPixelIds.length > 0 && processedOrder
      ? {
          pixelIds: fbPixelIds,
          totalAmountCents: processedOrder.total_amount,
          currency: processedOrder.currency,
          eventId:
            ((processedOrder.tracking_params as unknown as Record<string, unknown>)?.event_id as string) ||
            processedOrder.id,
          productName,
        }
      : null;

  if (pixel || embed) {
    return new NextResponse(buildRedirectHtml(finalUrl, pixel, embed), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  return NextResponse.redirect(finalUrl);
}

/** Destination + buyer prefill + UTM carry-forward + one-click upsell token. */
function buildDestinationUrl(destination: string, order: OrderWithItems, upsellToken: string | null): string {
  let finalUrl = destination;
  try {
    const url = new URL(destination);
    url.searchParams.set("prefill_name", order.buyer_name);
    url.searchParams.set("prefill_email", order.buyer_email);
    url.searchParams.set("prefill_phone", order.buyer_phone);

    const tp = (order.tracking_params ?? {}) as unknown as Record<string, string | null>;
    for (const key of ["src", "sck", "utm_source", "utm_campaign", "utm_medium", "utm_content", "utm_term"]) {
      if (tp[key]) url.searchParams.set(key, tp[key]);
    }

    finalUrl = url.toString();
  } catch {
    // ignore — redirect without prefill
  }
  return upsellToken ? withUpsellToken(finalUrl, upsellToken) : finalUrl;
}

interface PixelPurchase {
  pixelIds: string[];
  totalAmountCents: number;
  currency: string;
  eventId: string;
  productName: string;
}

function buildRedirectHtml(
  redirectUrl: string,
  pixel: PixelPurchase | null,
  embed: boolean
): string {
  let pixelScript = "";
  if (pixel) {
    const inits = pixel.pixelIds
      .map((id) => `fbq('init',${JSON.stringify(id)});`)
      .join("");
    const purchasePayload = JSON.stringify({
      value: parseFloat((pixel.totalAmountCents / 100).toFixed(2)),
      currency: pixel.currency,
      content_name: pixel.productName,
      eventID: pixel.eventId,
    });
    pixelScript = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
${inits}fbq('track','Purchase',${purchasePayload});`;
  }

  const url = JSON.stringify(redirectUrl).replace(/</g, "\\u003c");

  // Inside the popup iframe, the host page (embed.js) navigates the top window.
  // If the page isn't framed (or nobody answers), fall back to a normal redirect.
  const redirectScript = embed
    ? `setTimeout(function(){
  if (window.parent !== window) {
    window.parent.postMessage({ type: "checkout-embed:redirect", url: ${url} }, "*");
    setTimeout(function(){ window.location.replace(${url}); }, 4000);
  } else {
    window.location.replace(${url});
  }
},300);`
    : `setTimeout(function(){window.location.replace(${url});},300);`;

  const safeRedirectUrl = redirectUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const metaRefresh = embed
    ? ""
    : `<meta http-equiv="refresh" content="1;url=${safeRedirectUrl}">`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8">
${metaRefresh}
<script>
${pixelScript}
${redirectScript}
</script>
</head><body></body></html>`;
}
