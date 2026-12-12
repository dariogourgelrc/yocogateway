import { getCurrentUser } from "@/lib/supabase/server";
import { getProductsByUserId } from "@/lib/db/products";
import { getDashboardOrders } from "@/lib/db/dashboard";
import { computeDashboard, parsePeriod, periodStart } from "@/lib/dashboard/metrics";
import { DashboardView } from "@/components/admin/dashboard/dashboard-view";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; product?: string; currency?: string; status?: string }>;
}) {
  const params = await searchParams;
  const user = await getCurrentUser();
  const period = parsePeriod(params.period);
  const statusFilter = (["approved", "pending", "cancelled"] as const).find((s) => s === params.status) ?? null;
  const now = new Date();

  const products = await getProductsByUserId(user!.id);
  const productId = products.some((p) => p.id === params.product) ? params.product! : null;
  const orders = await getDashboardOrders(user!.id, { from: periodStart(period, now), productId });
  const data = computeDashboard(orders, { now, period, currency: params.currency, statusFilter });

  return (
    <DashboardView
      data={data}
      period={period}
      productId={productId}
      products={products.map((p) => ({ id: p.id, name: p.name }))}
      statusFilter={statusFilter}
      explicit={{ period: !!params.period, currency: !!params.currency }}
    />
  );
}
