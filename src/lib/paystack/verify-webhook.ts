import { createHmac, timingSafeEqual } from "crypto";

// Paystack signs every webhook with the merchant's secret key:
// header `x-paystack-signature` = hex HMAC-SHA512 of the raw request body.
// (https://paystack.com/docs/payments/webhooks/)

export interface PaystackWebhookEvent {
  event: string;
  data: {
    id?: number;
    reference?: string;
    status?: string;
    amount?: number;
    currency?: string;
    metadata?: Record<string, unknown> | string | null;
    authorization?: { authorization_code?: string; reusable?: boolean } | null;
    split?: { split_code?: string } | null;
    subaccount?: { subaccount_code?: string } | null;
  };
}

export function verifyPaystackSignature(
  rawBody: string,
  signature: string | null | undefined,
  secretKey: string
): boolean {
  if (!signature || !secretKey) return false;
  const expected = createHmac("sha512", secretKey).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
