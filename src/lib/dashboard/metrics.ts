/**
 * Sales dashboard maths — pure functions, no DB, so they're easy to test.
 *
 * Status rules (the database only stores pending / paid / failed):
 *   approved  = paid
 *   cancelled = failed, or still unpaid PENDING_WINDOW_HOURS after checkout
 *               (the payment session has expired — the buyer gave up)
 *   pending   = unpaid and younger than that window (may still be paid)
 */

export const PENDING_WINDOW_HOURS = 24;
export const DASHBOARD_TIMEZONE = "Africa/Johannesburg";

export type SaleStatus = "approved" | "pending" | "cancelled";
export type Period = "today" | "7d" | "30d" | "90d" | "all";
export const PERIODS: { value: Period; label: string }[] = [
  { value: "today", label: "Hoje" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
  { value: "90d", label: "90 dias" },
  { value: "all", label: "Tudo" },
];

export interface DashboardOrder {
  id: string;
  status: "pending" | "paid" | "failed";
  total_amount: number; // cents
  currency: string;
  created_at: string;
  buyer_name: string;
  buyer_email: string;
  product_id: string;
  product_name: string;
  parent_order_id: string | null;
  payment_split_code: string | null; // Paystack split (SPL_) or subaccount (ACCT_)
}

export function classifyStatus(
  order: Pick<DashboardOrder, "status" | "created_at">,
  now: Date
): SaleStatus {
  if (order.status === "paid") return "approved";
  if (order.status === "failed") return "cancelled";
  const ageMs = now.getTime() - new Date(order.created_at).getTime();
  return ageMs > PENDING_WINDOW_HOURS * 3600_000 ? "cancelled" : "pending";
}

export function parsePeriod(value: string | undefined): Period {
  return PERIODS.some((p) => p.value === value) ? (value as Period) : "30d";
}

// ---------- time zone helpers (no date library) ----------

/** "YYYY-MM-DD" of an instant in the given time zone. */
export function dayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function hourIn(date: Date, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(date)
  );
}

