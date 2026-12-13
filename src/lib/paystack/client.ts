// Minimal Paystack REST client (https://paystack.com/docs/api/transaction/).
// Plain fetch, no SDK — same self-contained style as src/lib/whop/verify-webhook.ts.

const PAYSTACK_API = "https://api.paystack.co";

// Currencies a Paystack merchant can be enabled for. Which ones actually work
// depends on the merchant's country (a South African account charges ZAR;
// USD only for some markets) — Paystack rejects the rest with a clear error.
export type PaystackCurrency = "ZAR" | "NGN" | "GHS" | "KES" | "USD" | "XOF" | "EGP" | "RWF";

const SUPPORTED_CURRENCIES: PaystackCurrency[] = ["ZAR", "NGN", "GHS", "KES", "USD", "XOF", "EGP", "RWF"];

/**
 * Maps the checkout currency to one Paystack can charge.
 * NAD is pegged 1:1 to ZAR and Paystack has no NAD support, so Namibian prices
 * are charged as the same amount in ZAR. Anything else unsupported (BWP, EUR)
 * fails loudly instead of charging the wrong currency.
 */
export function resolvePaystackCurrency(currency: string): PaystackCurrency {
  const normalized = currency.toUpperCase();
  if (normalized === "NAD") return "ZAR";
  if (!SUPPORTED_CURRENCIES.includes(normalized as PaystackCurrency)) {
    throw new Error(`Currency ${currency} is not supported by Paystack`);
  }
  return normalized as PaystackCurrency;
}

interface PaystackResponse<T> {
  status: boolean;
  message: string;
  data: T;
}

async function paystackRequest<T>(secretKey: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${PAYSTACK_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });

  let body: PaystackResponse<T> | null = null;
  try {
    body = (await res.json()) as PaystackResponse<T>;
  } catch {
    // non-JSON error page
  }

  if (!res.ok || !body?.status) {
    throw new Error(`Paystack ${path.split("?")[0]} failed: ${body?.message || res.statusText}`);
  }
  return body.data;
}

/**
 * Where the money goes. Paystack takes either a multi-split group (SPL_...) or a
 * single subaccount (ACCT_...) — on initialize AND on charge_authorization, so
 * one-click upsells are split exactly like the first purchase. The split's own
 * settings (shares, who bears the fees) live in the Paystack dashboard.
 */
export function splitParams(code?: string | null): { split_code?: string; subaccount?: string } {
  const value = (code || "").trim();
  if (value.startsWith("SPL_")) return { split_code: value };
  if (value.startsWith("ACCT_")) return { subaccount: value };
  return {};
}

/**
 * Sanity-checks Paystack settings before saving. Returns an error message, or null.
 * The public key isn't needed to take payments (the popup opens with a server-made
 * access code) — it's used here to catch a test key paired with a live one.
 */
export function validatePaystackSettings(settings: {
  secretKey?: string | null;
  publicKey?: string | null;
  splitCode?: string | null;
}): string | null {
  const sk = (settings.secretKey || "").trim();
  const pk = (settings.publicKey || "").trim();
  const split = (settings.splitCode || "").trim();
  const skMasked = sk.includes("•"); // unchanged value coming back from the settings form

  if (sk && !skMasked && !/^sk_(test|live)_\w+$/.test(sk)) {
    return "A Secret Key da Paystack deve começar com sk_test_ ou sk_live_.";
  }
  if (pk && !/^pk_(test|live)_\w+$/.test(pk)) {
    return "A Public Key da Paystack deve começar com pk_test_ ou pk_live_.";
  }
  if (split && !/^(SPL|ACCT)_\w+$/.test(split)) {
    return "O Split code deve começar com SPL_ (split) ou ACCT_ (subaccount).";
  }
  // No trailing "_": a masked saved key ("sk_live•••1234") still shows its mode
  const skMode = sk.match(/^sk_(test|live)/)?.[1];
  const pkMode = pk.match(/^pk_(test|live)_/)?.[1];
  if (skMode && pkMode && skMode !== pkMode) {
    return `A Secret Key é de ${skMode} e a Public Key é de ${pkMode}. Use as duas do mesmo modo.`;
  }
  return null;
}

