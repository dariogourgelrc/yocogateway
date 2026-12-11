import { randomBytes } from "crypto";
import { updateOrderFields } from "@/lib/db/orders";
import type { Order } from "@/lib/supabase/types";

/** The buyer always lands on the upsell page right after paying — 1h is plenty. */
export const UPSELL_TOKEN_TTL_MS = 60 * 60 * 1000;

export function generateUpsellToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Token for the `?ot=` param of the upsell page. Reuses the order's token while
 * it's still valid (the callback can run more than once), otherwise issues a new one.
 */
export async function issueUpsellToken(order: Pick<Order, "id" | "upsell_token" | "upsell_token_expires_at">): Promise<string> {
  if (
    order.upsell_token &&
    order.upsell_token_expires_at &&
    new Date(order.upsell_token_expires_at).getTime() > Date.now() + 5 * 60 * 1000
  ) {
    return order.upsell_token;
  }
  const token = generateUpsellToken();
  await updateOrderFields(order.id, {
    upsell_token: token,
    upsell_token_expires_at: new Date(Date.now() + UPSELL_TOKEN_TTL_MS).toISOString(),
  });
  return token;
}

/** Adds `ot=<token>` to a URL; returns the URL unchanged if it can't be parsed. */
export function withUpsellToken(url: string, token: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set("ot", token);
    return u.toString();
  } catch {
    return url;
  }
}
