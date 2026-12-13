import { getUserSettings } from "@/lib/db/user-settings";
import type { Product } from "@/lib/supabase/types";

/**
 * Split for a product's Paystack payments (SPL_... or ACCT_...). A product's own
 * split wins; otherwise the account-level split from Configurações, as long as the
 * product charges through that same Paystack account (a split belongs to its account).
 */
export async function getPaystackSplitCode(
  product: Pick<Product, "paystack_split_code" | "paystack_secret_key" | "user_id">
): Promise<string | null> {
  if (product.paystack_split_code) return product.paystack_split_code;
  if (!product.user_id) return null;
  const settings = await getUserSettings(product.user_id);
  if (!settings?.paystack_split_code) return null;
  // A product with its own key only inherits the account split when that key is the
  // account's key (same Paystack account) — a split from another account would fail.
  if (product.paystack_secret_key && product.paystack_secret_key !== settings.paystack_secret_key) return null;
  return settings.paystack_split_code;
}

/**
 * Paystack secret key for a product: the product-level override wins,
 * otherwise the owner's account-level key. Null when neither is set.
 */
export async function getPaystackSecretKey(
  product: Pick<Product, "paystack_secret_key" | "user_id">
): Promise<string | null> {
  if (product.paystack_secret_key) return product.paystack_secret_key;
  if (!product.user_id) return null;
  const settings = await getUserSettings(product.user_id);
  return settings?.paystack_secret_key || null;
}
