import { notFound } from "next/navigation";
import { getProductBySlug } from "@/lib/db/products";
import { confirmingButtonText, normalizeCheckoutLanguage } from "@/lib/i18n/checkout-copy";
import { ConfirmingRedirect } from "@/components/checkout/confirming-redirect";

export const dynamic = "force-dynamic";

/**
 * Landing page when a provider sent the buyer back but the payment isn't
 * confirmed yet (see /api/payment-callback). Shows "verifying your purchase",
 * then continues to the upsell.
 */
export default async function ConfirmingPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  if (!query.order_id) notFound();

  let product;
  try {
    product = await getProductBySlug(slug);
  } catch {
    notFound();
  }

  const language = normalizeCheckoutLanguage(query.lang || product.checkout_language);
  const buttonText = confirmingButtonText(product.upsell_url, product.upsell_button_text);

  // Same params the provider returned with — the callback re-checks them
  const callback = new URLSearchParams();
  for (const key of ["order_id", "session_id", "redirect_to", "embed", "lang"] as const) {
    const value = query[key];
    if (value) callback.set(key, value);
  }

  return (
    <main lang="en" className="flex min-h-screen items-center justify-center bg-white px-4">
      <div className="w-full max-w-md">
        <ConfirmingRedirect
          callbackQuery={callback.toString()}
          buttonText={buttonText}
          embed={query.embed === "1"}
          successUrl={`/checkout/${product.slug}/success?lang=${language}&order_id=${encodeURIComponent(query.order_id)}`}
        />
      </div>
    </main>
  );
}
