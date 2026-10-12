"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CircleAlert, CirclePause, Clock, Coins, Copy, Cpu, Globe, LoaderCircle, Power, RotateCcw, Search, Timer, X } from "lucide-react";
import type { EventView, JobView, RunView } from "../../../lib/views";
import { duration, num, time, until, usd } from "../../../lib/format";
import { JOB_STATUS, RUN_STATUS, STATE_META, stageLabel } from "../../../lib/meta";
import { Dialog, RelTime, toast } from "../../components/client";

interface Props {
  jobId: number;
  initialJob: JobView;
  initialRuns: RunView[];
  initialEvents: EventView[];
  opportunity: { id: number; title: string } | null;
  created: Array<{ id: number; title: string; state: string; reason?: string }>;
  disableHarness: (id: string) => Promise<void>;
  retry: () => Promise<void>;
  cancel: () => Promise<void>;
}

type Filter = "message" | "tool" | "system" | "problems" | "details";
const FILTERS: Array<[Filter, string]> = [
  ["message", "Messages"],
  ["tool", "Tools"],
  ["system", "Engine"],
  ["problems", "Errors"],
  ["details", "Details"],
];

function matches(e: EventView, on: Set<Filter>): boolean {
  if (e.level === "error" || e.level === "warn") return on.has("problems") || on.has(kind(e));
  return on.has(kind(e));
}
function kind(e: EventView): Filter {
  if (e.type === "message") return "message";
  if (e.type === "tool") return "tool";
  if (e.type === "system") return "system";
  if (e.type === "error") return "problems";
  return "details"; // usage, meta, result
}

function StatusLine({ status }: { status: string }) {
  const m = JOB_STATUS[status] ?? { label: status, tone: "muted" };
  if (status === "running") {
    return (
      <span className="status info">
        <span className="dot running" aria-hidden />
        Running
      </span>
    );
  }
  return <span className={`status ${m.tone}`}>{m.label}</span>;
}

function runCost(r: RunView): string {
  if (r.usd == null) return "unknown";
  return r.billing === "subscription" ? `≈${usd(r.usd, 3)}` : usd(r.usd, 3);
}

