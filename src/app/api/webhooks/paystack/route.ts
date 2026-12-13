import { NextRequest, NextResponse } from "next/server";
import { fulfillPaidOrder } from "@/lib/orders/fulfill";
import { verifyPaystackSignature, type PaystackWebhookEvent } from "@/lib/paystack/verify-webhook";
import { appliedSplitCode, isTransactionPaidFor } from "@/lib/paystack/client";
import { getPaystackSecretKey } from "@/lib/paystack/credentials";
import { getOrderById, getOrderByPaymentId, updateOrderFields } from "@/lib/db/orders";
import { getProductById } from "@/lib/db/products";
import { getProductTrackers } from "@/lib/db/product-trackers";
import { fireServerTrackers } from "@/lib/trackers/server-registry";

/**
 * One webhook URL for every Paystack account on the platform.
 *
 * Paystack signs with the merchant's secret key, and products can override the
 * account-level key — so we read the reference first, find the order, resolve
 * the key that created it, and only then verify the signature. Nothing is acted
 * on before the signature checks out.
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get("x-paystack-signature");

    let event: PaystackWebhookEvent;
    try {
      event = JSON.parse(rawBody) as PaystackWebhookEvent;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const reference = event?.data?.reference;
    if (!reference) {
      return NextResponse.json({ received: true });
    }

    // Our order id is the Paystack reference (see /api/checkout/[productId]); upsell
    // attempts use "<order id>-<suffix>" and carry the order id in metadata.
    const metadata =
      event.data.metadata && typeof event.data.metadata === "object" ? event.data.metadata : {};
    const metaOrderId = typeof metadata.order_id === "string" ? metadata.order_id : null;
    const order =
      (await getOrderByPaymentId(reference)) ??
      (await getOrderById(reference).catch(() => null)) ??
      (metaOrderId ? await getOrderById(metaOrderId).catch(() => null) : null);
    if (!order) {
      // Same Paystack account may be used outside this platform — acknowledge so it doesn't retry
      return NextResponse.json({ received: true, ignored: "unknown reference" });
    }

    const product = await getProductById(order.product_id);
    const secretKey = product ? await getPaystackSecretKey(product) : null;
    if (!secretKey || !verifyPaystackSignature(rawBody, signature, secretKey)) {
      console.error(`Paystack webhook: invalid signature for order ${order.id}`);
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    if (event.event !== "charge.success") {
      return NextResponse.json({ received: true });
    }

    const tx = {
      status: (event.data.status || "") as "success",
      amount: Number(event.data.amount),
      currency: String(event.data.currency || ""),
    };
    if (!isTransactionPaidFor(tx, order)) {
      console.error(
        `Paystack webhook: charge for order ${order.id} doesn't match (got ${tx.amount} ${tx.currency}, expected ${order.total_amount} ${order.currency})`
      );
      return NextResponse.json({ received: true, ignored: "amount mismatch" });
    }

    // Save the card for one-click upsells if the payment-callback didn't get to it
    const auth = event.data.authorization;
    if (auth?.authorization_code && !order.payment_authorization_code) {
      await updateOrderFields(order.id, {
        payment_authorization_code: auth.authorization_code,
        payment_authorization_reusable: !!auth.reusable,
      }).catch((err) => console.error("Paystack webhook: saving authorization failed:", err));
    }

    const split = appliedSplitCode(event.data);
    if (split && split !== order.payment_split_code) {
      await updateOrderFields(order.id, { payment_split_code: split }).catch((err) =>
        console.error("Paystack webhook: saving split code failed:", err)
      );
    }

    // Mark paid + buyer email/WhatsApp, unless payment-callback already did
    await fulfillPaidOrder(order, product, [], { utmify: false });

    const trackers = await getProductTrackers(order.product_id);
    await fireServerTrackers("orderPaid", order, trackers).catch((err) =>
      console.error("Server tracker onOrderPaid failed:", err)
    );

    return NextResponse.json({ received: true, order_id: order.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("Paystack webhook error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
