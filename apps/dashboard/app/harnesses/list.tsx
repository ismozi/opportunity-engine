"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { minutes, num, until, usd } from "../../lib/format";
import { ModelSettings, type ModelOptionsView, type ModelSelection } from "./models";

export interface HarnessRow {
  id: string;
  label: string;
  adapter: string | null;
  status: string;
  until: string | null;
  reason: string | null;
  version: string | null;
  billing: string;
  detail: string | null;
  enabled: boolean;
  configured: boolean;
  busy: number;
  usage: { runs: number; minutes: number; inputTokens: number; outputTokens: number; usdReal: number; usdNotional: number };
  caps: { runsPerDay: number; minutesPerDay: number; usdPerDay?: number; tokensPerDay?: number } | null;
  windows: Array<{ name: string; utilization?: number; resetsAt?: string }>;
  rateStatus: string | null;
  lastTest: { jobId: number; status: string; at: string } | null;
  /** In the priority order. Unranked harnesses are never selected (except by a pinned connection test). */
  ranked: boolean;
  models: { options: ModelOptionsView; current: ModelSelection; stages: Record<string, ModelSelection> } | null;
}

const TONE: Record<string, string> = { available: "ok", cooling_down: "warn", capped: "warn", not_installed: "bad", not_authenticated: "bad" };

function statusText(r: HarnessRow): string {
  if (r.status === "cooling_down") return `cooling down ${until(r.until)}`;
  if (r.status === "capped") return `capped ${until(r.until)}`;
  if (r.status === "available" && r.busy) return "available · running a job";
  return r.status.replace(/_/g, " ");
}

