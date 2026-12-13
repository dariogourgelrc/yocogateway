import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/supabase/server";
import { createProduct } from "@/lib/db/products";
import { createOrderBump } from "@/lib/db/order-bumps";
import { createTracker } from "@/lib/db/product-trackers";
import { generateSlug } from "@/lib/utils/slug";
import type {
  OrderBumpInsert,
  ProductInsert,
  ProductTrackerInsert,
} from "@/lib/supabase/types";

interface CreateProductBody {
  type?: "digital" | "physical";
  name: string;
  slug?: string;
  description: string;
  price: number;
  pay_what_you_want?: boolean;
  checkout_language?: "en" | "pt" | "es";
  currency: string;
  image_url: string;
  delivery_url: string;
  upsell_url?: string | null;
  upsell_button_text?: string | null;
  back_redirect_url?: string | null;
  regional_pricing?: Record<string, number>;
  store_name?: string;
  support_email?: string;
  support_phone?: string;
  order_bumps: Omit<OrderBumpInsert, "product_id">[];
  trackers: Omit<ProductTrackerInsert, "product_id">[];
}

export async function POST(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: CreateProductBody = await request.json();

    if (!body.name || body.price == null || !body.currency) {
      return NextResponse.json(
        { error: "Missing required fields: name, price, currency" },
        { status: 400 }
      );
    }

    const productData: ProductInsert = {
      user_id: user.id,
      type: body.type || "digital",
      name: body.name,
      slug: body.slug || generateSlug(body.name),
      description: body.description || "",
      price: body.price,
      pay_what_you_want: body.pay_what_you_want ?? false,
      checkout_language:
        body.checkout_language === "pt" || body.checkout_language === "es"
          ? body.checkout_language
          : "en",
      currency: body.currency,
      image_url: body.image_url || "",
      delivery_url: body.delivery_url || "",
      upsell_url: body.upsell_url || null,
      upsell_button_text: body.upsell_button_text?.trim() || null,
      back_redirect_url: body.back_redirect_url || null,
      regional_pricing: body.regional_pricing || {},
      store_name: body.store_name || "",
      support_email: body.support_email || "",
      support_phone: body.support_phone || "",
      remarketing_enabled: false,
      remarketing_offer_1: null,
      remarketing_offer_2: null,
      remarketing_offer_3: null,
      stripe_secret_key: null,
      stripe_publishable_key: null,
      stripe_webhook_secret: null,
      exit_intent_offer_id: null,
      payment_provider: "stripe",
      whop_api_key: null,
      whop_company_id: null,
      whop_webhook_secret: null,
      paystack_secret_key: null,
      paystack_public_key: null,
      paystack_split_code: null,
    };

    const product = await createProduct(productData);

    const bumps = await Promise.all(
      (body.order_bumps || []).map((bump, index) =>
        createOrderBump({
          product_id: product.id,
          name: bump.name,
          description: bump.description || "",
          price: bump.price,
          image_url: bump.image_url || "",
          sort_order: bump.sort_order ?? index,
        })
      )
    );

    const trackers = await Promise.all(
      (body.trackers || []).map((tracker) =>
        createTracker({
          product_id: product.id,
          type: tracker.type,
          tracker_id: tracker.tracker_id,
          side: tracker.side,
          config: tracker.config || null,
        })
      )
    );

    return NextResponse.json(
      { ...product, order_bumps: bumps, product_trackers: trackers },
      { status: 201 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
