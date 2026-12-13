"use client";

import { useEffect, useRef, useState } from "react";
import { CONFIRMING_COPY } from "@/lib/i18n/checkout-copy";

/** Poll interval while waiting for the provider to confirm the main purchase. */
export const CONFIRM_POLL_MS = 2000;
/** After this long without confirmation, show the "go to the offers" button. */
export const CONFIRM_SHOW_BUTTON_MS = 8000;
/** After this long, continue on our own even if the buyer didn't click. */
export const CONFIRM_AUTO_CONTINUE_MS = 30000;

interface PaymentConfirmingProps {
  /** `/api/payment-callback?format=json&fallback=1&order_id=...` (plus session_id for Stripe) */
  statusUrl: string;
  /** Label of the button shown when confirmation is slow */
  buttonText: string;
  /** Payment confirmed — `url` is the upsell page (with its one-click token) or the success page */
  onConfirmed: (url: string) => void;
  /** Not confirmed yet, buyer clicked the button or the wait ran out. `url` is null if the server never answered. */
  onContinue: (url: string | null) => void;
}

/**
 * "We're verifying your purchase" screen (always in English) shown right after the buyer pays.
 * Keeps asking the server (which asks the provider) until the payment is
 * confirmed, then moves on to the upsell. If that takes a while, offers a button
 * to the offers and, failing a click, continues automatically.
 */
export function PaymentConfirming({ statusUrl, buttonText, onConfirmed, onContinue }: PaymentConfirmingProps) {
  const copy = CONFIRMING_COPY;
  const [elapsed, setElapsed] = useState(0);
  const fallbackUrl = useRef<string | null>(null);
  const done = useRef(false);

  // Latest callbacks without restarting the polling loop
  const confirmedRef = useRef(onConfirmed);
  const continueRef = useRef(onContinue);
  useEffect(() => {
    confirmedRef.current = onConfirmed;
    continueRef.current = onContinue;
  });

  useEffect(() => {
    done.current = false;
    let timer: number | undefined;
    let cancelled = false;

    const poll = async () => {
      try {
        const res = await fetch(statusUrl, { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (cancelled || done.current) return;
        if (res.ok && typeof data.redirect_url === "string") {
          done.current = true;
          confirmedRef.current(data.redirect_url);
          return;
        }
        if (typeof data.fallback_url === "string") fallbackUrl.current = data.fallback_url;
      } catch {
        // network blip — keep trying
      }
      if (!cancelled && !done.current) timer = window.setTimeout(poll, CONFIRM_POLL_MS);
    };
    poll();

    const startedAt = Date.now();
    const clock = window.setInterval(() => {
      const ms = Date.now() - startedAt;
      setElapsed(ms);
      if (ms >= CONFIRM_AUTO_CONTINUE_MS && !done.current) {
        done.current = true;
        continueRef.current(fallbackUrl.current);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(clock);
    };
  }, [statusUrl]);

  const slow = elapsed >= CONFIRM_SHOW_BUTTON_MS;
  const secondsLeft = Math.max(0, Math.ceil((CONFIRM_AUTO_CONTINUE_MS - elapsed) / 1000));

  const handleClick = () => {
    if (done.current) return;
    done.current = true;
    continueRef.current(fallbackUrl.current);
  };

  return (
    <div className="flex flex-col items-center gap-3 px-2 py-8 text-center" role="status" aria-live="polite">
      <svg className="h-8 w-8 animate-spin text-gray-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
      <p className="text-lg font-semibold text-gray-900">{copy.verifyingTitle}</p>
      <p className="max-w-sm text-sm text-gray-600">{slow ? copy.verifyingSlow : copy.verifyingText}</p>
      {slow && (
        <>
          <button
            type="button"
            onClick={handleClick}
            className="mt-2 w-full max-w-sm rounded-md bg-gray-900 px-4 py-3 text-base font-semibold text-white hover:bg-gray-800"
          >
            {buttonText}
          </button>
          <p className="text-xs text-gray-400">{copy.autoContinue.replace("{s}", String(secondsLeft))}</p>
        </>
      )}
    </div>
  );
}