function Meter({ value, max }: { value: number; max?: number }) {
  if (!max) return null;
  const pct = Math.min(100, (value / max) * 100);
  return (
    <div className={`meter${pct >= 100 ? " bad" : pct >= 80 ? " warn" : ""}`} style={{ width: 90 }}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

export function HarnessList({
  rows,
  reorder,
  setEnabled,
  testConnection,
  clearCooldown,
  saveModels,
}: {
  rows: HarnessRow[];
  reorder: (ids: string[]) => Promise<void>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  testConnection: (id: string) => Promise<void>;
  clearCooldown: (id: string) => Promise<void>;
  saveModels: (id: string, defaults: ModelSelection, stages: Record<string, ModelSelection>) => Promise<{ ok: boolean; error?: string }>;
}) {
  const rankedRows = rows.filter((r) => r.ranked);
  const [order, setOrder] = useState(rankedRows.map((r) => r.id));
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const byId = new Map(rows.map((r) => [r.id, r]));
  // Keep server-side changes while preserving the local order of ranked harnesses.
  const serverRanked = rankedRows.map((r) => r.id);
  const ids = [...order.filter((id) => serverRanked.includes(id)), ...serverRanked.filter((id) => !order.includes(id))];
  const unranked = rows.filter((r) => !r.ranked);

  const commit = (next: string[]) => {
    setOrder(next);
    start(() => reorder(next));
  };
  const move = (id: string, delta: number) => {
    const i = ids.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j]!, next[i]!];
    commit(next);
  };

  return (
    <div className="panel">
      {[...ids, ...unranked.map((r) => r.id)].map((id, index) => {
        const r = byId.get(id)!;
        if (!r.ranked) {
          return (
            <div key={id} className="harness" style={{ opacity: 0.75 }}>
              <div className="handle" title="Not in the priority order">
                –
              </div>
              <div>
                <div className="row">
                  <strong>{r.label}</strong>
                  <span className="mono small faint">{r.id}</span>
                  {r.adapter && <span className="badge">{r.adapter}</span>}
                  <span className="badge">not in priority order: never used</span>
                  {r.version && <span className="small muted">v{r.version}</span>}
                </div>
                {r.detail && <div className="small faint">{r.detail}</div>}
              </div>
              <div className="row" style={{ justifyContent: "flex-end" }}>
                {r.configured && (
                  <button type="button" className="small" disabled={pending} onClick={() => start(() => testConnection(id))}>
                    Test connection
                  </button>
                )}
                <button type="button" className="small" disabled={pending} onClick={() => commit([...ids, id])}>
                  Add to priority
                </button>
              </div>
            </div>
          );
        }
        return (
          <div
            key={id}
            className={`harness${dragging === id ? " dragging" : ""}${over === id && dragging !== id ? " drop-target" : ""}`}
            draggable
            onDragStart={(e) => {
              setDragging(id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(id);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (!dragging || dragging === id) return;
              const next = ids.filter((x) => x !== dragging);
              next.splice(next.indexOf(id), 0, dragging);
              setDragging(null);
              setOver(null);
              commit(next);
            }}
          >
            <div className="handle" title="Drag to change priority">
              ⠿<div className="rank">{index + 1}</div>
            </div>
            <div>
              <div className="row">
                <strong>{r.label}</strong>
                <span className="mono small faint">{r.id}</span>
                {r.adapter && <span className="badge">{r.adapter}</span>}
                <span className={`badge ${TONE[r.status] ?? ""}`} title={r.reason ?? undefined}>
                  <span className={`dot ${TONE[r.status] ?? ""}`} />
                  {statusText(r)}
                </span>
                {r.version && <span className="small muted">v{r.version}</span>}
                {r.configured && <span className="small muted">billing: {r.billing}</span>}
              </div>
              {r.reason && r.status !== "available" && <div className="small muted">{r.reason}</div>}
              {r.detail && <div className="small faint">{r.detail}</div>}
              {r.caps && (
                <div className="usage">
                  <span>
                    runs {r.usage.runs}/{r.caps.runsPerDay}
                    <Meter value={r.usage.runs} max={r.caps.runsPerDay} />
                  </span>
                  <span>
                    time {minutes(r.usage.minutes)}/{r.caps.minutesPerDay} min
                    <Meter value={r.usage.minutes} max={r.caps.minutesPerDay} />
                  </span>
                  <span>
                    tokens {num(r.usage.inputTokens + r.usage.outputTokens)}
                    {r.caps.tokensPerDay ? `/${num(r.caps.tokensPerDay)}` : ""}
                  </span>
                  <span>
                    USD {usd(r.usage.usdReal)}
                    {r.caps.usdPerDay ? `/${usd(r.caps.usdPerDay)}` : ""}
                    {r.usage.usdNotional > 0 && <span className="faint"> (+{usd(r.usage.usdNotional)} notional)</span>}
                  </span>
                </div>
              )}
              {r.windows.length > 0 && (
                <div className="usage" title="Quota windows reported by the provider">
                  <span>provider quota{r.rateStatus ? ` (${r.rateStatus})` : ""}:</span>
                  {r.windows.map((w) => (
                    <span key={w.name}>
                      {w.name.replace(/_/g, " ")} {w.utilization != null ? `${Math.round(w.utilization * 100)}%` : "?"}
                      {w.resetsAt && <span className="faint"> · resets {until(w.resetsAt)}</span>}
                    </span>
                  ))}
                </div>
              )}
              {r.lastTest && (
                <div className="small muted">
                  Last connection test: <Link href={`/jobs/${r.lastTest.jobId}`}>{r.lastTest.status}</Link>
                </div>
              )}
              {r.models && (
                <ModelSettings harnessId={r.id} options={r.models.options} initial={r.models.current} initialStages={r.models.stages} save={saveModels} />
              )}
            </div>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="ghost small" disabled={pending || index === 0} onClick={() => move(id, -1)} aria-label="Move up">
                ↑
              </button>
              <button type="button" className="ghost small" disabled={pending || index === ids.length - 1} onClick={() => move(id, 1)} aria-label="Move down">
                ↓
              </button>
              {r.configured && (
                <>
                  <button type="button" className="small" disabled={pending} onClick={() => start(() => testConnection(id))} title="Runs a tiny prompt that only writes {&quot;ok&quot;: true}">
                    Test connection
                  </button>
                  {r.status === "cooling_down" && (
                    <button type="button" className="small" disabled={pending} onClick={() => start(() => clearCooldown(id))}>
                      Clear cooldown
                    </button>
                  )}
                  <button
                    type="button"
                    className={`small ${r.enabled ? "" : "primary"}`}
                    disabled={pending}
                    onClick={() => start(() => setEnabled(id, !r.enabled))}
                    title={r.enabled ? "A running job on this harness stops and moves to the next one" : undefined}
                  >
                    {r.enabled ? "Disable" : "Enable"}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