interface InitializeParams {
  secretKey: string;
  email: string;
  amountInCents: number; // Paystack wants the currency subunit (cents for ZAR)
  currency: PaystackCurrency;
  reference: string; // our order id — unique per transaction
  metadata?: Record<string, unknown>;
  splitCode?: string | null; // SPL_... or ACCT_...
}

export interface PaystackInitializeResult {
  authorization_url: string;
  access_code: string;
  reference: string;
}

/**
 * Creates the transaction server-side. The browser then opens Paystack's popup
 * with `access_code` (InlineJS resumeTransaction) — the secret key never leaves the server.
 * No callback_url on purpose: with one set, Popup redirects instead of calling onSuccess.
 */
export function initializeTransaction(params: InitializeParams): Promise<PaystackInitializeResult> {
  return paystackRequest<PaystackInitializeResult>(params.secretKey, "/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: params.email,
      amount: params.amountInCents,
      currency: params.currency,
      reference: params.reference,
      metadata: params.metadata,
      ...splitParams(params.splitCode),
    }),
  });
}

export interface PaystackAuthorization {
  authorization_code: string;
  reusable: boolean;
  channel?: string;
  card_type?: string;
  last4?: string;
  bank?: string;
}

export interface PaystackTransaction {
  id: number;
  status: "success" | "failed" | "abandoned" | "ongoing" | "pending" | "processing" | "queued" | "reversed";
  reference: string;
  amount: number; // subunit
  currency: string;
  gateway_response: string;
  paid_at: string | null;
  metadata: Record<string, unknown> | string | null;
  authorization?: PaystackAuthorization | null;
  // Present when the payment went through a split / subaccount (Paystack sends {} otherwise)
  split?: { split_code?: string } | null;
  subaccount?: { subaccount_code?: string } | null;
}

/** The split (SPL_...) or subaccount (ACCT_...) Paystack actually applied, if any. */
export function appliedSplitCode(tx: Pick<PaystackTransaction, "split" | "subaccount">): string | null {
  return tx.split?.split_code || tx.subaccount?.subaccount_code || null;
}

export function verifyTransaction(secretKey: string, reference: string): Promise<PaystackTransaction> {
  return paystackRequest<PaystackTransaction>(
    secretKey,
    `/transaction/verify/${encodeURIComponent(reference)}`
  );
}

interface ChargeAuthorizationParams {
  secretKey: string;
  authorizationCode: string;
  email: string; // must be the email the authorization was created with
  amountInCents: number;
  currency: PaystackCurrency;
  reference: string;
  metadata?: Record<string, unknown>;
  splitCode?: string | null; // SPL_... or ACCT_...
}

/**
 * Charges a saved card (one-click upsell). Paystack answers with a transaction
 * whose status may be "success", "failed", or something still in progress;
 * some cards come back `paused` and need the customer to authorize — callers
 * treat anything but "success" as "ask the customer" (popup fallback).
 */
export function chargeAuthorization(
  params: ChargeAuthorizationParams
): Promise<PaystackTransaction & { paused?: boolean }> {
  return paystackRequest(params.secretKey, "/transaction/charge_authorization", {
    method: "POST",
    body: JSON.stringify({
      authorization_code: params.authorizationCode,
      email: params.email,
      amount: params.amountInCents,
      currency: params.currency,
      reference: params.reference,
      metadata: params.metadata,
      ...splitParams(params.splitCode),
    }),
  });
}

/** True when Paystack's record matches what the order should have charged. */
export function isTransactionPaidFor(
  tx: Pick<PaystackTransaction, "status" | "amount" | "currency">,
  order: { total_amount: number; currency: string }
): boolean {
  return (
    tx.status === "success" &&
    tx.amount === order.total_amount &&
    tx.currency.toUpperCase() === resolvePaystackCurrency(order.currency)
  );
}
