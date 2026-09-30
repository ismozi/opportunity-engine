"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { EventView, JobView, RunView } from "../../../lib/views";
import { duration, num, time, until, usd } from "../../../lib/format";

interface Props {
  jobId: number;
  initialJob: JobView;
  initialRuns: RunView[];
  initialEvents: EventView[];
  disableHarness: (id: string) => Promise<void>;
  retry: () => Promise<void>;
  cancel: () => Promise<void>;
}

const STATUS_TONE: Record<string, string> = {
  running: "ok",
  done: "ok",
  queued: "accent",
  blocked_no_harness: "warn",
  paused: "warn",
  failed: "bad",
  cancelled: "",
};

function runCost(r: RunView): string {
  if (r.usd != null) return r.billing === "subscription" ? `≈${usd(r.usd, 3)} notional` : usd(r.usd, 3);
  return "USD unknown";
}

export function JobLive({ jobId, initialJob, initialRuns, initialEvents, disableHarness, retry, cancel }: Props) {
  const [job, setJob] = useState(initialJob);
  const [runs, setRuns] = useState(initialRuns);
  const [events, setEvents] = useState(initialEvents);
  const [connected, setConnected] = useState(false);
  const [follow, setFollow] = useState(true);
  const [pending, start] = useTransition();
  const logRef = useRef<HTMLDivElement>(null);
  const lastId = useRef(initialEvents.at(-1)?.id ?? 0);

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
    if (follow && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [events, follow]);

  const harnessOfRun = useMemo(() => new Map(runs.map((r) => [r.id, r.harnessId])), [runs]);
  const live = job.status === "running";
  const totals = runs.reduce(
    (t, r) => ({
      tokens: t.tokens + (r.inputTokens ?? 0) + (r.outputTokens ?? 0),
      usdReal: t.usdReal + (r.billing !== "subscription" ? (r.usd ?? 0) : 0),
      usdNotional: t.usdNotional + (r.billing === "subscription" ? (r.usd ?? 0) : 0),
      ms: t.ms + (r.durationMs ?? (r.status === "running" ? Date.now() - Date.parse(r.startedAt) : 0)),
    }),
    { tokens: 0, usdReal: 0, usdNotional: 0, ms: 0 },
  );

  const created = Array.isArray(job.result?.created) ? (job.result!.created as Array<{ id: number; title: string; state: string; reason: string }>) : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            Job #{job.id} · {job.stage.replace(/_/g, " ")}
          </h1>
          <div className="row">
            <span className={`badge ${STATUS_TONE[job.status] ?? ""}`}>
              {live && <span className="dot live" />}
              {job.status.replace(/_/g, " ")}
            </span>
            {job.currentHarness && (
              <span className="muted">
                on <strong>{job.currentHarness}</strong>
              </span>
            )}
            <span className="muted small">
              attempt {job.attempts} · failures {job.failures}/{job.maxFailures}
            </span>
            {job.opportunityId && <Link href={`/opportunities/${job.opportunityId}`}>Opportunity #{job.opportunityId} →</Link>}
            <span className={`small ${connected ? "muted" : "faint"}`}>{connected ? "● live" : "○ reconnecting…"}</span>
          </div>
          {job.status === "blocked_no_harness" && (
            <p className="small" style={{ color: "var(--warn)" }}>
              {job.blockedReason}
              {job.availableAt && <> · retrying {until(job.availableAt)}</>}
            </p>
          )}
          {job.lastError && job.status !== "done" && <p className="small muted">Last error: {job.lastError}</p>}
        </div>
        <div className="row">
          {live && job.currentHarness && (
            <button
              type="button"
              className="danger"
              disabled={pending}
              title="Disables this harness in the dashboard. The run stops and the job continues on the next harness."
              onClick={() => {
                if (window.confirm(`Disable ${job.currentHarness}? The running agent is stopped and the job moves to the next harness.`)) {
                  start(() => disableHarness(job.currentHarness!));
                }
              }}
            >
              Disable {job.currentHarness}
            </button>
          )}
          {(job.status === "failed" || job.status === "cancelled") && (
            <button type="button" className="primary" disabled={pending} onClick={() => start(() => retry())}>
              Retry
            </button>
          )}
          {["queued", "blocked_no_harness", "paused"].includes(job.status) && (
            <button type="button" disabled={pending} onClick={() => start(() => cancel())}>
              Cancel
            </button>
          )}
        </div>
      </div>

      <div className="stats" style={{ marginBottom: 16 }}>
        <div className="stat">
          <div className="label">Runs</div>
          <div className="value">{runs.length}</div>
        </div>
        <div className="stat">
          <div className="label">Tokens</div>
          <div className="value">{num(totals.tokens)}</div>
        </div>
        <div className="stat">
          <div className="label">Real USD</div>
          <div className="value">{usd(totals.usdReal, 3)}</div>
        </div>
        <div className="stat">
          <div className="label">Notional USD</div>
          <div className="value">{totals.usdNotional ? usd(totals.usdNotional, 3) : "—"}</div>
        </div>
        <div className="stat">
          <div className="label">Agent time</div>
          <div className="value">{duration(totals.ms)}</div>
        </div>
      </div>

      {runs.length > 0 && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-head">
            <h2>Runs</h2>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Harness</th>
                  <th>Model</th>
                  <th>Status</th>
                  <th>Prompt</th>
                  <th className="num">Tokens in/out</th>
                  <th className="num">Cost</th>
                  <th className="num">Turns</th>
                  <th className="num">Time</th>
                  <th>Policy</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {r.id}
                      {r.isRepair && <span className="badge warn">repair</span>}
                    </td>
                    <td className="nowrap">
                      {r.harnessId} <span className="faint small">{r.harnessVersion}</span>
                    </td>
                    <td className="mono">{r.model ?? "default"}</td>
                    <td>
                      <span className={`badge ${r.status === "ok" ? "ok" : r.status === "running" ? "accent" : r.status === "aborted" ? "warn" : "bad"}`}>
                        {r.status}
                        {r.errorKind ? `: ${r.errorKind}` : ""}
                        {r.errorCode ? ` (${r.errorCode})` : ""}
                      </span>
                    </td>
                    <td className="mono small">{r.promptVersion}</td>
                    <td className="num">
                      {num(r.inputTokens)} / {num(r.outputTokens)}
                    </td>
                    <td className="num">{runCost(r)}</td>
                    <td className="num">{r.turns ?? "—"}</td>
                    <td className="num">{r.durationMs != null ? duration(r.durationMs) : r.status === "running" ? "running" : "—"}</td>
                    <td className="small">
                      {r.enforced === false ? (
                        <span className="badge warn" title={(r.policyGaps ?? []).join("; ")}>
                          partly enforced
                        </span>
                      ) : (
                        <span className="badge ok">enforced</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {created.length > 0 && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-head">
            <h2>Result: {created.length} candidates</h2>
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {created.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/opportunities/${c.id}`}>{c.title}</Link>
                    </td>
                    <td>
                      <span className={`badge ${c.state === "KILLED" ? "bad" : "accent"}`}>{c.state}</span>
                    </td>
                    <td className="muted small">{c.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <h2>Live log</h2>
          <span className="spacer" />
          <label className="small muted row" style={{ gap: 4 }}>
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> follow
          </label>
        </div>
        <div className="log" ref={logRef}>
          {events.length === 0 && <div className="log-empty">Waiting for the worker to pick this job up… (is `pnpm worker` running?)</div>}
          {events.map((e) => (
            <div key={e.id} className={`log-line ev-${e.type} lvl-${e.level}`}>
              <span className="t">{time(e.ts)}</span>
              <span className="h">{e.runId ? `${harnessOfRun.get(e.runId) ?? ""} #${e.runId}` : "engine"}</span>
              <span className="k">{e.type}</span>
              <span className="x">{e.text}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
