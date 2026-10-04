import { shapeLabel } from "@oe/core";

/** Scout's estimate of the size of the prize (`candidate.revenue_ceiling`), and what the customer gets. */
type Json = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** "$300", "$6k", "$12.5k" */
export function usdShort(n: number): string {
  if (n < 1000) return `$${Math.round(n)}`;
  const k = n / 1000;
  return `$${k >= 10 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)}k`;
}

export interface Prize {
  monthlyUsd: number;
  buyers: string;
  price: string;
  basis: string;
}

export function prizeOf(candidate: Json | null | undefined): Prize | null {
  const r = (candidate?.revenue_ceiling ?? null) as Json | null;
  if (!r || typeof r.monthly_usd !== "number") return null;
  return { monthlyUsd: r.monthly_usd, buyers: str(r.buyers), price: str(r.price), basis: str(r.basis) };
}

/** Rows for the "How it makes money" lists: what they get, where they are, and the prize. */
export function shapeRows(candidate: Json | null | undefined): Array<[string, string]> {
  const c = candidate ?? {};
  const p = prizeOf(c);
  return (
    [
      ["What they get", str(c.product_shape) ? shapeLabel(str(c.product_shape)) : ""],
      ["Found through", str(c.community)],
      ["Size of the prize", p ? `Up to ${usdShort(p.monthlyUsd)} a month. ${[p.buyers, p.price].filter(Boolean).join(" · ")}${p.basis ? `. Based on: ${p.basis.replace(/[.\s]+$/, "")}.` : ""}` : ""],
    ] as Array<[string, string]>
  ).filter(([, v]) => v);
}
