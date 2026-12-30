import { NextRequest, NextResponse } from "next/server";
import { getProductById } from "@/lib/db/products";
import { getOfferById } from "@/lib/db/product-offers";
import { getOrderBumps } from "@/lib/db/order-bumps";
import { getProductTrackers } from "@/lib/db/product-trackers";
import { createOrder } from "@/lib/db/orders";
import { createOrderItems } from "@/lib/db/order-items";
import { getUserSettings } from "@/lib/db/user-settings";
import { createStripeSession } from "@/lib/stripe/create-session";
import { createWhopSession, resolveWhopCurrency } from "@/lib/whop/create-session";
import { initializeTransaction, resolvePaystackCurrency } from "@/lib/paystack/client";
import { getPaystackSecretKey, getPaystackSplitCode } from "@/lib/paystack/credentials";
import { fireServerTrackers } from "@/lib/trackers/server-registry";
import { createServerClient } from "@/lib/supabase/server";
import type {
  CreateOrderRequest,
  OrderItemInsert,
  TrackingParams,
} from "@/lib/supabase/types";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ productId: string }> }
) {
  try {
    const { productId } = await params;
    const body: CreateOrderRequest = await request.json();

    // Sanitize inputs
    const buyerName = (body.buyer_name || "").trim();
    const buyerEmail = (body.buyer_email || "").trim().toLowerCase();
    const buyerPhone = (body.buyer_phone || "").trim();

    // Only the email is required: payment providers (Paystack) need it to charge.
    // Name and phone are optional — without a phone there is no WhatsApp confirmation.
    if (!buyerEmail) {
      return NextResponse.json(
        { error: "Missing required field: buyer_email" },
        { status: 400 }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(buyerEmail)) {
      return NextResponse.json(
        { error: "Invalid email address" },
        { status: 400 }
      );
    }

    // Fetch product
    const product = await getProductById(productId);
    const allBumps = await getOrderBumps(productId);
    const trackers = await getProductTrackers(productId);

    // Resolve payment credentials for the product's active provider:
    // product-level override takes priority over the owner's account-level settings.
    const provider = product.payment_provider || "stripe";

    let stripeSecretKey = "";
    let stripePublishableKey = "";
    let whopApiKey = "";
    let whopCompanyId = "";
    let paystackSecretKey = "";

    if (provider === "paystack") {
      const key = await getPaystackSecretKey(product);
      if (!key) {
        return NextResponse.json(
          { error: "Payment not configured for this product" },
          { status: 500 }
        );
      }
      paystackSecretKey = key;
    } else if (provider === "whop") {
      if (product.whop_api_key && product.whop_company_id) {
        whopApiKey = product.whop_api_key;
        whopCompanyId = product.whop_company_id;
      } else {
        if (!product.user_id) {
          return NextResponse.json(
            { error: "Product has no owner configured" },
            { status: 500 }
          );
        }
        const userSettings = await getUserSettings(product.user_id);
        if (!userSettings?.whop_api_key || !userSettings?.whop_company_id) {
          return NextResponse.json(
            { error: "Payment not configured for this product" },
            { status: 500 }
          );
        }
        whopApiKey = userSettings.whop_api_key;
        whopCompanyId = userSettings.whop_company_id;
      }
    } else if (product.stripe_secret_key && product.stripe_publishable_key) {
      stripeSecretKey = product.stripe_secret_key;
      stripePublishableKey = product.stripe_publishable_key;
    } else {
      if (!product.user_id) {
        return NextResponse.json(
          { error: "Product has no owner configured" },
          { status: 500 }
        );
      }
      const userSettings = await getUserSettings(product.user_id);
      if (!userSettings?.stripe_secret_key) {
        return NextResponse.json(
          { error: "Payment not configured for this product" },
          { status: 500 }
        );
      }
      stripeSecretKey = userSettings.stripe_secret_key;
      stripePublishableKey = userSettings.stripe_publishable_key;
    }

    // For physical products, require shipping address
    if (product.type === "physical") {
      const addr = body.shipping_address;
      if (!addr?.address_line || !addr?.city || !addr?.postal_code || !addr?.country) {
        return NextResponse.json(
          { error: "Shipping address is required for physical products" },
          { status: 400 }
        );
      }
    }

    // Resolve currency and price (regional pricing support)
    let activeCurrency = product.currency;
    let basePrice = product.price;
    if (
      body.currency &&
      body.currency !== product.currency &&
      product.regional_pricing?.[body.currency]
    ) {
      activeCurrency = body.currency;
      basePrice = product.regional_pricing[body.currency];
    }

    // If an offer is specified, use its fixed price (overrides regional/custom pricing).
    let hasValidOffer = false;
    if (body.offer_id) {
      const offer = await getOfferById(body.offer_id);
      if (offer && offer.product_id === productId) {
        basePrice = offer.price;
        hasValidOffer = true;
      }
    }

    // Buyer-selected amounts are accepted only for enabled products, and are
    // always validated server-side in minor currency units (2.00 minimum).
    if (product.pay_what_you_want && !hasValidOffer) {
      if (
        !Number.isSafeInteger(body.custom_price) ||
        (body.custom_price as number) < 200
      ) {
        return NextResponse.json(
          { error: "The selected price must be at least 2.00" },
          { status: 400 }
        );
      }
      basePrice = body.custom_price as number;
    }

    // Filter to only selected bumps
    const selectedBumpIds = new Set(body.selected_bump_ids || []);
    const selectedBumps = allBumps.filter((b) => selectedBumpIds.has(b.id));

    // Calculate total
    const total =
      basePrice + selectedBumps.reduce((sum, bump) => sum + bump.price, 0);

    const trackingParams: TrackingParams & { event_id?: string } = {
      ...(body.tracking_params || {
        src: null,
        sck: null,
        utm_source: null,
        utm_campaign: null,
        utm_medium: null,
        utm_content: null,
        utm_term: null,
      }),
    };

    // Create order
    const order = await createOrder({
      product_id: productId,
      yoco_payment_id: null,
      status: "pending",
      buyer_name: buyerName,
      buyer_email: buyerEmail,
      buyer_phone: buyerPhone,
      total_amount: total,
      currency: activeCurrency,
      tracking_params: trackingParams,
      shipping_address: body.shipping_address || null,
    });

    // Create order items (snapshots)
    const items: OrderItemInsert[] = [
      {
        order_id: order.id,
        type: "product",
        reference_id: product.id,
        name: product.name,
        price: basePrice,
      },
      ...selectedBumps.map((bump) => ({
        order_id: order.id,
        type: "order_bump" as const,
        reference_id: bump.id,
        name: bump.name,
        price: bump.price,
      })),
    ];
    const orderItems = await createOrderItems(items);

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const paymentDisplayName =
      process.env.NEXT_PUBLIC_PAYMENT_DISPLAY_NAME || "QuoraTech";

    const lineItems = [
      {
        displayName: paymentDisplayName,
        quantity: 1,
        pricingDetails: { price: basePrice },
      },
      ...selectedBumps.map((bump) => ({
        displayName: bump.name,
        quantity: 1,
        pricingDetails: { price: bump.price },
      })),
    ];

    // Allow callers (e.g. Espyral store) to override the success path prefix
    const successPathPrefix =
      (body as { success_path_prefix?: string }).success_path_prefix ||
      `/checkout/${product.slug}/success`;
    const successPath = `${successPathPrefix}${successPathPrefix.includes("?") ? "&" : "?"}order_id=${order.id}`;

    const finalDestination =
      product.upsell_url ||
      `${appUrl}${successPath}`;

    // Popup checkout (public/embed.js): payment-callback must hand the final URL
    // to the host page instead of loading the upsell/success page inside the iframe.
    const embedSuffix = body.embed ? "&embed=1" : "";

    let paymentSessionId: string;
    let responseExtra: Record<string, unknown>;
    let paymentSplitCode: string | null = null;

    if (provider === "paystack") {
      // Our order id doubles as the Paystack reference — unique per attempt, and lets
      // the webhook / callback find the order straight from Paystack's payload.
      const tx = await initializeTransaction({
        secretKey: paystackSecretKey,
        email: buyerEmail,
        amountInCents: total,
        currency: resolvePaystackCurrency(activeCurrency),
        reference: order.id,
        // Sends the money to the product's subaccount(s), if configured
        splitCode: (paymentSplitCode = await getPaystackSplitCode(product)),
        metadata: {
          order_id: order.id,
          product_id: product.id,
          buyer_name: buyerName,
          buyer_phone: buyerPhone,
        },
      });

      paymentSessionId = tx.reference;
      responseExtra = {
        provider: "paystack",
        paystack_access_code: tx.access_code,
        paystack_reference: tx.reference,
      };
    } else if (provider === "whop") {
      // Only pass a redirect_url when it's a real public https domain — Whop rejects
      // anything else outright (even https://localhost), and the embed only needs
      // it as a fallback for redirect-based payment methods (3DS, bank redirects).
      const whopRedirectUrl = appUrl.startsWith("https://")
        ? `${appUrl}/api/payment-callback?order_id=${order.id}&redirect_to=${encodeURIComponent(finalDestination)}${embedSuffix}`
        : undefined;

      const whopSession = await createWhopSession({
        apiKey: whopApiKey,
        companyId: whopCompanyId,
        amountInCents: total,
        currency: resolveWhopCurrency(activeCurrency),
        redirectUrl: whopRedirectUrl,
        productTitle: paymentDisplayName,
        externalIdentifier: order.id,
        metadata: { orderId: order.id },
      });

      paymentSessionId = whopSession.id;
      responseExtra = {
        provider: "whop",
        whop_session_id: whopSession.id,
        purchase_url: whopSession.purchaseUrl,
      };
    } else {
      const returnUrl = `${appUrl}/api/payment-callback?order_id=${order.id}&session_id={CHECKOUT_SESSION_ID}&redirect_to=${encodeURIComponent(finalDestination)}${embedSuffix}`;

      const stripeSession = await createStripeSession({
        stripeSecretKey: stripeSecretKey,
        amountInCents: total,
        currency: activeCurrency,
        returnUrl,
        customerEmail: buyerEmail,
        locale: body.language === "pt" ? "pt-BR" : body.language === "es" ? "es-419" : "en",
        lineItems,
        metadata: { orderId: order.id },
      });

      paymentSessionId = stripeSession.id;
      responseExtra = {
        provider: "stripe",
        client_secret: stripeSession.clientSecret,
        stripe_publishable_key: stripePublishableKey,
      };
    }

    // Update order with payment session id
    const supabase = createServerClient();
    await supabase
      .from("orders")
      .update({ yoco_payment_id: paymentSessionId })
      .eq("id", order.id);

    // Separate write so a missing migration (010) can never block the payment id above
    if (paymentSplitCode) {
      const { error: splitError } = await supabase
        .from("orders")
        .update({ payment_split_code: paymentSplitCode })
        .eq("id", order.id);
      if (splitError) console.error("Checkout: saving split code failed:", splitError.message);
    }

    // Fire server trackers
    const orderWithItems = {
      ...order,
      yoco_payment_id: paymentSessionId,
      order_items: orderItems,
    };

    await fireServerTrackers("orderCreated", orderWithItems, trackers).catch(
      (err) => console.error("Server tracker onOrderCreated failed:", err)
    );

    return NextResponse.json({
      order_id: order.id,
      ...responseExtra,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("Checkout error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
