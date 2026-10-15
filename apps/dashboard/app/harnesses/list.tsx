"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowDown, ArrowUp, CalendarClock, ChevronRight, Gauge, GripVertical, Plus, Snowflake, Zap } from "lucide-react";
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
  caps: { usdPerDay?: number; tokensPerDay?: number } | null;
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
      try {
        await reorder(next);
        toast({ title: "Priority saved", description: next.map((id) => byId.get(id)?.label ?? id).join(" → ") });
      } catch (error) { unstable_rethrow(error); setOrder(ids); toast({ tone: "crit", title: "Could not save priority", description: (error as Error).message }); }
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
      try {
        await fn();
        if (message) toast({ title: message });
      } catch (error) { unstable_rethrow(error); toast({ tone: "crit", title: "Could not update harness", description: (error as Error).message }); }
    });

  return (
    <div className="harness-connections">
      <p className="hint">Priority runs from top to bottom. Use the arrows to change which harness is tried first.</p>
      {[...ids.map((id) => byId.get(id)!), ...unranked].map((r) => {
        const id = r.id;
        const index = ids.indexOf(id);
        return <article key={id} className={`card harness-connection ${dragging === id ? "dragging" : ""} ${over === id && dragging !== id ? "drop-target" : ""}`}
          onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(id); } }}
          onDrop={(e) => {
            e.preventDefault();
            if (!dragging || dragging === id || !r.ranked || pending) return;
            const next = ids.filter((x) => x !== dragging);
            next.splice(next.indexOf(id), 0, dragging);
            setDragging(null); setOver(null); commit(next);
          }}>
          <div className="harness-priority">
            <span className="priority-label" draggable={r.ranked && !pending}
              onDragStart={(e) => { setDragging(id); e.dataTransfer.effectAllowed = "move"; }}
              onDragEnd={() => { setDragging(null); setOver(null); }}>
              {r.ranked && <GripVertical size={16} aria-hidden />}
              {r.ranked ? `Priority ${index + 1}` : "Outside the priority order"}
            </span>
            <span className="spacer" />
            {r.ranked ? <div className="row-tight">
              <button type="button" className="btn ghost icon" disabled={pending || index === 0} onClick={() => move(id, -1)} aria-label={`Move ${r.label} up`}><ArrowUp aria-hidden /></button>
              <button type="button" className="btn ghost icon" disabled={pending || index === ids.length - 1} onClick={() => move(id, 1)} aria-label={`Move ${r.label} down`}><ArrowDown aria-hidden /></button>
            </div> : r.configured && <button type="button" className="btn sm" disabled={pending} onClick={() => commit([...ids, id])}><Plus aria-hidden />Add to priority</button>}
          </div>
          <div className="harness-identity">
            <div className="stack-sm"><h2>{r.label}</h2><StatusLabel r={r} /></div>
            {r.configured && <button type="button" role="switch" aria-checked={r.enabled} aria-label={`Enable ${r.label}`} className={`harness-switch ${r.enabled ? "on" : ""}`} disabled={pending}
              onClick={() => act(() => setEnabled(id, !r.enabled), `${r.label} ${r.enabled ? "disabled" : "enabled"}`)}><span aria-hidden /><small>{r.enabled ? "On" : "Off"}</small></button>}
          </div>
          {!r.ranked && <p className="small muted">Add to the priority order to use it for automatic routing.</p>}
          {r.reason && r.status !== "available" && <p className="harness-reason small">{r.reason}</p>}
          {r.configured && <div className="harness-today" aria-label="Today’s usage">
            <span><strong>{r.usage.runs}</strong> runs today</span>
            <span><strong>{minutes(r.usage.minutes)}</strong> agent time</span>
            {r.busy > 0 && <Link className="link" href="/jobs?filter=running">{r.busy} running</Link>}
          </div>}
          {r.windows.length > 0 && <div className="harness-quota">
            <div className="subpanel-title"><CalendarClock aria-hidden />Provider quota{r.rateStatus && r.rateStatus !== "allowed" ? ` · ${r.rateStatus.replace(/_/g, " ")}` : ""}</div>
            {r.windows.map((w) => <UsageRow key={w.name} label={WINDOW_LABEL[w.name] ?? w.name.replace(/_/g, " ")} value={(w.utilization ?? 0) * 100} max={100}
              text={`${w.utilization != null ? Math.round(w.utilization * 100) : "?"}%${w.resetsAt ? ` · resets ${until(w.resetsAt)}` : ""}`} />)}
          </div>}
          <details className="harness-details">
            <summary><ChevronRight aria-hidden /><span>Models & connection</span><span className="harness-model-preview">{r.models?.current.model ?? r.adapter ?? "Details"}</span></summary>
            <div className="harness-details-body stack">
              <div className="harness-meta"><span className="mono">{id}</span>{r.version && <span>v{r.version}</span>}{r.configured && <span>{r.billing} billing</span>}{r.detail && <span>{r.detail}</span>}</div>
              {r.lastTest && <p className="small muted">Last connection test: <Link href={`/jobs/${r.lastTest.jobId}`} className="link">{r.lastTest.status}</Link></p>}
              {r.configured && <div className="harness-actions">
                <button type="button" className="btn" disabled={pending} onClick={() => act(() => testConnection(id), "Connection test queued")} title="Runs a tiny prompt using agent quota"><Zap aria-hidden />Test connection</button>
                {r.status === "cooling_down" && <button type="button" className="btn" disabled={pending} onClick={() => act(() => clearCooldown(id), `${r.label} cooldown cleared`)}><Snowflake aria-hidden />End cooldown</button>}
              </div>}
              {r.caps && <div className="subpanel">
                <div className="subpanel-title"><Gauge aria-hidden />Today’s tokens & spend</div>
                <UsageRow label="Tokens" value={r.usage.inputTokens + r.usage.outputTokens} max={r.caps.tokensPerDay} text={`${num(r.usage.inputTokens + r.usage.outputTokens)}${r.caps.tokensPerDay ? ` / ${num(r.caps.tokensPerDay)}` : ""}`} />
                <UsageRow label="Real spend" value={r.usage.usdReal} max={r.caps.usdPerDay} text={`${usd(r.usage.usdReal)}${r.caps.usdPerDay ? ` / ${usd(r.caps.usdPerDay)}` : ""}`} />
                {r.usage.usdNotional > 0 && <span className="faint xs">≈{usd(r.usage.usdNotional)} notional · included in your subscription</span>}
              </div>}
              {r.models && <ModelSettings harnessId={id} options={r.models.options} initial={r.models.current} initialStages={r.models.stages} save={saveModels} />}
            </div>
          </details>
        </article>;
      })}
    </div>
  );
}
