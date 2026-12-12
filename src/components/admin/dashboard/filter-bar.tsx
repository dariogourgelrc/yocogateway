"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { PERIODS, type Period } from "@/lib/dashboard/metrics";

interface FilterBarProps {
  period: Period;
  productId: string | null;
  currency: string;
  products: { id: string; name: string }[];
  currencies: string[];
}

/** One row above everything it scopes: period first, then product and currency. */
export function FilterBar({ period, productId, currency, products, currencies }: FilterBarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const hrefWith = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams?.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    params.delete("status"); // a new slice starts from all statuses
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  const go = (changes: Record<string, string | null>) =>
    startTransition(() => router.push(hrefWith(changes)));

  return (
    <div className={`flex flex-wrap items-center gap-3 transition-opacity ${pending ? "opacity-60" : ""}`}>
      <div className="flex rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="Período">
        {PERIODS.map((p) => (
          <Link
            key={p.value}
            href={hrefWith({ period: p.value })}
            aria-current={p.value === period ? "true" : undefined}
            className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
              p.value === period ? "bg-gray-900 font-medium text-white" : "text-gray-600 hover:bg-gray-50"
            }`}
          >
            {p.label}
          </Link>
        ))}
      </div>

      <select
        value={productId || ""}
        onChange={(e) => go({ product: e.target.value || null })}
        className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 focus:outline-none focus:ring-1 focus:ring-black"
        aria-label="Produto"
      >
        <option value="">Todos os produtos</option>
        {products.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>

      {currencies.length > 1 && (
        <select
          value={currency}
          onChange={(e) => go({ currency: e.target.value })}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 focus:outline-none focus:ring-1 focus:ring-black"
          aria-label="Moeda"
        >
          {currencies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
