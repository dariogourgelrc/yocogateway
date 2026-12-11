import { markOrderPaidIfPending } from "@/lib/db/orders";
import { fireServerTrackers } from "@/lib/trackers/server-registry";
import { sendConfirmationEmail } from "@/lib/notifications/email";
import { sendWhatsAppConfirmation } from "@/lib/notifications/whatsapp";
import { sendSaleNotification } from "@/lib/notifications/sale-alert";
import type { OrderWithItems, Product, ProductTracker } from "@/lib/supabase/types";

/**
 * Marks a verified order paid and, only if this call is the one that flipped it
 * from pending, sends the buyer email / WhatsApp / sale alert. Whoever gets
 * there first (payment-callback, a webhook, or the upsell charge) delivers;
 * the others are no-ops, so nobody receives two confirmations.
 *
 * `utmify`: also fire UTMify here. Webhooks pass false because they already
 * fire every server tracker themselves.
 */
export async function fulfillPaidOrder(
  order: OrderWithItems,
  product: Product | null,
  trackers: ProductTracker[],
  opts: { utmify: boolean }
): Promise<boolean> {
  const transitioned = await markOrderPaidIfPending(order.id);
  if (!transitioned) return false;

  const paidOrder = { ...order, status: "paid" as const };

  if (opts.utmify) {
    const utmify = trackers.filter((t) => t.type === "utmify");
    if (utmify.length > 0) {
      await fireServerTrackers("orderPaid", paidOrder, utmify).catch((err) =>
        console.error("fulfillPaidOrder: UTMify failed:", err)
      );
    }
  }

  if (product) {
    await Promise.allSettled([
      sendConfirmationEmail(paidOrder, product),
      sendWhatsAppConfirmation(paidOrder, product),
      sendSaleNotification(paidOrder, product),
    ]);
  }

  return true;
}
