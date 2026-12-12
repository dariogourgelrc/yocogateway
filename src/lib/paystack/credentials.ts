import { getUserSettings } from "@/lib/db/user-settings";
import type { Product } from "@/lib/supabase/types";

/**
 * Split for a product's Paystack payments (SPL_... or ACCT_...). A product's own
 * split wins. The account-level split only applies when the product uses the
 * account-level key — a split belongs to the Paystack account that created it.
 */
export async function getPaystackSplitCode(
  product: Pick<Product, "paystack_split_code" | "paystack_secret_key" | "user_id">
): Promise<string | null> {
  if (product.paystack_split_code) return product.paystack_split_code;
  if (product.paystack_secret_key || !product.user_id) return null;
  const settings = await getUserSettings(product.user_id);
  return settings?.paystack_split_code || null;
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
