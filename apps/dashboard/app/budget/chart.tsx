"use client";

import { useState } from "react";
import { ColumnChart } from "../components/charts";
import { minutes, num, usd } from "../../lib/format";

export interface DayRow {
  day: string;
  usdReal: number;
  usdNotional: number;
  minutes: number;
  runs: number;
  tokens: number;
}

const METRICS = {
  usdReal: { label: "Real USD", format: (v: number) => usd(v) },
  usdNotional: { label: "Notional USD", format: (v: number) => usd(v) },
  minutes: { label: "Agent time", format: (v: number) => minutes(v) },
  runs: { label: "Runs", format: (v: number) => String(Math.round(v)) },
  tokens: { label: "Tokens", format: (v: number) => num(v) },
} as const;
type Metric = keyof typeof METRICS;

const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
const full = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });

/** The last 14 days of agent use, one metric at a time (one axis, one series). */
export function BudgetChart({ rows, initial = "usdReal" }: { rows: DayRow[]; initial?: Metric }) {
  const [metric, setMetric] = useState<Metric>(initial);
  const m = METRICS[metric];
  return (
    <section className="card">
      <div className="card-head">
        <h3>Last 14 days</h3>
        <div className="actions">
          <div className="segmented" role="group" aria-label="Metric">
            {(Object.keys(METRICS) as Metric[]).map((k) => (
              <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)}>
                {METRICS[k].label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="card-body" style={{ paddingTop: 44 }}>
        <ColumnChart title={m.label} format={m.format} data={rows.map((r) => ({ key: r.day, label: short(r.day), fullLabel: full(r.day), value: r[metric] }))} height={200} />
      </div>
    </section>
  );
}
