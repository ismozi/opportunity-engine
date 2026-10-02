"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { ArrowDown, ArrowUp, CalendarClock, Gauge, GripVertical, LoaderCircle, Plus, Power, Snowflake, Zap } from "lucide-react";
import { minutes, num, until, usd } from "../../lib/format";
import { HARNESS_STATUS } from "../../lib/meta";
import { toast } from "../components/client";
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

function StatusLabel({ r }: { r: HarnessRow }) {
  const m = HARNESS_STATUS[r.status] ?? { label: r.status.replace(/_/g, " "), tone: "muted" };
  if (r.status === "available" && r.busy) {
    return (
      <span className="status info">
        <span className="dot running" aria-hidden />
        Running a job
      </span>
    );
  }
  const tone = m.tone === "muted" ? "muted" : m.tone;
  return (
    <span className={`status ${tone}`}>
      <span className={`dot ${tone === "good" ? "good" : tone === "warn" ? "warn" : tone === "crit" ? "crit" : "muted"}`} aria-hidden />
      {m.label}
      {r.until && <span className="faint" style={{ fontWeight: 400 }}>· {until(r.until)}</span>}
    </span>
  );
}

function UsageRow({ label, value, max, text }: { label: string; value: number; max?: number; text: string }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="meter-row">
      <span className="muted">{label}</span>
      <span className="tabular">{text}</span>
      {max ? (
        <div className={`meter ${pct >= 100 ? "crit" : pct >= 80 ? "warn" : ""}`} aria-hidden>
          <i style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </div>
  );
}

const WINDOW_LABEL: Record<string, string> = { five_hour: "5-hour window", seven_day: "7-day window", seven_day_opus: "7-day window (Opus)" };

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
    start(async () => {
      await reorder(next);
      toast({ title: "Priority saved", description: `${next.map((id) => byId.get(id)?.label ?? id).join(" → ")}` });
    });
  };
  const move = (id: string, delta: number) => {
    const i = ids.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j]!, next[i]!];
    commit(next);
  };
  const act = (fn: () => Promise<void>, message?: string) =>
    start(async () => {
      await fn();
      if (message) toast({ title: message });
    });

  return (
    <div className="card">
      {ids.map((id, index) => {
        const r = byId.get(id)!;
        return (
          <article
            key={id}
            className={`harness-card ${dragging === id ? "dragging" : ""} ${over === id && dragging !== id ? "drop-target" : ""}`}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              setOver(id);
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
            <div
              className="rank draggable"
              draggable
              onDragStart={(e) => {
                setDragging(id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              title="Drag to change the priority"
            >
              <b>{index + 1}</b>
              <GripVertical size={16} aria-hidden />
              <div className="move">
                <button type="button" className="btn ghost icon xs" disabled={pending || index === 0} onClick={() => move(id, -1)} aria-label={`Move ${r.label} up`}>
                  <ArrowUp aria-hidden />
                </button>
                <button type="button" className="btn ghost icon xs" disabled={pending || index === ids.length - 1} onClick={() => move(id, 1)} aria-label={`Move ${r.label} down`}>
                  <ArrowDown aria-hidden />
                </button>
              </div>
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="harness-top">
                <span className="harness-name">{r.label}</span>
                <StatusLabel r={r} />
                <span className="spacer" />
                {r.configured && (
                  <div className="row">
                    {r.status === "cooling_down" && (
                      <button type="button" className="btn sm" disabled={pending} onClick={() => act(() => clearCooldown(id), `${r.label} is available again`)}>
                        <Snowflake aria-hidden />
                        End cooldown
                      </button>
                    )}
                    <button type="button" className="btn sm" disabled={pending} onClick={() => act(() => testConnection(id))} title='Runs a tiny prompt that only writes {"ok": true}'>
                      <Zap aria-hidden />
                      Test connection
                    </button>
                    <button
                      type="button"
                      className={`btn sm ${r.enabled ? "" : "primary"}`}
                      disabled={pending}
                      onClick={() => act(() => setEnabled(id, !r.enabled), r.enabled ? `${r.label} disabled` : `${r.label} enabled`)}
                      title={r.enabled ? "A running job on it stops and moves to the next harness" : undefined}
                    >
                      {pending ? <LoaderCircle className="spin" aria-hidden /> : <Power aria-hidden />}
                      {r.enabled ? "Disable" : "Enable"}
                    </button>
                  </div>
                )}
              </div>
              <div className="harness-meta">
                <span className="mono">{r.id}</span>
                {r.version && <span>v{r.version}</span>}
                {r.configured && <span>billing: {r.billing}</span>}
                {r.detail && <span>{r.detail}</span>}
                {r.lastTest && (
                  <span>
                    last connection test:{" "}
                    <Link href={`/jobs/${r.lastTest.jobId}`} className="link">
                      {r.lastTest.status}
                    </Link>
                  </span>
                )}
              </div>
              {r.reason && r.status !== "available" && (
                <p className="small" style={{ marginTop: 8, color: r.status === "not_installed" || r.status === "not_authenticated" ? "var(--crit-text)" : "var(--warn-text)" }}>
                  {r.reason}
                </p>
              )}
              <div className="harness-grid">
                {r.caps && (
                  <div className="subpanel">
                    <div className="subpanel-title">
                      <Gauge aria-hidden />
                      Today, against its caps
                    </div>
                    <UsageRow label="Runs" value={r.usage.runs} max={r.caps.runsPerDay} text={`${r.usage.runs} / ${r.caps.runsPerDay}`} />
                    <UsageRow label="Agent time" value={r.usage.minutes} max={r.caps.minutesPerDay} text={`${minutes(r.usage.minutes)} / ${r.caps.minutesPerDay} min`} />
                    <div className="row xs faint" style={{ justifyContent: "space-between" }}>
                      <span>
                        {num(r.usage.inputTokens + r.usage.outputTokens)} tokens{r.caps.tokensPerDay ? ` / ${num(r.caps.tokensPerDay)}` : ""}
                      </span>
                      <span>
                        {usd(r.usage.usdReal)} real{r.caps.usdPerDay ? ` / ${usd(r.caps.usdPerDay)}` : ""}
                        {r.usage.usdNotional > 0 && ` · ≈${usd(r.usage.usdNotional)} notional`}
                      </span>
                    </div>
                  </div>
                )}
                {r.windows.length > 0 && (
                  <div className="subpanel">
                    <div className="subpanel-title">
                      <CalendarClock aria-hidden />
                      Provider quota{r.rateStatus && r.rateStatus !== "allowed" ? ` · ${r.rateStatus.replace(/_/g, " ")}` : ""}
                    </div>
                    {r.windows.map((w) => (
                      <UsageRow
                        key={w.name}
                        label={WINDOW_LABEL[w.name] ?? w.name.replace(/_/g, " ")}
                        value={(w.utilization ?? 0) * 100}
                        max={100}
                        text={`${w.utilization != null ? Math.round(w.utilization * 100) : "?"}%${w.resetsAt ? ` · resets ${until(w.resetsAt)}` : ""}`}
                      />
                    ))}
                  </div>
                )}
                {r.models && <ModelSettings harnessId={r.id} options={r.models.options} initial={r.models.current} initialStages={r.models.stages} save={saveModels} />}
              </div>
            </div>
          </article>
        );
      })}
      {unranked.map((r) => (
        <article key={r.id} className="harness-card unranked">
          <div className="rank">
            <b>–</b>
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="harness-top">
              <span className="harness-name">{r.label}</span>
              <span className="status muted">{r.adapter ? "Not in the priority list: never used" : (HARNESS_STATUS[r.status]?.label ?? r.status)}</span>
              <span className="spacer" />
              {r.configured && (
                <button type="button" className="btn sm" disabled={pending} onClick={() => act(() => testConnection(r.id))}>
                  <Zap aria-hidden />
                  Test connection
                </button>
              )}
              {r.configured && (
                <button type="button" className="btn sm" disabled={pending} onClick={() => commit([...ids, r.id])}>
                  <Plus aria-hidden />
                  Add to priority
                </button>
              )}
            </div>
            <div className="harness-meta">
              <span className="mono">{r.id}</span>
              {r.detail && <span>{r.detail}</span>}
              {!r.configured && r.reason && <span>{r.reason}</span>}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
