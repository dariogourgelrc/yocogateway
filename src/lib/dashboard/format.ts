import { getCurrencySymbol } from "@/lib/utils/currency";

// pt-PT drops the thousands separator on 4-digit numbers ("5949,00" next to
// "39 529,00"); a dashboard compares amounts side by side, so always group.
const moneyFmt = new Intl.NumberFormat("pt-PT", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: "always" as unknown as boolean,
});
const intFmt = new Intl.NumberFormat("pt-PT", { useGrouping: "always" as unknown as boolean });

export function formatMoney(cents: number, currency: string): string {
  return `${getCurrencySymbol(currency)} ${moneyFmt.format(cents / 100)}`;
}

export function formatInt(value: number): string {
  return intFmt.format(value);
}

/** Clean axis: 4–5 ticks on a 1 / 2 / 2.5 / 5 × 10ⁿ step. */
export function niceTicks(maxValue: number): number[] {
  if (maxValue <= 0) return [0, 25, 50, 75, 100];
  const rough = maxValue / 4;
  const exp = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * exp).find((s) => s >= rough)!;
  const top = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(Math.round(t * 100) / 100);
  return ticks;
}
