import { getUserSettings } from "@/lib/db/user-settings";
import type { Product } from "@/lib/supabase/types";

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
