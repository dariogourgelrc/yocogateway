import { createServerClient } from "@/lib/supabase/server";
import type { Order, OrderInsert, OrderWithItems } from "@/lib/supabase/types";

export async function createOrder(order: OrderInsert): Promise<Order> {
  const supabase = createServerClient();

  const { data, error } = await supabase
    .from("orders")
    .insert(order)
    .select()
    .single();

  if (error) {
    throw new Error(`Failed to create order: ${error.message}`);
  }

  return data as Order;
}

export async function updateOrderStatus(
  id: string,
  status: Order["status"]
): Promise<Order> {
  const supabase = createServerClient();

  const { data, error } = await supabase
    .from("orders")
    .update({ status })
    .eq("id", id)
    .select()
    .single();

  if (error) {
    throw new Error(
      `Failed to update order "${id}" status to "${status}": ${error.message}`
    );
  }

  return data as Order;
}

export async function getOrderById(
  id: string
): Promise<OrderWithItems | null> {
  const supabase = createServerClient();

  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*)")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch order "${id}": ${error.message}`);
  }

  return data as OrderWithItems | null;
}

export async function getOrderByPaymentId(
  yocoPaymentId: string
): Promise<OrderWithItems | null> {
  const supabase = createServerClient();

  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*)")
    .eq("yoco_payment_id", yocoPaymentId)
    .single();

  if (error) {
    if (error.code === "PGRST116") {
      return null; // not found
    }
    throw new Error(
      `Failed to fetch order by payment id "${yocoPaymentId}": ${error.message}`
    );
  }

  return data as OrderWithItems;
}

/**
 * Atomically flips a pending order to paid. Returns true only for the caller
 * that made the change — that caller sends the email/WhatsApp, so the
 * payment-callback and the webhooks can race without double notifications.
 */
export async function markOrderPaidIfPending(id: string): Promise<boolean> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("orders")
    .update({ status: "paid" })
    .eq("id", id)
    .neq("status", "paid")
    .select("id");

  if (error) {
    throw new Error(`Failed to mark order "${id}" paid: ${error.message}`);
  }
  return (data?.length ?? 0) > 0;
}

export async function updateOrderFields(
  id: string,
  fields: Partial<Omit<Order, "id" | "created_at" | "updated_at">>
): Promise<void> {
  const supabase = createServerClient();
  const { error } = await supabase.from("orders").update(fields).eq("id", id);
  if (error) {
    throw new Error(`Failed to update order "${id}": ${error.message}`);
  }
}

/** Order the upsell token belongs to, while the token is still valid. */
export async function getOrderByUpsellToken(token: string): Promise<Order | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("orders")
    .select("*")
    .eq("upsell_token", token)
    .gt("upsell_token_expires_at", new Date().toISOString())
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch order by upsell token: ${error.message}`);
  }
  return data as Order | null;
}

export async function getUpsellOrder(parentOrderId: string, productId: string): Promise<Order | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("orders")
    .select("*")
    .eq("parent_order_id", parentOrderId)
    .eq("product_id", productId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch upsell order: ${error.message}`);
  }
  return data as Order | null;
}

/**
 * Takes a short lock before charging an upsell order. Returns false when another
 * request holds it (double click / two tabs) — that request must not charge.
 */
export async function acquireChargeLock(id: string, seconds = 60): Promise<boolean> {
  const supabase = createServerClient();
  const now = new Date();
  const { data, error } = await supabase
    .from("orders")
    .update({ charge_lock_until: new Date(now.getTime() + seconds * 1000).toISOString() })
    .eq("id", id)
    .or(`charge_lock_until.is.null,charge_lock_until.lt.${now.toISOString()}`)
    .select("id");

  if (error) {
    throw new Error(`Failed to lock order "${id}": ${error.message}`);
  }
  return (data?.length ?? 0) > 0;
}

export async function releaseChargeLock(id: string): Promise<void> {
  await updateOrderFields(id, { charge_lock_until: null });
}

export interface RemarketingOrderRow extends Order {
  product_name: string;
  product_slug: string;
  remarketing_enabled: boolean;
  remarketing_offer_1: string | null;
  remarketing_offer_2: string | null;
  remarketing_offer_3: string | null;
}

// Remarketing: get pending orders older than 30min but younger than 7 days
export async function getPendingOrdersForRemarketing(): Promise<
  RemarketingOrderRow[]
> {
  const supabase = createServerClient();

  const sevenDaysAgo = new Date(
    Date.now() - 7 * 24 * 60 * 60 * 1000
  ).toISOString();
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from("orders")
    .select(
      "*, products!inner(name, slug, remarketing_enabled, remarketing_offer_1, remarketing_offer_2, remarketing_offer_3)"
    )
    .eq("status", "pending")
    .lte("created_at", thirtyMinAgo)
    .gte("created_at", sevenDaysAgo);

  if (error) {
    throw new Error(
      `Failed to fetch pending orders for remarketing: ${error.message}`
    );
  }

  return (data || []).map((row: Record<string, unknown>) => {
    const products = row.products as {
      name: string;
      slug: string;
      remarketing_enabled: boolean;
      remarketing_offer_1: string | null;
      remarketing_offer_2: string | null;
      remarketing_offer_3: string | null;
    };
    const { products: _, ...order } = row;
    return {
      ...(order as unknown as Order),
      product_name: products.name,
      product_slug: products.slug,
      remarketing_enabled: products.remarketing_enabled,
      remarketing_offer_1: products.remarketing_offer_1,
      remarketing_offer_2: products.remarketing_offer_2,
      remarketing_offer_3: products.remarketing_offer_3,
    };
  });
}

export async function getSentRemarketingEmails(
  orderIds: string[]
): Promise<{ order_id: string; email_number: number }[]> {
  if (orderIds.length === 0) return [];
  const supabase = createServerClient();

  const { data, error } = await supabase
    .from("remarketing_emails")
    .select("order_id, email_number")
    .in("order_id", orderIds);

  if (error) {
    throw new Error(`Failed to fetch remarketing emails: ${error.message}`);
  }

  return data || [];
}

export async function recordRemarketingEmail(
  orderId: string,
  emailNumber: number
): Promise<void> {
  const supabase = createServerClient();

  const { error } = await supabase
    .from("remarketing_emails")
    .insert({ order_id: orderId, email_number: emailNumber });

  if (error && !error.message.includes("duplicate")) {
    throw new Error(`Failed to record remarketing email: ${error.message}`);
  }
}
