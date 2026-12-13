"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import {
  EmbeddedCheckoutProvider,
  EmbeddedCheckout,
} from "@stripe/react-stripe-js";
import { WhopCheckoutEmbed } from "@whop/checkout/react";
import { Button } from "@/components/ui/button";
import type { ShippingInfo } from "./shipping-form";
import { confirmingButtonText, getCheckoutCopy, type CheckoutLanguage } from "@/lib/i18n/checkout-copy";
import { PaymentConfirming } from "./payment-confirming";

interface StripePaymentProps {
  productId: string;
  offerId?: string;
  productName: string;
  total: number;
  customPrice?: number;
  language?: CheckoutLanguage;
  currency: string;
  slug: string;
  upsellUrl: string | null;
  /** Product's label for the "go to the offers" button while confirming (null = default) */
  upsellButtonText?: string | null;
  disabled: boolean;
  autoLoad?: boolean;
  embed?: boolean;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  selectedBumpIds: string[];
  shippingAddress?: ShippingInfo;
  trackingParams: Record<string, unknown>;
  eventId: string;
  onPaymentStart: () => void;
  /**
   * redirectUrl: where the server says to go next (upsell page with its token, or success).
   * confirmed: false when the buyer moved on before the provider confirmed the payment
   * (the webhook finishes the order) — don't count it as a Purchase in the browser.
   */
  onPaymentSuccess: (orderId: string, redirectUrl?: string, confirmed?: boolean) => void;
  onPaymentFailure: (error: string) => void;
}

