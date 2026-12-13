import Link from "next/link";
import {
  PENDING_WINDOW_HOURS,
  DASHBOARD_TIMEZONE,
  type DashboardData,
  type Period,
  type SaleStatus,
} from "@/lib/dashboard/metrics";
import { formatMoney } from "@/lib/dashboard/format";
import { FilterBar } from "./filter-bar";
import { RevenueChart } from "./revenue-chart";

// Status palette — reserved for state, always paired with an icon + label
const STATUS: Record<SaleStatus, { label: string; plural: string; color: string; icon: React.ReactNode }> = {
  approved: {
    label: "Aprovada",
    plural: "Aprovadas",
    color: "#0ca30c",
    icon: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  },
  pending: {
    label: "Pendente",
    plural: "Pendentes",
    color: "#b77f00",
    icon: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5V12l3 2" />
      </>
    ),
  },
  cancelled: {
    label: "Cancelada",
    plural: "Canceladas",
    color: "#d03b3b",
    icon: <path d="M7 7l10 10M17 7L7 17" />,
  },
};

function StatusIcon({ status, size = 16 }: { status: SaleStatus; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={STATUS[status].color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {STATUS[status].icon}
    </svg>
  );
}

function pct(value: number | null): string {
  return value === null ? "—" : `${new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 1 }).format(value * 100)}%`;
}

const dateFmt = new Intl.DateTimeFormat("pt-PT", {
  timeZone: DASHBOARD_TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

interface DashboardViewProps {
  data: DashboardData;
  period: Period;
  productId: string | null;
  products: { id: string; name: string }[];
  statusFilter: SaleStatus | null;
  /** keep these query params in links only when the user set them */
  explicit: { period: boolean; currency: boolean };
}

export function DashboardView({ data, period, productId, products, statusFilter, explicit }: DashboardViewProps) {
  const money = (cents: number) => formatMoney(cents, data.currency);
  const hasOrders = data.currencies.length > 0;

  const statusHref = (s: SaleStatus | null) => {
    const q = new URLSearchParams();
    if (explicit.period) q.set("period", period);
    if (productId) q.set("product", productId);
    if (explicit.currency) q.set("currency", data.currency);
    if (s) q.set("status", s);
    const qs = q.toString();
    return `/admin/dashboard${qs ? `?${qs}` : ""}`;
  };

  const tiles: { status: SaleStatus; totals: { count: number; amount: number }; note: string }[] = [
    { status: "approved", totals: data.approved, note: "Pagamento confirmado" },
    { status: "pending", totals: data.pending, note: `Não pagas há menos de ${PENDING_WINDOW_HOURS}h` },
    { status: "cancelled", totals: data.cancelled, note: `Não pagas após ${PENDING_WINDOW_HOURS}h ou recusadas` },
  ];
  const topMax = Math.max(1, ...data.topProducts.map((p) => p.amount));

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-bold">Dashboard</h1>
      </div>

      <div className="mb-6">
        <FilterBar
          period={period}
          productId={productId}
          currency={data.currency}
          products={products}
          currencies={data.currencies.map((c) => c.code)}
        />
      </div>

      {/* Hero: the one number this page leads with */}
      <section className="mb-6 min-w-0 rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <p className="text-sm text-gray-500">Receita aprovada</p>
        <p className="mt-1 break-words text-4xl font-semibold tracking-tight text-gray-900 sm:text-5xl">{money(data.approved.amount)}</p>
        <p className="mt-2 text-sm text-gray-600">
          {data.approved.count} {data.approved.count === 1 ? "venda aprovada" : "vendas aprovadas"}
          {data.upsell.count > 0 && (
            <>
              {" · "}inclui {money(data.upsell.amount)} de upsell one click ({data.upsell.count})
            </>
          )}
          {data.split.count > 0 && (
            <>
              {" · "}
              {money(data.split.amount)} via split ({data.split.count})
            </>
          )}
        </p>
        {data.currencies.length > 1 && (
          <p className="mt-2 text-xs text-gray-500">
            Valores em {data.currency}. Também há vendas em{" "}
            {data.currencies.filter((c) => c.code !== data.currency).map((c) => c.code).join(", ")}. Troque a moeda no filtro.
          </p>
        )}
      </section>

      {/* KPI row */}
      <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {tiles.map(({ status, totals, note }) => (
          <Link
            key={status}
            href={statusHref(status)}
            className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm transition-colors hover:border-gray-300"
          >
            <p className="flex items-center gap-1.5 text-sm text-gray-600">
              <StatusIcon status={status} />
              {STATUS[status].plural}
            </p>
            <p className="mt-2 text-2xl font-semibold text-gray-900">{totals.count}</p>
            <p className="text-sm text-gray-700">{money(totals.amount)}</p>
            <p className="mt-1 text-xs text-gray-500">{note}</p>
          </Link>
        ))}
        <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <p className="text-sm text-gray-600">Taxa de aprovação</p>
          <p className="mt-2 text-2xl font-semibold text-gray-900">{pct(data.approvalRate)}</p>
          <p className="mt-1 text-xs text-gray-500">Aprovadas ÷ (aprovadas + canceladas)</p>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <p className="text-sm text-gray-600">Ticket médio</p>
          <p className="mt-2 text-2xl font-semibold text-gray-900">
            {data.averageTicket === null ? "—" : money(data.averageTicket)}
          </p>
          <p className="mt-1 text-xs text-gray-500">Por venda aprovada</p>
        </div>
      </section>

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <section className="min-w-0 rounded-lg border border-gray-200 bg-white p-5 shadow-sm lg:col-span-2">
          <h2 className="text-base font-semibold text-gray-900">Receita aprovada</h2>
          <p className="mb-4 text-xs text-gray-500">
            Por {data.granularity === "hour" ? "hora" : data.granularity === "day" ? "dia" : "mês"} · {data.currency} · horário de Joanesburgo
          </p>
          <RevenueChart series={data.series} currency={data.currency} />
        </section>

        <section className="min-w-0 rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-gray-900">Produtos que mais vendem</h2>
          <p className="mb-4 text-xs text-gray-500">Receita aprovada no período</p>
          {data.topProducts.length === 0 ? (
            <p className="text-sm text-gray-500">Nenhuma venda aprovada no período.</p>
          ) : (
            <ul className="space-y-4">
              {data.topProducts.map((p) => (
                <li key={p.product_id}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate text-gray-800">{p.name}</span>
                    <span className="shrink-0 font-medium text-gray-900">{money(p.amount)}</span>
                  </div>
                  <div className="mt-1.5 h-2 rounded-full bg-[#cde2fb]">
                    <div className="h-2 rounded-full bg-[#2a78d6]" style={{ width: `${(p.amount / topMax) * 100}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {p.count} {p.count === 1 ? "venda" : "vendas"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Orders */}
      <section className="rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-4">
          <h2 className="text-base font-semibold text-gray-900">Pedidos</h2>
          <nav className="flex gap-1 text-sm" aria-label="Filtrar por status">
            {([null, "approved", "pending", "cancelled"] as const).map((s) => (
              <Link
                key={s ?? "all"}
                href={statusHref(s)}
                aria-current={statusFilter === s ? "true" : undefined}
                className={`rounded-md px-2.5 py-1 ${
                  statusFilter === s ? "bg-gray-100 font-medium text-gray-900" : "text-gray-500 hover:text-gray-900"
                }`}
              >
                {s ? STATUS[s].plural : "Todos"}
              </Link>
            ))}
          </nav>
        </div>

        {!hasOrders || data.recent.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-gray-500">Nenhum pedido neste filtro.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr>
                  <th className="px-5 py-2 font-medium">Data</th>
                  <th className="px-5 py-2 font-medium">Cliente</th>
                  <th className="px-5 py-2 font-medium">Produto</th>
                  <th className="px-5 py-2 text-right font-medium">Valor</th>
                  <th className="px-5 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody style={{ fontVariantNumeric: "tabular-nums" }}>
                {data.recent.map((o) => (
                  <tr key={o.id} className="border-t border-gray-100">
                    <td className="whitespace-nowrap px-5 py-3 text-gray-600">{dateFmt.format(new Date(o.created_at))}</td>
                    <td className="px-5 py-3">
                      <div className="text-gray-900">{o.buyer_name}</div>
                      <div className="text-xs text-gray-500">{o.buyer_email}</div>
                    </td>
                    <td className="px-5 py-3 text-gray-700">
                      {o.product_name}
                      {o.parent_order_id && (
                        <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">Upsell</span>
                      )}
                      {o.payment_split_code && (
                        <span
                          className="ml-2 inline-flex items-center gap-1 rounded border border-gray-200 px-1.5 py-0.5 text-xs text-gray-600"
                          title={`Split na Paystack: ${o.payment_split_code}`}
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M6 3v6a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6M18 3v6a6 6 0 0 1-6 6" />
                          </svg>
                          Split
                          <span className="sr-only"> {o.payment_split_code}</span>
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right text-gray-900">{money(o.total_amount)}</td>
                    <td className="px-5 py-3">
                      <span className="inline-flex items-center gap-1.5 text-gray-700">
                        <StatusIcon status={o.sale_status} size={14} />
                        {STATUS[o.sale_status].label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.recent.length === 50 && (
              <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-500">Mostrando os 50 pedidos mais recentes deste filtro.</p>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
