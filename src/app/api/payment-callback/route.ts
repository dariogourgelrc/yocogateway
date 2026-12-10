import { NextRequest, NextResponse } from "next/server";
import { getOrderById, updateOrderStatus } from "@/lib/db/orders";
import { getProductById } from "@/lib/db/products";
import { getProductTrackers } from "@/lib/db/product-trackers";
import { fireServerTrackers } from "@/lib/trackers/server-registry";
import { sendConfirmationEmail } from "@/lib/notifications/email";
import { sendWhatsAppConfirmation } from "@/lib/notifications/whatsapp";
import { sendSaleNotification } from "@/lib/notifications/sale-alert";
import { verifyTransaction, isTransactionPaidFor } from "@/lib/paystack/client";
import { getPaystackSecretKey } from "@/lib/paystack/credentials";
import type { OrderWithItems } from "@/lib/supabase/types";

/**
 * Stripe redirects here after payment; the Whop and Paystack embeds call it from the browser.
 * Handles: mark paid → UTMify → email → WhatsApp → pixel Purchase → redirect.
 */
export async function GET(request: NextRequest) {
  const orderId = request.nextUrl.searchParams.get("order_id");
  const redirectTo = request.nextUrl.searchParams.get("redirect_to");
  // Set when the checkout ran inside the popup iframe (public/embed.js)
  const embed = request.nextUrl.searchParams.get("embed") === "1";

  if (!orderId || !redirectTo) {
    return NextResponse.json(
      { error: "Missing order_id or redirect_to" },
      { status: 400 }
    );
  }

  let processedOrder: OrderWithItems | null = null;
  let fbPixelIds: string[] = [];
  let productName = "";

  try {
    const order = await getOrderById(orderId);

    if (order) {
      const [product, trackers] = await Promise.all([
        getProductById(order.product_id),
        getProductTrackers(order.product_id),
      ]);

      // Paystack: the browser's onSuccess is not proof of payment — confirm with
      // Paystack's API (status, amount, currency) before marking the order paid.
      if (product?.payment_provider === "paystack" && order.status !== "paid") {
        let confirmed = false;
        try {
          const secretKey = await getPaystackSecretKey(product);
          if (secretKey) {
            const tx = await verifyTransaction(secretKey, order.yoco_payment_id || order.id);
            confirmed = isTransactionPaidFor(tx, order);
          }
        } catch (err) {
          console.error("payment-callback: Paystack verification failed:", err);
        }
        if (!confirmed) {
          return NextResponse.json({ error: "Payment not confirmed" }, { status: 402 });
        }
      }

      processedOrder = order;

      if (order.status !== "paid") {
        await updateOrderStatus(order.id, "paid");
      }

      productName = product?.name || "";

      // Client-side Facebook pixel IDs — fired via HTML below before redirecting
      fbPixelIds = trackers
        .filter((t) => t.type === "facebook" && t.side === "client")
        .map((t) => t.tracker_id);

      // UTMify fires here (guaranteed — payment-callback always runs after Stripe redirect).
      // Facebook CAPI fires only from the Stripe webhook to avoid FB double-counting.
      const utmifyTrackers = trackers.filter((t) => t.type === "utmify");
      if (utmifyTrackers.length > 0) {
        await fireServerTrackers("orderPaid", order, utmifyTrackers).catch((err) =>
          console.error("payment-callback: UTMify failed:", err)
        );
      }

      await Promise.allSettled([
        sendConfirmationEmail(order, product),
        sendWhatsAppConfirmation(order, product),
        sendSaleNotification(order, product),
      ]).catch((err) =>
        console.error("payment-callback: notification failed:", err)
      );
    }
  } catch (err) {
    console.error("payment-callback: error processing order:", err);
  }

  // Build final URL with buyer prefill + UTM carry-forward
  let finalUrl = redirectTo;
  if (processedOrder) {
    try {
      const url = new URL(redirectTo);
      url.searchParams.set("prefill_name", processedOrder.buyer_name);
      url.searchParams.set("prefill_email", processedOrder.buyer_email);
      url.searchParams.set("prefill_phone", processedOrder.buyer_phone);

      const tp = processedOrder.tracking_params as unknown as Record<string, string | null>;
      for (const key of ["src", "sck", "utm_source", "utm_campaign", "utm_medium", "utm_content", "utm_term"]) {
        if (tp[key]) url.searchParams.set(key, tp[key]);
      }

      finalUrl = url.toString();
    } catch {
      // ignore — redirect without prefill
    }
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
