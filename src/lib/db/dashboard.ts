import { createServerClient } from "@/lib/supabase/server";
import type { DashboardOrder } from "@/lib/dashboard/metrics";

const PAGE_SIZE = 1000; // PostgREST's default row cap per request
const MAX_ROWS = 50_000;

interface Row {
  id: string;
  status: DashboardOrder["status"];
  total_amount: number;
  currency: string;
  created_at: string;
  buyer_name: string;
  buyer_email: string;
  product_id: string;
  parent_order_id: string | null;
  payment_split_code?: string | null;
  products: { name: string } | null;
}

/**
 * Orders on the user's own products since `from` (null = all time), newest first.
 * Only the columns the dashboard needs — never payment authorizations or tokens.
 */
export async function getDashboardOrders(
  userId: string,
  opts: { from: Date | null; productId?: string | null }
): Promise<DashboardOrder[]> {
  try {
    return await fetchOrders(userId, opts, true);
  } catch (err) {
    // Migration 010 not applied yet: keep the dashboard working, just without split info
    if (err instanceof Error && err.message.includes("payment_split_code")) {
      return fetchOrders(userId, opts, false);
    }
    throw err;
  }
}

async function fetchOrders(
  userId: string,
  opts: { from: Date | null; productId?: string | null },
  withSplit: boolean
): Promise<DashboardOrder[]> {
  const supabase = createServerClient();
  const out: DashboardOrder[] = [];
  const columns =
    "id, status, total_amount, currency, created_at, buyer_name, buyer_email, product_id, parent_order_id, " +
    (withSplit ? "payment_split_code, " : "") +
    "products!inner(name, user_id)";

  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    let query = supabase
      .from("orders")
      .select(columns)
      .eq("products.user_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (opts.from) query = query.gte("created_at", opts.from.toISOString());
    if (opts.productId) query = query.eq("product_id", opts.productId);

    const { data, error } = await query;
    if (error) throw new Error(`Failed to load dashboard orders: ${error.message}`);

    const rows = (data || []) as unknown as Row[];
    for (const r of rows) {
      out.push({
        id: r.id,
        status: r.status,
        total_amount: r.total_amount,
        currency: r.currency,
        created_at: r.created_at,
        buyer_name: r.buyer_name,
        buyer_email: r.buyer_email,
        product_id: r.product_id,
        product_name: r.products?.name || "—",
        parent_order_id: r.parent_order_id,
        payment_split_code: r.payment_split_code ?? null,
      });
    }
    if (rows.length < PAGE_SIZE) break;
  }

  return out;
}