/** Minutes the zone is ahead of UTC at that instant. */
function offsetMinutes(date: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** The instant local midnight of `key` (YYYY-MM-DD) happens in the zone. */
export function startOfDay(key: string, timeZone: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  return new Date(guess.getTime() - offsetMinutes(guess, timeZone) * 60000);
}

function addDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Start of the selected period (null = all time). "7 dias" includes today. */
export function periodStart(period: Period, now: Date, timeZone = DASHBOARD_TIMEZONE): Date | null {
  const today = dayKey(now, timeZone);
  switch (period) {
    case "today":
      return startOfDay(today, timeZone);
    case "7d":
      return startOfDay(addDays(today, -6), timeZone);
    case "30d":
      return startOfDay(addDays(today, -29), timeZone);
    case "90d":
      return startOfDay(addDays(today, -89), timeZone);
    case "all":
      return null;
  }
}

// ---------- aggregation ----------

export interface StatusTotals {
  count: number;
  amount: number; // cents
}

export interface SeriesPoint {
  key: string;
  label: string; // axis label
  tooltip: string; // full date / hour
  amount: number; // approved cents
  count: number; // approved orders
}

export interface ProductRow {
  product_id: string;
  name: string;
  count: number;
  amount: number;
}

export interface RecentOrder extends DashboardOrder {
  sale_status: SaleStatus;
}

export interface DashboardData {
  currency: string;
  /** every currency with orders in the period, most approved sales first */
  currencies: { code: string; approvedCount: number; orders: number }[];
  approved: StatusTotals;
  pending: StatusTotals;
  cancelled: StatusTotals;
  /** approved / (approved + cancelled) — pending orders haven't decided yet */
  approvalRate: number | null;
  averageTicket: number | null;
  upsell: StatusTotals; // approved one-click upsell orders (part of approved)
  split: StatusTotals; // approved Paystack sales that went through a split (part of approved)
  series: SeriesPoint[];
  granularity: "hour" | "day" | "month";
  topProducts: ProductRow[];
  recent: RecentOrder[];
}

const MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function emptyTotals(): StatusTotals {
  return { count: 0, amount: 0 };
}

export function computeDashboard(
  orders: DashboardOrder[],
  opts: {
    now: Date;
    period: Period;
    currency?: string | null;
    statusFilter?: SaleStatus | null;
    timeZone?: string;
    recentLimit?: number;
  }
): DashboardData {
  const tz = opts.timeZone || DASHBOARD_TIMEZONE;
  const start = periodStart(opts.period, opts.now, tz);
  const inPeriod = orders.filter((o) => !start || new Date(o.created_at) >= start);

  // Money in different currencies can't be summed — the dashboard shows one at a time
  // Default currency = the one with the most approved sales (amounts in different
  // currencies aren't comparable, counts are)
  const byCurrency = new Map<string, { approvedCount: number; orders: number }>();
  for (const o of inPeriod) {
    const c = byCurrency.get(o.currency) || { approvedCount: 0, orders: 0 };
    c.orders += 1;
    if (o.status === "paid") c.approvedCount += 1;
    byCurrency.set(o.currency, c);
  }
  const currencies = [...byCurrency.entries()]
    .map(([code, v]) => ({ code, ...v }))
    .sort((a, b) => b.approvedCount - a.approvedCount || b.orders - a.orders);
  const currency =
    (opts.currency && byCurrency.has(opts.currency) ? opts.currency : currencies[0]?.code) ||
    opts.currency ||
    "ZAR";

  const scoped = inPeriod.filter((o) => o.currency === currency);
  const approved = emptyTotals();
  const pending = emptyTotals();
  const cancelled = emptyTotals();
  const upsell = emptyTotals();
  const split = emptyTotals();
  const products = new Map<string, ProductRow>();
  const recent: RecentOrder[] = [];

  for (const o of scoped) {
    const s = classifyStatus(o, opts.now);
    const bucket = s === "approved" ? approved : s === "pending" ? pending : cancelled;
    bucket.count += 1;
    bucket.amount += o.total_amount;
    if (s === "approved") {
      if (o.parent_order_id) {
        upsell.count += 1;
        upsell.amount += o.total_amount;
      }
      if (o.payment_split_code) {
        split.count += 1;
        split.amount += o.total_amount;
      }
      const row = products.get(o.product_id) || { product_id: o.product_id, name: o.product_name, count: 0, amount: 0 };
      row.count += 1;
      row.amount += o.total_amount;
      products.set(o.product_id, row);
    }
    if (!opts.statusFilter || opts.statusFilter === s) recent.push({ ...o, sale_status: s });
  }

  recent.sort((a, b) => b.created_at.localeCompare(a.created_at));

  const decided = approved.count + cancelled.count;
  return {
    currency,
    currencies,
    approved,
    pending,
    cancelled,
    approvalRate: decided > 0 ? approved.count / decided : null,
    averageTicket: approved.count > 0 ? Math.round(approved.amount / approved.count) : null,
    upsell,
    split,
    ...buildSeries(scoped, opts.now, opts.period, start, tz),
    topProducts: [...products.values()].sort((a, b) => b.amount - a.amount).slice(0, 5),
    recent: recent.slice(0, opts.recentLimit ?? 50),
  };
}

/** Approved revenue over time: by hour for "today", by day, or by month for long ranges. */
function buildSeries(
  orders: DashboardOrder[],
  now: Date,
  period: Period,
  start: Date | null,
  tz: string
): { series: SeriesPoint[]; granularity: "hour" | "day" | "month" } {
  const paid = orders.filter((o) => o.status === "paid");

  if (period === "today") {
    const currentHour = hourIn(now, tz);
    const series: SeriesPoint[] = Array.from({ length: currentHour + 1 }, (_, h) => ({
      key: String(h),
      label: `${String(h).padStart(2, "0")}h`,
      tooltip: `Hoje, ${String(h).padStart(2, "0")}:00–${String(h).padStart(2, "0")}:59`,
      amount: 0,
      count: 0,
    }));
    for (const o of paid) {
      const point = series[hourIn(new Date(o.created_at), tz)];
      if (point) {
        point.amount += o.total_amount;
        point.count += 1;
      }
    }
    return { series, granularity: "hour" };
  }

  const today = dayKey(now, tz);
  const firstKey = start
    ? dayKey(start, tz)
    : paid.reduce((min, o) => {
        const k = dayKey(new Date(o.created_at), tz);
        return k < min ? k : min;
      }, today);
  const spanDays = Math.round((Date.parse(today) - Date.parse(firstKey)) / 86400000) + 1;

  if (spanDays > 120) {
    const series: SeriesPoint[] = [];
    let [y, m] = firstKey.split("-").map(Number);
    const [ty, tm] = today.split("-").map(Number);
    while (y < ty || (y === ty && m <= tm)) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      series.push({ key, label: `${MONTHS_PT[m - 1]}/${String(y).slice(2)}`, tooltip: `${MONTHS_PT[m - 1]} ${y}`, amount: 0, count: 0 });
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    const index = new Map(series.map((p, i) => [p.key, i]));
    for (const o of paid) {
      const i = index.get(dayKey(new Date(o.created_at), tz).slice(0, 7));
      if (i !== undefined) {
        series[i].amount += o.total_amount;
        series[i].count += 1;
      }
    }
    return { series, granularity: "month" };
  }

  const series: SeriesPoint[] = [];
  for (let i = 0; i < spanDays; i++) {
    const key = addDays(firstKey, i);
    const [y, m, d] = key.split("-").map(Number);
    series.push({ key, label: `${d}/${m}`, tooltip: `${d} ${MONTHS_PT[m - 1]} ${y}`, amount: 0, count: 0 });
  }
  const index = new Map(series.map((p, i) => [p.key, i]));
  for (const o of paid) {
    const i = index.get(dayKey(new Date(o.created_at), tz));
    if (i !== undefined) {
      series[i].amount += o.total_amount;
      series[i].count += 1;
    }
  }
  return { series, granularity: "day" };
}