export function JobLive({ jobId, initialJob, initialRuns, initialEvents, opportunity, created, disableHarness, retry, cancel }: Props) {
  const [job, setJob] = useState(initialJob);
  const [runs, setRuns] = useState(initialRuns);
  const [events, setEvents] = useState(initialEvents);
  const [connected, setConnected] = useState(false);
  const [follow, setFollow] = useState(true);
  const [on, setOn] = useState<Set<Filter>>(new Set(["message", "tool", "system", "problems"]));
  const [q, setQ] = useState("");
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [pending, start] = useTransition();
  const logRef = useRef<HTMLDivElement>(null);
  const lastId = useRef(initialEvents.at(-1)?.id ?? 0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const es = new EventSource(`/api/jobs/${jobId}/events?after=${lastId.current}`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.addEventListener("events", (e) => {
      const rows = JSON.parse((e as MessageEvent).data) as EventView[];
      const fresh = rows.filter((r) => r.id > lastId.current);
      if (fresh.length === 0) return;
      lastId.current = fresh.at(-1)!.id;
      setEvents((prev) => [...prev, ...fresh]);
    });
    es.addEventListener("state", (e) => {
      const s = JSON.parse((e as MessageEvent).data) as { job: JobView; runs: RunView[] };
      setJob(s.job);
      setRuns(s.runs);
    });
    return () => es.close();
  }, [jobId]);

  useEffect(() => {
    if (job.status !== "running") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [job.status]);

  const harnessOfRun = useMemo(() => new Map(runs.map((r) => [r.id, r.harnessId])), [runs]);
  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return events.filter((e) => matches(e, on) && (!term || e.text.toLowerCase().includes(term)));
  }, [events, on, q]);

  useEffect(() => {
    if (follow && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [visible, follow]);

  const live = job.status === "running";
  const totals = runs.reduce(
    (t, r) => ({
      tokens: t.tokens + (r.inputTokens ?? 0) + (r.outputTokens ?? 0),
      usdReal: t.usdReal + (r.billing !== "subscription" ? (r.usd ?? 0) : 0),
      usdNotional: t.usdNotional + (r.billing === "subscription" ? (r.usd ?? 0) : 0),
      ms: t.ms + (r.durationMs ?? (r.status === "running" ? now - Date.parse(r.startedAt) : 0)),
    }),
    { tokens: 0, usdReal: 0, usdNotional: 0, ms: 0 },
  );
  const toggle = (f: Filter) =>
    setOn((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  const copyLog = async () => {
    const text = visible.map((e) => `${time(e.ts)}  ${e.runId ? `${harnessOfRun.get(e.runId) ?? ""}#${e.runId}` : "engine"}  ${e.type}  ${e.text}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `Copied ${visible.length} log lines` });
    } catch {
      toast({ tone: "crit", title: "Couldn't copy the log" });
    }
  };

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/jobs">Jobs</Link>
        <span aria-hidden>›</span>
        <span>#{job.id}</span>
      </nav>
      <header className="page-header" style={{ alignItems: "flex-start" }}>
        <div className="titles">
          <h1 className="page-title">
            {stageLabel(job.stage)} <span className="faint" style={{ fontWeight: 500 }}>#{job.id}</span>
          </h1>
          <div className="meta-line" style={{ marginTop: 8 }}>
            <StatusLine status={job.status} />
            {job.currentHarness && (
              <span>
                <Cpu aria-hidden />
                {job.currentHarness}
              </span>
            )}
            <span title="Failures count toward the limit; quota and rate-limit restarts don't">
              Attempt {job.attempts} · {job.failures}/{job.maxFailures} failures
            </span>
            {opportunity && (
              <Link href={`/opportunities/${opportunity.id}`} className="link">
                {opportunity.title}
              </Link>
            )}
            {["running", "queued", "blocked_no_harness", "paused"].includes(job.status) && (
              <span className="faint" title="Live updates from the worker">
                <span className={`dot ${connected ? "good" : "hollow"}`} aria-hidden style={{ width: 7, height: 7 }} />
                {connected ? "Live" : "Connecting…"}
              </span>
            )}
          </div>
        </div>
        <div className="page-actions">
          {live && job.currentHarness && (
            <button type="button" className="btn danger-ghost" disabled={pending} onClick={() => setConfirmDisable(true)} title="Stops this run and continues the job on the next harness">
              <Power aria-hidden />
              Disable {job.currentHarness}
            </button>
          )}
          {job.stage !== "verify" && job.stage !== "idea_chat" && (job.status === "failed" || job.status === "cancelled") && (
            <button type="button" className="btn primary" disabled={pending} onClick={() => start(async () => retry())}>
              {pending ? <LoaderCircle className="spin" aria-hidden /> : <RotateCcw aria-hidden />}
              Retry
            </button>
          )}
          {["queued", "blocked_no_harness", "paused"].includes(job.status) && (
            <button type="button" className="btn" disabled={pending} onClick={() => start(async () => cancel())}>
              <X aria-hidden />
              Cancel job
            </button>
          )}
        </div>
      </header>

      <div className="stack-lg">
        {job.status === "blocked_no_harness" && (
          <div className="callout warn">
            <Clock aria-hidden />
            <div>
              <div className="callout-title">Waiting for a harness</div>
              {job.blockedReason}
              {job.availableAt && <> It retries {until(job.availableAt)}.</>}{" "}
              <Link href="/harnesses" className="link">
                Open Harnesses
              </Link>
            </div>
          </div>
        )}
        {job.status === "paused" && (
          <div className="callout warn">
            <CirclePause aria-hidden />
            <div>
              <div className="callout-title">Paused by the kill switch</div>
              It continues when you resume all jobs.
            </div>
          </div>
        )}
        {job.lastError && (job.status === "failed" || job.status === "cancelled") && (
          <div className="callout crit" role="alert">
            <CircleAlert aria-hidden />
            <div>
              <div className="callout-title">{job.status === "failed" ? "The job failed" : "Cancelled"}</div>
              <span style={{ whiteSpace: "pre-wrap" }}>{job.lastError}</span>
            </div>
          </div>
        )}

        {typeof job.result?.url === "string" && (
          <div className="callout good">
            <Globe aria-hidden />
            <div>
              <div className="callout-title">Published</div>
              Live at{" "}
              <a href={job.result.url} target="_blank" rel="noreferrer" className="link">
                {job.result.url.replace(/^https?:\/\//, "")}
              </a>
              {opportunity && (
                <>
                  {" · "}
                  <Link href={`/opportunities/${opportunity.id}?tab=test`} className="link">
                    test results
                  </Link>
                </>
              )}
            </div>
          </div>
        )}

        {runs.length === 0 && job.stage === "publish" ? null : runs.length === 0 ? (
          <p className="faint small">{job.stage === "verify" ? "Verify is retired. Scout checks the research and you review the idea; this job will not start an agent." : "No agent run yet. It starts as soon as a harness is free."}</p>
        ) : (
        <div className="kpis">
          <div className="kpi">
            <div className="kpi-label">
              <Timer aria-hidden />
              Agent time
            </div>
            <div className="kpi-value">{duration(totals.ms)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">
              <RotateCcw aria-hidden />
              Runs
            </div>
            <div className="kpi-value">{runs.length}</div>
            <div className="kpi-sub">{runs.filter((r) => r.isRepair).length ? `${runs.filter((r) => r.isRepair).length} repair` : "failover and repairs included"}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">
              <Cpu aria-hidden />
              Tokens
            </div>
            <div className="kpi-value">{num(totals.tokens)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">
              <Coins aria-hidden />
              Cost
            </div>
            <div className="kpi-value">{totals.usdReal > 0 || totals.usdNotional === 0 ? usd(totals.usdReal, 3) : `≈${usd(totals.usdNotional, 3)}`}</div>
            <div className="kpi-sub">{totals.usdNotional > 0 && totals.usdReal === 0 ? "notional: subscription quota, not money" : totals.usdNotional > 0 ? `+ ≈${usd(totals.usdNotional, 3)} notional` : "real USD"}</div>
          </div>
        </div>
        )}

        {runs.length > 0 && (
          <section>
            <div className="section-head">
              <h2 className="section-title">Attempts</h2>
              <span className="hint">each run on a harness</span>
            </div>
            <div className="attempts">
              {runs.map((r, i) => {
                const m = RUN_STATUS[r.status] ?? { label: r.status, tone: "muted" };
                return (
                  <article key={r.id} className={`attempt ${r.status === "running" ? "current" : ""}`}>
                    <div className="attempt-head">
                      <span className="pill plain tabular">{i + 1}</span>
                      <strong>{r.harnessId}</strong>
                      <span className="id">{r.model ?? "default model"}</span>
                      <span className="spacer" />
                      {r.status === "running" ? (
                        <span className="status info">
                          <span className="dot running" aria-hidden />
                          Running
                        </span>
                      ) : (
                        <span className={`status ${m.tone}`}>{m.label}</span>
                      )}
                    </div>
                    {(r.errorKind || r.errorCode || r.isRepair) && (
                      <div className="row xs faint">
                        {r.isRepair && <span className="pill plain">repair</span>}
                        {r.errorKind && <span>{r.errorKind.replace(/_/g, " ")}</span>}
                        {r.errorCode && <span>({r.errorCode.replace(/_/g, " ")})</span>}
                      </div>
                    )}
                    <div className="attempt-stats">
                      <span>
                        <b>{r.durationMs != null ? duration(r.durationMs) : r.status === "running" ? duration(now - Date.parse(r.startedAt)) : "—"}</b>
                        time
                      </span>
                      <span>
                        <b>{num((r.inputTokens ?? 0) + (r.outputTokens ?? 0))}</b>
                        tokens
                      </span>
                      <span title={r.billing === "subscription" ? "Notional (subscription)" : undefined}>
                        <b>{runCost(r)}</b>
                        cost
                      </span>
                    </div>
                    <div className="row xs faint" style={{ justifyContent: "space-between" }}>
                      <span className="mono truncate" title={r.promptVersion}>
                        {r.promptVersion}
                      </span>
                      {r.enforced === false ? (
                        <span title={(r.policyGaps ?? []).join("; ")} style={{ color: "var(--warn-text)" }}>
                          policy partly enforced
                        </span>
                      ) : (
                        <span>policy enforced</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {created.length > 0 && (
          <section className="card">
            <div className="card-head">
              <h3>Result</h3>
              <span className="hint">{created.length} candidates · where they are now</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {created.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 500 }}>
                        <Link href={`/opportunities/${c.id}`} className="row-link">
                          {c.title}
                        </Link>
                      </td>
                      <td className="nowrap">
                        <span className="pill">
                          <span className="state-dot" style={{ background: STATE_META[c.state]?.color }} aria-hidden />
                          {STATE_META[c.state]?.label ?? c.state}
                        </span>
                      </td>
                      <td className="small faint">{c.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="log-panel" aria-label="Live log">
          <div className="log-toolbar">
            <span className="title">
              {live && <span className="dot running" aria-hidden />}
              Log
            </span>
            {FILTERS.map(([f, label]) => (
              <button key={f} type="button" className={`chip ${on.has(f) ? "on" : ""}`} aria-pressed={on.has(f)} onClick={() => toggle(f)}>
                {label}
              </button>
            ))}
            <span className="spacer" />
            <label className="row-tight" style={{ gap: 6 }}>
              <Search size={13} aria-hidden />
              <input type="search" placeholder="Filter lines…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter log lines" />
            </label>
            <label>
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
              Follow
            </label>
            <button type="button" className="chip" onClick={copyLog} title="Copy the visible lines">
              <Copy size={12} aria-hidden />
              Copy
            </button>
          </div>
          <div className="log-body" ref={logRef} role="log" aria-live={live ? "polite" : "off"}>
            {events.length === 0 && <div className="log-empty">Waiting for the worker to pick this job up… Is the worker running (pnpm dev)?</div>}
            {events.length > 0 && visible.length === 0 && <div className="log-empty">No lines match these filters.</div>}
            {visible.map((e) => (
              <div key={e.id} className={`log-line ev-${e.type} lvl-${e.level}`}>
                <span className="t">{time(e.ts)}</span>
                <span className="h">{e.runId ? `${harnessOfRun.get(e.runId) ?? "run"} #${e.runId}` : "engine"}</span>
                <span className="k">{e.type}</span>
                <span className="x">{e.text}</span>
              </div>
            ))}
          </div>
        </section>
        <p className="faint xs">
          Created <RelTime iso={job.createdAt} />
          {job.finishedAt && (
            <>
              {" "}
              · finished <RelTime iso={job.finishedAt} />
            </>
          )}
        </p>
      </div>

      <Dialog
        open={confirmDisable}
        onClose={() => !pending && setConfirmDisable(false)}
        title={`Disable ${job.currentHarness}?`}
        description="The running agent is stopped and this job continues on the next harness in the priority list. You can enable it again on the Harnesses page."
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirmDisable(false)} disabled={pending}>
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              disabled={pending}
              autoFocus
              onClick={() =>
                start(async () => {
                  await disableHarness(job.currentHarness!);
                  setConfirmDisable(false);
                  toast({ title: `${job.currentHarness} disabled`, description: "The job moves to the next harness." });
                })
              }
            >
              {pending && <LoaderCircle className="spin" aria-hidden />}
              Disable and move on
            </button>
          </>
        }
      />
    </div>
  );
}