export function StripePayment({
  productId,
  offerId,
  slug,
  total,
  customPrice,
  language = "en",
  currency,
  upsellUrl,
  upsellButtonText,
  disabled,
  autoLoad,
  embed,
  buyerName,
  buyerEmail,
  buyerPhone,
  selectedBumpIds,
  shippingAddress,
  trackingParams,
  eventId,
  onPaymentStart,
  onPaymentSuccess,
  onPaymentFailure,
}: StripePaymentProps) {
  const copy = getCheckoutCopy(language);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [stripePromise, setStripePromise] = useState<ReturnType<typeof loadStripe> | null>(null);
  const [whopSession, setWhopSession] = useState<{ sessionId: string; orderId: string } | null>(null);
  const [paystackSession, setPaystackSession] = useState<{ accessCode: string; orderId: string } | null>(null);
  const [paystackOpen, setPaystackOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Set once the buyer finished paying in-page: shows the "verifying your purchase" screen
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * After an in-page payment (Whop / Paystack), ask the server to verify it with the
   * provider and mark the order paid. Returns where to go next (upsell page with
   * its one-click token, or the success page) — null if it couldn't be confirmed.
   * Retries for a few seconds: the provider's record can lag the browser callback.
   */
  const confirmPayment = useCallback(
    async (orderId: string, attempts: number): Promise<string | null> => {
      const url = `/api/payment-callback?format=json&order_id=${orderId}&lang=${language}`;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
        try {
          const res = await fetch(url);
          if (res.ok) {
            const data = await res.json();
            return typeof data.redirect_url === "string" ? data.redirect_url : "";
          }
        } catch {
          // network blip — retry
        }
      }
      return null;
    },
    [language]
  );

  // Whop's own embed already confirmed the charge; our check may lag — the
  // confirming screen waits for it and lets the buyer move on if it's slow.
  const handleWhopComplete = useCallback((orderId: string) => {
    setConfirmingOrderId(orderId);
  }, []);

  // Paystack's popup doesn't always report back: with 3D Secure the bank page can
  // open in a separate window, and the buyer may close the popup after paying there.
  // So while the popup is open we also ask the server (which asks Paystack) every
  // few seconds, and once more when it's closed. Whoever sees the payment first wins.
  const pollRef = useRef<number | null>(null);
  const completedRef = useRef(false);
  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);
  useEffect(() => stopPolling, [stopPolling]);

  const succeed = useCallback(
    (orderId: string, next: string, confirmed = true) => {
      if (completedRef.current) return;
      completedRef.current = true;
      stopPolling();
      setPaystackOpen(false);
      setLoading(true);
      onPaymentSuccess(orderId, next || undefined, confirmed);
    },
    [onPaymentSuccess, stopPolling]
  );

  // Paystack says it's paid — show the confirming screen until our server agrees
  const handlePaystackComplete = useCallback(
    (orderId: string) => {
      stopPolling();
      setPaystackOpen(false);
      setConfirmingOrderId(orderId);
    },
    [stopPolling]
  );

  const startPolling = useCallback(
    (orderId: string) => {
      stopPolling();
      const startedAt = Date.now();
      pollRef.current = window.setInterval(async () => {
        if (Date.now() - startedAt > 15 * 60 * 1000) return stopPolling();
        const next = await confirmPayment(orderId, 1);
        if (next !== null) succeed(orderId, next);
      }, 5000);
    },
    [confirmPayment, succeed, stopPolling]
  );

  const openPaystack = useCallback(
    async (session: { accessCode: string; orderId: string }) => {
      setError(null);
      setNotice(null);
      setLoading(true);
      setPaystackOpen(true);
      try {
        // Browser-only library — load it on demand
        const { default: PaystackPop } = await import("@paystack/inline-js");
        new PaystackPop().resumeTransaction(session.accessCode, {
          onLoad: () => setLoading(false),
          onSuccess: () => handlePaystackComplete(session.orderId),
          onCancel: async () => {
            stopPolling();
            setPaystackOpen(false);
            // Closed after paying (e.g. 3DS finished in another window)? Check before saying "cancelled".
            const next = await confirmPayment(session.orderId, 2);
            if (next !== null) return succeed(session.orderId, next);
            setLoading(false);
            setNotice(copy.paymentCancelled);
          },
          onError: (err) => {
            stopPolling();
            setPaystackOpen(false);
            setLoading(false);
            setError(copy.paymentFailed);
            onPaymentFailure(err?.message || "Paystack failed to load");
          },
        });
        startPolling(session.orderId);
      } catch (err) {
        setPaystackOpen(false);
        setLoading(false);
        setError(copy.paymentFailed);
        onPaymentFailure(err instanceof Error ? err.message : "Paystack failed to load");
      }
    },
    [
      handlePaystackComplete,
      confirmPayment,
      succeed,
      startPolling,
      stopPolling,
      onPaymentFailure,
      copy.paymentCancelled,
      copy.paymentFailed,
    ]
  );

  const handlePay = useCallback(async () => {
    // Paystack transaction already created — just reopen its popup (e.g. after cancel)
    if (paystackSession) {
      openPaystack(paystackSession);
      return;
    }
    setLoading(true);
    setError(null);
    onPaymentStart();

    try {
      const res = await fetch(`/api/checkout/${productId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: productId,
          offer_id: offerId || undefined,
          buyer_name: buyerName,
          buyer_email: buyerEmail,
          buyer_phone: buyerPhone,
          selected_bump_ids: selectedBumpIds,
          shipping_address: shippingAddress || undefined,
          tracking_params: { ...trackingParams, event_id: eventId },
          currency,
          custom_price: customPrice,
          language,
          success_path_prefix: `/checkout/${slug}/success?lang=${language}`,
          embed: embed || undefined,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to create checkout");
      }

      const data = await res.json();

      if (data.provider === "paystack" && data.paystack_access_code) {
        const session = { accessCode: data.paystack_access_code, orderId: data.order_id };
        setPaystackSession(session);
        openPaystack(session);
        return;
      }

      if (data.provider === "whop" && data.whop_session_id) {
        setWhopSession({ sessionId: data.whop_session_id, orderId: data.order_id });
        return;
      }

      setStripePromise(loadStripe(data.stripe_publishable_key));
      setClientSecret(data.client_secret);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Payment failed";
      setError(copy.paymentFailed);
      onPaymentFailure(message);
      setLoading(false);
    }
  }, [
    productId,
    offerId,
    slug,
    currency,
    customPrice,
    language,
    embed,
    buyerName,
    buyerEmail,
    buyerPhone,
    selectedBumpIds,
    shippingAddress,
    trackingParams,
    eventId,
    onPaymentStart,
    onPaymentFailure,
    paystackSession,
    openPaystack,
  ]);

  // Auto-trigger for physical products as soon as the form becomes valid
  useEffect(() => {
    if (autoLoad && !disabled && !clientSecret && !whopSession && !paystackSession && !loading) {
      handlePay();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad, disabled]);

  if (confirmingOrderId) {
    const orderId = confirmingOrderId;
    return (
      <PaymentConfirming
        statusUrl={`/api/payment-callback?format=json&fallback=1&order_id=${encodeURIComponent(orderId)}&lang=${language}`}
        buttonText={confirmingButtonText(upsellUrl, upsellButtonText)}
        onConfirmed={(url) => succeed(orderId, url)}
        // Unconfirmed: the parent falls back to the upsell/success URL if the server never answered
        onContinue={(url) => succeed(orderId, url || "", false)}
      />
    );
  }

  // Show embedded checkout once we have the client secret
  if (clientSecret && stripePromise) {
    return (
      <div className="space-y-3">
        <EmbeddedCheckoutProvider
          stripe={stripePromise}
          options={{ clientSecret }}
        >
          <EmbeddedCheckout />
        </EmbeddedCheckoutProvider>
      </div>
    );
  }

  // Whop's embedded checkout — same idea as Stripe's, just a different SDK
  if (whopSession) {
    return (
      <div className="space-y-3">
        <WhopCheckoutEmbed
          sessionId={whopSession.sessionId}
          onComplete={() => handleWhopComplete(whopSession.orderId)}
          onPaymentError={(err) => {
            const message = err?.message || "Payment failed";
            setError(message);
            onPaymentFailure(message);
          }}
        />
        <p className="text-center text-xs text-gray-400">{copy.securedByWhop}</p>
      </div>
    );
  }

  // Paystack opens its own popup over the page. Inside our embed iframe that popup
  // can only use the iframe's area, so hold the frame tall while it's open.
  if (paystackSession) {
    return (
      <div className="space-y-3" style={embed && paystackOpen ? { minHeight: 640 } : undefined}>
        {loading || paystackOpen ? (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-gray-500">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            {copy.loadingPayment}
          </div>
        ) : (
          <Button size="lg" className="w-full text-base" disabled={disabled} onClick={handlePay}>
            {copy.completePurchase}
          </Button>
        )}
        {notice && !paystackOpen && <p className="text-center text-sm text-gray-600">{notice}</p>}
        {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}
        <p className="text-center text-xs text-gray-400">{copy.securedByPaystack}</p>
      </div>
    );
  }

  // Physical products: show spinner while auto-loading the embed
  if (autoLoad) {
    return (
      <div className="space-y-3">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-gray-500">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            {copy.loadingPayment}
          </div>
        )}
        {error && (
          <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">
            {error}
            <button
              onClick={handlePay}
              className="mt-2 block w-full rounded bg-red-100 py-1.5 text-xs font-medium text-red-800 hover:bg-red-200"
            >
              {copy.tryAgain}
            </button>
          </div>
        )}
        <p className="text-center text-xs text-gray-400">{copy.securedByStripe}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Button
        size="lg"
        className="w-full text-base"
        disabled={disabled || loading}
        onClick={handlePay}
      >
        {loading ? (
          <span className="flex items-center gap-2">
            <svg
              className="h-4 w-4 animate-spin"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
            {copy.processing}
          </span>
        ) : (
          copy.completePurchase
        )}
      </Button>

      {error && (
        <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <p className="text-center text-xs text-gray-400">
        {copy.securedByStripe}
      </p>
    </div>
  );
}
