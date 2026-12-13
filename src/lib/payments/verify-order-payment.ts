import Stripe from "stripe";
import { getUserSettings } from "@/lib/db/user-settings";
import { getWhopClient } from "@/lib/whop/sdk";
import { verifyTransaction, isTransactionPaidFor, appliedSplitCode, type PaystackAuthorization } from "@/lib/paystack/client";
import { getPaystackSecretKey } from "@/lib/paystack/credentials";
import type { Order, Product } from "@/lib/supabase/types";

export interface PaymentVerification {
  paid: boolean;
  /** Paystack only: saved card for one-click upsells */
  authorization?: PaystackAuthorization | null;
  /** Paystack only: split / subaccount the payment went through */
  splitCode?: string | null;
}

/**
 * Asks the payment provider whether an order was really paid. The browser
 * reaching /api/payment-callback is never proof on its own — anyone can open
 * that URL with an order id.
 */
export async function verifyOrderPayment(
  order: Order,
  product: Product,
  opts: { stripeSessionId?: string | null } = {}
): Promise<PaymentVerification> {
  switch (product.payment_provider) {
    case "paystack":
      return verifyPaystack(order, product);
    case "whop":
      return { paid: await verifyWhop(order, product) };
    default:
      return { paid: await verifyStripe(order, product, opts.stripeSessionId) };
  }
}

async function verifyPaystack(order: Order, product: Product): Promise<PaymentVerification> {
  const secretKey = await getPaystackSecretKey(product);
  if (!secretKey) return { paid: false };
  const tx = await verifyTransaction(secretKey, order.yoco_payment_id || order.id);
  return {
    paid: isTransactionPaidFor(tx, order),
    authorization: tx.authorization ?? null,
    splitCode: appliedSplitCode(tx),
  };
}

async function verifyStripe(order: Order, product: Product, sessionId?: string | null): Promise<boolean> {
  // Stripe's return_url carries the session id; it must be the one created for this order
  if (!sessionId || (order.yoco_payment_id && sessionId !== order.yoco_payment_id)) return false;

  let secretKey = product.stripe_secret_key;
  if (!secretKey && product.user_id) {
    secretKey = (await getUserSettings(product.user_id))?.stripe_secret_key || null;
  }
  if (!secretKey) return false;

  const stripe = new Stripe(secretKey, { apiVersion: "2026-02-25.clover" });
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const sameOrder = session.id === order.yoco_payment_id || session.metadata?.orderId === order.id;
  return sameOrder && session.payment_status === "paid";
}

async function verifyWhop(order: Order, product: Product): Promise<boolean> {
  if (!order.yoco_payment_id) return false;

  let apiKey = product.whop_api_key;
  let companyId = product.whop_company_id;
  if ((!apiKey || !companyId) && product.user_id) {
    const settings = await getUserSettings(product.user_id);
    apiKey = settings?.whop_api_key || null;
    companyId = settings?.whop_company_id || null;
  }
  if (!apiKey || !companyId) return false;

  const client = getWhopClient(apiKey);
  const page = await client.payments.list({
    company_id: companyId,
    checkout_configuration_ids: [order.yoco_payment_id],
  });
  for (const payment of page.data) {
    if (payment.status === "paid" || payment.substatus === "succeeded") return true;
  }
  return false;
}
