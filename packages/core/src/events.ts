import { and, asc, eq, gt } from "drizzle-orm";
import type { RunEvent } from "@oe/runner";
import { nowIso, type Tx } from "./db/client";
import { events, runs, type EventRow, type Run } from "./db/schema";
import { redact, redactValue } from "./redaction";

export type LogLevel = "info" | "warn" | "error";

export interface AppendEventInput {
  jobId: number;
  runId?: number | null;
  type: RunEvent["type"] | "system";
  text: string;
  level?: LogLevel;
  data?: Record<string, unknown>;
}

/** Every event is redacted before it is stored (guardrail 10). */
export function appendEvent(db: Tx, e: AppendEventInput): EventRow {
  return db
    .insert(events)
    .values({
      jobId: e.jobId,
      runId: e.runId ?? null,
      ts: nowIso(),
      type: e.type,
      level: e.level ?? "info",
      text: redact(e.text),
      data: e.data ? redactValue(e.data) : null,
    })
    .returning()
    .get();
}

export function systemEvent(db: Tx, jobId: number, text: string, level: LogLevel = "info", runId?: number | null): EventRow {
  return appendEvent(db, { jobId, runId, type: "system", text, level });
}

function fmtUsage(ev: Extract<RunEvent, { type: "usage" }>): string {
  const parts: string[] = [];
  if (ev.inputTokens !== undefined || ev.outputTokens !== undefined) {
    parts.push(`${(ev.inputTokens ?? 0).toLocaleString("en-US")} in / ${(ev.outputTokens ?? 0).toLocaleString("en-US")} out tokens`);
  }
  if (ev.usd !== undefined) parts.push(`$${ev.usd.toFixed(4)}`);
  if (ev.turns !== undefined) parts.push(`${ev.turns} turns`);
  return parts.join(" · ") || "usage";
}

/** Display text + level for a normalized RunEvent. */
export function describeRunEvent(ev: RunEvent): { text: string; level: LogLevel } {
  switch (ev.type) {
    case "message":
      return { text: ev.text, level: "info" };
    case "tool":
      return { text: `${ev.name}${ev.summary ? `: ${ev.summary}` : ""}`, level: ev.summary.startsWith("✗") ? "warn" : "info" };
    case "usage":
      return { text: fmtUsage(ev), level: "info" };
    case "error":
      return {
        text: `${ev.kind}${ev.code ? ` (${ev.code})` : ""}: ${ev.raw.split("\n")[0]?.slice(0, 300) ?? ""}${ev.retryAt ? ` — retry at ${ev.retryAt}` : ""}`,
        level: "error",
      };
    case "meta": {
      const bits: string[] = [];
      if (ev.model) bits.push(`model ${ev.model}`);
      if (ev.rateLimit) {
        const w = ev.rateLimit.windows ?? {};
        const util = Object.entries(w)
          .filter(([, v]) => v.utilization !== undefined)
          .map(([k, v]) => `${k} ${Math.round((v.utilization ?? 0) * 100)}%`)
          .join(", ");
        bits.push(`rate limit ${ev.rateLimit.status ?? "?"}${util ? ` (${util})` : ""}`);
      }
      return { text: bits.join(" · ") || "session started", level: ev.rateLimit?.status === "rejected" ? "error" : "info" };
    }
    case "result":
      return { text: ev.ok ? "finished" : "finished with an error", level: ev.ok ? "info" : "warn" };
  }
}

export function listEvents(db: Tx, jobId: number, afterId = 0, limit = 500): EventRow[] {
  return db
    .select()
    .from(events)
    .where(and(eq(events.jobId, jobId), gt(events.id, afterId)))
    .orderBy(asc(events.id))
    .limit(limit)
    .all();
}

export function runsForJob(db: Tx, jobId: number): Run[] {
  return db.select().from(runs).where(eq(runs.jobId, jobId)).orderBy(asc(runs.id)).all();
}
