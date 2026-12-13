/**
 * @jest-environment node
 */
import {
  classifyStatus,
  computeDashboard,
  dayKey,
  parsePeriod,
  periodStart,
  startOfDay,
  type DashboardOrder,
} from "./metrics";

const TZ = "Africa/Johannesburg"; // UTC+2, no DST
const NOW = new Date("2026-12-13T10:30:00Z"); // 12:30 in Johannesburg

let seq = 0;
function order(partial: Partial<DashboardOrder>): DashboardOrder {
  seq += 1;
  return {
    id: `o${seq}`,
    status: "paid",
    total_amount: 10000,
    currency: "ZAR",
    created_at: "2026-12-13T08:00:00Z",
    buyer_name: "Buyer",
    buyer_email: "b@example.com",
    product_id: "p1",
    product_name: "Aircon",
    parent_order_id: null,
    payment_split_code: null,
    ...partial,
  };
}

describe("classifyStatus", () => {
  it("paid is approved", () => {
    expect(classifyStatus({ status: "paid", created_at: "2026-01-01T00:00:00Z" }, NOW)).toBe("approved");
  });
  it("failed is cancelled", () => {
    expect(classifyStatus({ status: "failed", created_at: NOW.toISOString() }, NOW)).toBe("cancelled");
  });
  it("unpaid under 24h is pending, over 24h is cancelled", () => {
    expect(classifyStatus({ status: "pending", created_at: "2026-12-12T11:00:00Z" }, NOW)).toBe("pending");
    expect(classifyStatus({ status: "pending", created_at: "2026-12-12T10:00:00Z" }, NOW)).toBe("cancelled");
  });
});

describe("periods and time zone", () => {
  it("defaults unknown periods to 30 days", () => {
    expect(parsePeriod(undefined)).toBe("30d");
    expect(parsePeriod("nope")).toBe("30d");
    expect(parsePeriod("7d")).toBe("7d");
  });

  it("finds local midnight in Johannesburg", () => {
    expect(startOfDay("2026-12-13", TZ).toISOString()).toBe("2026-12-12T22:00:00.000Z");
  });

  it("'today' starts at local midnight, '7 dias' includes today", () => {
    expect(periodStart("today", NOW, TZ)?.toISOString()).toBe("2026-12-12T22:00:00.000Z");
    expect(periodStart("7d", NOW, TZ)?.toISOString()).toBe("2026-12-06T22:00:00.000Z");
    expect(periodStart("all", NOW, TZ)).toBeNull();
  });

  it("buckets late-evening UTC orders into the next local day", () => {
    expect(dayKey(new Date("2026-12-12T23:30:00Z"), TZ)).toBe("2026-12-13");
  });
});

describe("computeDashboard", () => {
  const orders = [
    order({ total_amount: 34900, payment_split_code: "SPL_abc" }),
    order({ total_amount: 9900, product_id: "p2", product_name: "Warranty", parent_order_id: "o1" }),
    order({ status: "pending", total_amount: 34900, created_at: "2026-12-13T09:00:00Z" }), // pending
    order({ status: "pending", total_amount: 34900, created_at: "2026-12-10T09:00:00Z" }), // abandoned
    order({ status: "failed", total_amount: 5000, created_at: "2026-12-11T09:00:00Z" }),
    order({ total_amount: 50000, currency: "NAD", created_at: "2026-12-12T09:00:00Z" }),
    order({ total_amount: 99999, created_at: "2026-10-01T09:00:00Z" }), // outside 30d
  ];

  it("totals approved, pending and cancelled in the leading currency", () => {
    const d = computeDashboard(orders, { now: NOW, period: "30d", timeZone: TZ });
    expect(d.currency).toBe("ZAR");
    expect(d.approved).toEqual({ count: 2, amount: 44800 });
    expect(d.pending).toEqual({ count: 1, amount: 34900 });
    expect(d.cancelled).toEqual({ count: 2, amount: 39900 });
    expect(d.upsell).toEqual({ count: 1, amount: 9900 });
    expect(d.split).toEqual({ count: 1, amount: 34900 });
    expect(d.approvalRate).toBe(0.5);
    expect(d.averageTicket).toBe(22400);
  });

  it("never sums different currencies", () => {
    const d = computeDashboard(orders, { now: NOW, period: "30d", currency: "NAD", timeZone: TZ });
    expect(d.currency).toBe("NAD");
    expect(d.approved).toEqual({ count: 1, amount: 50000 });
    expect(d.currencies.map((c) => c.code)).toEqual(["ZAR", "NAD"]);
  });

  it("ranks products by approved revenue", () => {
    const d = computeDashboard(orders, { now: NOW, period: "30d", timeZone: TZ });
    expect(d.topProducts.map((p) => p.name)).toEqual(["Aircon", "Warranty"]);
  });

  it("builds one bucket per day with approved revenue only", () => {
    const d = computeDashboard(orders, { now: NOW, period: "7d", timeZone: TZ });
    expect(d.granularity).toBe("day");
    expect(d.series).toHaveLength(7);
    expect(d.series[6]).toMatchObject({ key: "2026-12-13", amount: 44800, count: 2 });
  });

  it("uses hours for today", () => {
    const d = computeDashboard(orders, { now: NOW, period: "today", timeZone: TZ });
    expect(d.granularity).toBe("hour");
    expect(d.series).toHaveLength(13); // 00h..12h local
    expect(d.series[10]).toMatchObject({ amount: 44800 }); // 08:00Z = 10h local
  });

  it("filters the order list by status, newest first", () => {
    const d = computeDashboard(orders, { now: NOW, period: "30d", statusFilter: "cancelled", timeZone: TZ });
    expect(d.recent.map((o) => o.sale_status)).toEqual(["cancelled", "cancelled"]);
    expect(d.recent[0].created_at > d.recent[1].created_at).toBe(true);
  });

  it("handles a period with no orders", () => {
    const d = computeDashboard([], { now: NOW, period: "7d", timeZone: TZ });
    expect(d.approved.count).toBe(0);
    expect(d.approvalRate).toBeNull();
    expect(d.averageTicket).toBeNull();
    expect(d.series).toHaveLength(7);
  });
});
