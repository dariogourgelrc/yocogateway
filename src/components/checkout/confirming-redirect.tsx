"use client";

import { PaymentConfirming } from "./payment-confirming";

interface ConfirmingRedirectProps {
  /** order_id, session_id, redirect_to, embed, lang — as the provider returned them */
  callbackQuery: string;
  buttonText: string;
  embed: boolean;
  successUrl: string;
}

/** Full-page version of the confirming screen (Stripe / Whop redirects). */
export function ConfirmingRedirect({ callbackQuery, buttonText, embed, successUrl }: ConfirmingRedirectProps) {
  const go = (url: string) => {
    // Inside the popup iframe (public/embed.js) the host page navigates the top window
    if (embed && window.parent !== window) {
      window.parent.postMessage({ type: "checkout-embed:redirect", url: new URL(url, window.location.href).toString() }, "*");
      return;
    }
    window.location.replace(url);
  };

  return (
    <PaymentConfirming
      statusUrl={`/api/payment-callback?format=json&fallback=1&${callbackQuery}`}
      buttonText={buttonText}
      // Confirmed: run the normal callback again — now it fires the pixel Purchase and redirects
      onConfirmed={(url) =>
        new URLSearchParams(callbackQuery).has("redirect_to")
          ? window.location.replace(`/api/payment-callback?${callbackQuery}`)
          : go(url)
      }
      onContinue={(url) => go(url || successUrl)}
    />
  );
}
