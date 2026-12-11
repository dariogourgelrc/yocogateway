import type { Product } from "@/lib/supabase/types";

/**
 * Price and currency for an upsell offer, charged in the same currency as the
 * original purchase whenever the offer has a price for it.
 * `isOfferSlug`: the slug resolved to a product offer, whose fixed price was
 * already applied by getProductBySlug.
 */
export function resolveOfferPrice(
  offer: Pick<Product, "price" | "currency" | "regional_pricing">,
  parentCurrency: string,
  isOfferSlug: boolean
): { amount: number; currency: string } {
  if (isOfferSlug || offer.currency === parentCurrency) {
    return { amount: offer.price, currency: offer.currency };
  }
  const regional = offer.regional_pricing?.[parentCurrency];
  if (regional != null) {
    return { amount: regional, currency: parentCurrency };
  }
  return { amount: offer.price, currency: offer.currency };
}

/** Only absolute http(s) URLs are accepted from the page as the next step. */
export function safeNextUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
