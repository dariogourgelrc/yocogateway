"use client";

import { useEffect, useRef, useState } from "react";
import { getCurrencySymbol } from "@/lib/utils/currency";
import { formatInt, formatMoney, niceTicks } from "@/lib/dashboard/format";
import type { SeriesPoint } from "@/lib/dashboard/metrics";

/**
 * Approved revenue over time — one series, so no legend (the card title names it).
 * Columns: ≤24px, 4px rounded tops, square at the baseline; hairline grid; the
 * column slot is the hover/focus target; a table view carries every value.
 */

const SERIES = "#2a78d6"; // categorical slot 1 (blue)
const SERIES_HOVER = "#5598e7";
const GRID = "#e1e0d9";
const BASELINE = "#c3c2b7";
const MUTED = "#898781";

const HEIGHT = 240;
const PAD = { top: 12, right: 8, bottom: 28, left: 56 };

function compact(value: number): string {
  if (value >= 1_000_000) return `${+(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${+(value / 1000).toFixed(1)}K`;
  return formatInt(value);
}

function columnPath(x: number, y: number, w: number, h: number): string {
  if (h <= 0) return "";
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

export function RevenueChart({ series, currency }: { series: SeriesPoint[]; currency: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0); // measured — never force the layout wider
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ticks = niceTicks(Math.max(0, ...series.map((p) => p.amount / 100)));
  const maxMajor = ticks[ticks.length - 1];
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const slot = series.length > 0 ? plotW / series.length : plotW;
  const barW = Math.max(2, Math.min(24, slot - 2)); // 2px surface gap when bars touch
  const labelEvery = Math.max(1, Math.ceil(series.length / Math.floor(plotW / 48)));
  const y = (major: number) => PAD.top + plotH - (major / maxMajor) * plotH;
  const symbol = getCurrencySymbol(currency);

  const activePoint = active !== null ? series[active] : null;
  const tooltipX = active !== null ? PAD.left + slot * active + slot / 2 : 0;

  return (
    <div>
      <div ref={wrapRef} className="relative w-full min-w-0" style={{ minHeight: HEIGHT }} onPointerLeave={() => setActive(null)}>
        {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Receita aprovada por período, em ${currency}`}
          className="block"
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? BASELINE : GRID} strokeWidth={1} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={MUTED} style={{ fontVariantNumeric: "tabular-nums" }}>
                {t === 0 ? `${symbol} 0` : compact(t)}
              </text>
            </g>
          ))}

          {series.map((p, i) => {
            const h = ((p.amount / 100) / maxMajor) * plotH;
            const x = PAD.left + slot * i + (slot - barW) / 2;
            return (
              <g key={p.key}>
                <path d={columnPath(x, PAD.top + plotH - h, barW, h)} fill={active === i ? SERIES_HOVER : SERIES} />
                {i % labelEvery === 0 && (
                  <text x={PAD.left + slot * i + slot / 2} y={HEIGHT - 8} textAnchor="middle" fontSize={11} fill={MUTED}>
                    {p.label}
                  </text>
                )}
                {/* Hit target: the whole column slot, not just the painted bar */}
                <rect
                  x={PAD.left + slot * i}
                  y={PAD.top}
                  width={slot}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${p.tooltip}: ${formatMoney(p.amount, currency)}, ${p.count} ${p.count === 1 ? "venda" : "vendas"}`}
                  onPointerMove={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  style={{ outline: "none", cursor: "default" }}
                />
              </g>
            );
          })}
        </svg>
        )}

        {activePoint && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md"
            style={{ left: Math.min(Math.max(tooltipX, 80), width - 80) }}
          >
            <div className="text-sm font-semibold text-gray-900">{formatMoney(activePoint.amount, currency)}</div>
            <div className="text-gray-600">
              {activePoint.count} {activePoint.count === 1 ? "venda aprovada" : "vendas aprovadas"}
            </div>
            <div className="text-gray-500">{activePoint.tooltip}</div>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => setShowTable((v) => !v)}
        className="mt-2 text-xs text-gray-500 underline hover:text-gray-800"
        aria-expanded={showTable}
      >
        {showTable ? "Ocultar tabela" : "Ver em tabela"}
      </button>
      {showTable && (
        <div className="mt-2 max-h-64 overflow-auto rounded border border-gray-100">
          <table className="w-full text-sm" style={{ fontVariantNumeric: "tabular-nums" }}>
            <thead className="sticky top-0 bg-gray-50 text-left text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2 font-medium">Período</th>
                <th className="px-3 py-2 text-right font-medium">Vendas</th>
                <th className="px-3 py-2 text-right font-medium">Receita aprovada</th>
              </tr>
            </thead>
            <tbody>
              {series.map((p) => (
                <tr key={p.key} className="border-t border-gray-100">
                  <td className="px-3 py-1.5 text-gray-700">{p.tooltip}</td>
                  <td className="px-3 py-1.5 text-right text-gray-700">{p.count}</td>
                  <td className="px-3 py-1.5 text-right text-gray-900">{formatMoney(p.amount, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
