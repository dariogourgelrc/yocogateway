"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { StripePayment } from "./stripe-payment";
import { useTracker } from "@/hooks/use-tracker";
import { extractUtmParams } from "@/lib/trackers/utm";
import { generateEventId } from "@/lib/utils/event-id";
import { formatCurrency } from "@/lib/utils/currency";
import { parseCheckoutAmount } from "@/lib/utils/checkout-amount";
import { getCheckoutCopy, normalizeCheckoutLanguage } from "@/lib/i18n/checkout-copy";
import type { ProductWithBumpsAndTrackers } from "@/lib/supabase/types";
import type { ShippingInfo } from "./shipping-form";

/**
 * Payment-only checkout rendered inside the popup opened by public/embed.js.
 *
 * Shows just the product price and the card form. Buyer details come from the
 * external page through postMessage (see EMBED.md):
 *
 *   host → iframe  { type: "checkout-embed:init", buyer, shipping?, tracking? }
 *   iframe → host  checkout-embed:ready | resize | error | redirect
 */

interface EmbedCheckoutProps {
  product: ProductWithBumpsAndTrackers;
  detectedCurrency?: string | null;
  offerId?: string;
}

interface BuyerData {
  name: string;
  email: string;
  phone: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TRACKING_KEYS = ["src", "sck", "utm_source", "utm_campaign", "utm_medium", "utm_content", "utm_term"] as const;

function postToHost(message: Record<string, unknown>) {
  if (window.parent !== window) window.parent.postMessage(message, "*");
}

function str(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

/** Validates the init payload; returns the clean data or the list of problems. */
function parseInit(
  data: Record<string, unknown>,
  isPhysical: boolean
): { buyer: BuyerData; shipping?: ShippingInfo; errors: string[] } {
  const rawBuyer = (data.buyer ?? {}) as Record<string, unknown>;
  const buyer = { name: str(rawBuyer.name), email: str(rawBuyer.email).toLowerCase(), phone: str(rawBuyer.phone) };
  const errors: string[] = [];
  if (!buyer.name) errors.push("buyer.name is required");
  if (!buyer.email) errors.push("buyer.email is required");
  else if (!EMAIL_PATTERN.test(buyer.email)) errors.push("buyer.email is not a valid email");
  if (!buyer.phone) errors.push("buyer.phone is required");

  let shipping: ShippingInfo | undefined;
  if (isPhysical) {
    const raw = (data.shipping ?? {}) as Record<string, unknown>;
    shipping = {
      address_line: str(raw.address_line),
      city: str(raw.city),
      postal_code: str(raw.postal_code),
      country: str(raw.country),
    };
    for (const key of ["address_line", "city", "postal_code", "country"] as const) {
      if (!shipping[key]) errors.push(`shipping.${key} is required for physical products`);
    }
  }
  return { buyer, shipping, errors };
}

export function EmbedCheckout({ product: initialProduct, detectedCurrency, offerId }: EmbedCheckoutProps) {
  const searchParams = useSearchParams();
  const language = normalizeCheckoutLanguage(searchParams?.get("lang") || initialProduct.checkout_language);
  const copy = getCheckoutCopy(language);

  // Currency: explicit ?currency= wins, then the visitor's detected country, then the product default
  const requestedCurrency = searchParams?.get("currency")?.toUpperCase() || detectedCurrency;
  const currency =
    !offerId && requestedCurrency &&
    (requestedCurrency === initialProduct.currency || initialProduct.regional_pricing?.[requestedCurrency] != null)
      ? requestedCurrency
      : initialProduct.currency;

  const flexiblePricing = initialProduct.pay_what_you_want && !offerId;
  const customPrice = flexiblePricing ? parseCheckoutAmount(searchParams?.get("amount")) : null;
  const price = offerId
    ? initialProduct.price
    : flexiblePricing
      ? customPrice ?? 0
      : initialProduct.regional_pricing?.[currency] ?? initialProduct.price;
  const priceValid = !flexiblePricing || customPrice !== null;
  const isPhysical = initialProduct.type === "physical";

  const [buyer, setBuyer] = useState<BuyerData | null>(null);
  const [shipping, setShipping] = useState<ShippingInfo | undefined>();
  const [errors, setErrors] = useState<string[]>([]);
  const [trackingParams, setTrackingParams] = useState<Record<string, string | null>>(() => {
    const fromUrl = searchParams ? extractUtmParams(searchParams) : {};
    return fromUrl as Record<string, string | null>;
  });
  const [eventId] = useState(() => generateEventId());
  const tracker = useTracker(initialProduct.product_trackers);

  // Problems that don't depend on the host's data
  const setupErrors = useMemo(
    () => (priceValid ? [] : ["amount: this product needs a valid amount (minimum 2.00)"]),
    [priceValid]
  );

  // Receive buyer data from the host page (only the first valid init counts)
  const initialized = useRef(false);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || initialized.current) return;
      const data = e.data as Record<string, unknown> | null;
      if (!data || data.type !== "checkout-embed:init") return;

      const parsed = parseInit(data, isPhysical);
      if (parsed.errors.length > 0) {
        setErrors(parsed.errors);
        postToHost({ type: "checkout-embed:error", errors: parsed.errors });
        return;
      }
      initialized.current = true;
      setErrors([]);
      setBuyer(parsed.buyer);
      setShipping(parsed.shipping);

      const tracking = (data.tracking ?? {}) as Record<string, unknown>;
      setTrackingParams((prev) => {
        const next = { ...prev };
        for (const key of TRACKING_KEYS) if (str(tracking[key])) next[key] = str(tracking[key]);
        return next;
      });
    };
    window.addEventListener("message", onMessage);
    postToHost({ type: "checkout-embed:ready" });
    return () => window.removeEventListener("message", onMessage);
  }, [isPhysical]);

  useEffect(() => {
    if (setupErrors.length > 0) postToHost({ type: "checkout-embed:error", errors: setupErrors });
  }, [setupErrors]);

  // Keep the popup sized to our content
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const report = () =>
      postToHost({ type: "checkout-embed:resize", height: Math.ceil(root.getBoundingClientRect().height) });
    const observer = new ResizeObserver(report);
    observer.observe(root);
    report();
    return () => observer.disconnect();
  }, []);

  const handlePaymentStart = useCallback(() => {
    tracker.initiateCheckout({ product_name: initialProduct.name, value: price, currency });
  }, [tracker, initialProduct.name, price, currency]);

  const handlePaymentSuccess = useCallback(
    (orderId: string, redirectUrl?: string, confirmed = true) => {
      // Unconfirmed payments are counted by the server (CAPI) once the webhook confirms them
      if (confirmed) {
        tracker.purchase({
          product_name: initialProduct.name,
          value: price,
          currency,
          order_id: orderId,
          event_id: eventId,
        });
      }
      // Never load upsell/success inside the popup — the host page navigates the top window
      const destination =
        redirectUrl ||
        initialProduct.upsell_url ||
        `${window.location.origin}/checkout/${initialProduct.slug}/success?lang=${language}&order_id=${orderId}`;
      setTimeout(() => postToHost({ type: "checkout-embed:redirect", url: destination, order_id: orderId }), 500);
    },
    [tracker, initialProduct, price, currency, eventId, language]
  );

  const allErrors = [...setupErrors, ...errors];
  const ready = buyer !== null && allErrors.length === 0;

  return (
    <div ref={rootRef} lang={language} className="bg-white">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 pr-14">
        {initialProduct.image_url && (
          <img src={initialProduct.image_url} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
        )}
        <div className="min-w-0">
          <p className="truncate text-sm text-gray-600">{initialProduct.name}</p>
          {priceValid && (
            <p className="text-xl font-bold text-gray-900">{formatCurrency(price, currency, language)}</p>
          )}
        </div>
      </div>

      <div className="px-5 py-4">
        {allErrors.length > 0 ? (
          <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{copy.embedMissingData}</div>
        ) : !ready ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-gray-500">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            {copy.embedWaiting}
          </div>
        ) : (
          <StripePayment
            productId={initialProduct.id}
            offerId={offerId}
            productName={initialProduct.name}
            total={price}
            currency={currency}
            customPrice={flexiblePricing ? price : undefined}
            language={language}
            slug={initialProduct.slug}
            upsellUrl={initialProduct.upsell_url}
            upsellButtonText={initialProduct.upsell_button_text}
            disabled={false}
            autoLoad
            embed
            buyerName={buyer.name}
            buyerEmail={buyer.email}
            buyerPhone={buyer.phone}
            selectedBumpIds={[]}
            shippingAddress={shipping}
            trackingParams={trackingParams}
            eventId={eventId}
            onPaymentStart={handlePaymentStart}
            onPaymentSuccess={handlePaymentSuccess}
            onPaymentFailure={(error) => console.error("Payment failed:", error)}
          />
        )}
      </div>
    </div>
  );
}
