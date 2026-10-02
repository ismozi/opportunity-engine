"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Table2 } from "lucide-react";

export interface ColumnDatum {
  key: string;
  /** Axis label (short). */
  label: string;
  /** Tooltip / table label (long). */
  fullLabel?: string;
  value: number;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 3, 4, 5, 6, 8, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

/**
 * Single-series column chart (dataviz specs: ≤24px columns, 4px rounded data end, square at the baseline, hairline
 * grid, per-column hover + focus tooltip, table view as the accessible twin).
 */
export function ColumnChart({
  data,
  title,
  format = (v) => String(v),
  height = 168,
  color = "var(--series-1)",
}: {
  data: ColumnDatum[];
  title: string;
  format?: (v: number) => string;
  height?: number;
  color?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const max = useMemo(() => niceMax(Math.max(0, ...data.map((d) => d.value))), [data]);
  const left = 34;
  const bottom = 22;
  const top = 8;
  const plotW = width - left - 4;
  const plotH = height - bottom - top;
  const band = data.length ? plotW / data.length : plotW;
  const barW = Math.max(4, Math.min(24, band * 0.62));
  const labelEvery = band < 30 ? Math.ceil(30 / band) : 1;
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const ticks = Number.isInteger(max / 2) ? [0, max / 2, max] : [0, max];
  const total = data.reduce((s, d) => s + d.value, 0);

  return (
    <div className="chart" ref={ref}>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: -38, marginBottom: 14, minHeight: 24 }}>
        <button type="button" className="btn ghost xs" aria-pressed={table} onClick={() => setTable((t) => !t)} title={table ? "Show the chart" : "Show as a table"}>
          <Table2 aria-hidden />
          {table ? "Chart" : "Table"}
        </button>
      </div>
      {table ? (
        <div className="table-wrap" style={{ maxHeight: height + 40, overflowY: "auto" }}>
          <table className="table compact">
            <thead>
              <tr>
                <th>Day</th>
                <th className="num">{title}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.key}>
                  <td>{d.fullLabel ?? d.label}</td>
                  <td className="num">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <svg width={width} height={height} role="img" aria-label={`${title}: ${data.map((d) => `${d.fullLabel ?? d.label} ${format(d.value)}`).join(", ")}. Total ${format(total)}.`}>
          <g className="chart-grid">
            {ticks.map((t) => (
              <line key={t} x1={left} x2={width - 4} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} />
            ))}
          </g>
          <g className="chart-axis">
            {ticks.map((t) => (
              <text key={t} x={left - 8} y={y(t) + 4} textAnchor="end">
                {format(t)}
              </text>
            ))}
            {data.map((d, i) =>
              i % labelEvery === 0 ? (
                <text key={d.key} x={left + band * i + band / 2} y={height - 6} textAnchor="middle">
                  {d.label}
                </text>
              ) : null,
            )}
          </g>
          <line className="chart-baseline" x1={left} x2={width - 4} y1={Math.round(y(0)) + 0.5} y2={Math.round(y(0)) + 0.5} />
          {data.map((d, i) => {
            const x = left + band * i + (band - barW) / 2;
            const h = Math.max(0, y(0) - y(d.value));
            const r = Math.min(4, h, barW / 2);
            const yTop = y(0) - h;
            const path = h > 0 ? `M${x},${y(0)} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + barW - r} Q${x + barW},${yTop} ${x + barW},${yTop + r} V${y(0)} Z` : "";
            return (
              <g key={d.key}>
                {path && <path d={path} fill={color} className={`chart-bar ${hover != null && hover !== i ? "dim" : ""}`} />}
                <rect
                  x={left + band * i}
                  y={top}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${d.fullLabel ?? d.label}: ${format(d.value)}`}
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  style={{ outline: "none" }}
                />
              </g>
            );
          })}
        </svg>
      )}
      {!table && hover != null && data[hover] && (
        <div className="tooltip" style={{ left: left + band * hover + band / 2, top: y(data[hover]!.value) }}>
          <strong>{format(data[hover]!.value)}</strong>
          {data[hover]!.fullLabel ?? data[hover]!.label}
        </div>
      )}
    </div>
  );
}
