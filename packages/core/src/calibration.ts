/**
 * How Verify judges, per harness and model: a verifier that kills nearly everything is miscalibrated, not rigorous.
 * Only the verifier's own judgments count; evidence-rule kills are facts about the sources and are reported apart.
 */
import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { Tx } from "./db/client";
import { jobs, runs, transitions } from "./db/schema";
import type { Settings } from "./settings";

export type VerifyOutcome = "passed" | "borderline" | "killed" | "below_bar" | "evidence_killed" | "duplicate";

export interface CalibrationRow {
  harness: string;
  model: string;
  /** Judgments in the window (passed + borderline + killed + below the bar). */
  judged: number;
  passed: number;
  borderline: number;
  /** Killed with a quoted hard failure. */
  killed: number;
  /** Killed because its corrected score was below the bar. */
  belowBar: number;
  /** Verifier kills you later revived (a sign it was wrong). */
  revived: number;
  /** Killed by the evidence rule before the verifier's judgment mattered (not counted in `judged`). */
  evidenceKilled: number;
  killRate: number | null;
  /** True when the window holds enough judgments and the kill rate is above the limit. */
  alert: boolean;
}

/** The outcome a finished Verify job recorded (older jobs: derived from their decision and reason). */
export function verifyOutcome(result: Record<string, unknown> | null | undefined): VerifyOutcome | null {
  if (!result) return null;
  const o = result.outcome;
  if (o === "passed" || o === "borderline" || o === "killed" || o === "below_bar" || o === "evidence_killed" || o === "duplicate") return o;
  if (result.decision === "VERIFIED") return "passed";
  if (result.decision === "KILLED") return String(result.reason ?? "").startsWith("Evidence rule") ? "evidence_killed" : "killed";
  return null;
}

export function verifyCalibration(db: Tx, s: Pick<Settings, "verifyCalibration">): CalibrationRow[] {
  const { window, minSample, maxKillRate } = s.verifyCalibration;
  const done = db.select().from(jobs).where(and(eq(jobs.stage, "verify"), eq(jobs.status, "done"))).orderBy(asc(jobs.id)).all();
  if (done.length === 0) return [];
  const lastRun = new Map<number, { harness: string; model: string }>();
  for (const r of db
    .select({ jobId: runs.jobId, harness: runs.harnessId, model: runs.model })
    .from(runs)
    .where(and(inArray(runs.jobId, done.map((j) => j.id)), eq(runs.status, "ok")))
    .orderBy(asc(runs.id))
    .all()) {
    lastRun.set(r.jobId, { harness: r.harness, model: r.model ?? "default" });
  }
  // A kill counts as revived only when you revived it after that job killed it (a later verifier's kill is its own).
  const killedAt = new Map<number, number>();
  const revivesByOpp = new Map<number, number[]>();
  for (const t of db
    .select({ id: transitions.id, opp: transitions.opportunityId, from: transitions.fromState, to: transitions.toState, actorType: transitions.actorType, jobId: transitions.jobId })
    .from(transitions)
    .where(or(eq(transitions.toState, "KILLED"), eq(transitions.fromState, "KILLED")))
    .all()) {
    if (t.to === "KILLED" && t.jobId != null) killedAt.set(t.jobId, t.id);
    if (t.from === "KILLED" && t.actorType === "human") revivesByOpp.set(t.opp, [...(revivesByOpp.get(t.opp) ?? []), t.id]);
  }
  const wasRevived = (jobId: number, opp: number | null) => {
    const kill = killedAt.get(jobId);
    return opp != null && kill != null && (revivesByOpp.get(opp) ?? []).some((id) => id > kill);
  };
  const groups = new Map<string, Array<{ outcome: VerifyOutcome; job: number; opp: number | null }>>();
  for (const j of done) {
    const run = lastRun.get(j.id);
    const outcome = verifyOutcome(j.result);
    if (!run || !outcome) continue;
    const key = `${run.harness}\u0000${run.model}`;
    groups.set(key, [...(groups.get(key) ?? []), { outcome, job: j.id, opp: j.opportunityId }]);
  }
  return [...groups.entries()]
    .map(([key, all]) => {
      const [harness, model] = key.split("\u0000") as [string, string];
      // A duplicate says nothing about how harsh the verifier is, like an evidence-rule kill.
      const judgedAll = all.filter((x) => x.outcome !== "evidence_killed" && x.outcome !== "duplicate");
      const recent = judgedAll.slice(-window);
      // Both kinds of kill count: a verifier that scores everything below the bar is as miscalibrated as one that kills.
      const killed = recent.filter((x) => x.outcome === "killed" || x.outcome === "below_bar");
      const judged = recent.length;
      const killRate = judged ? killed.length / judged : null;
      return {
        harness,
        model,
        judged,
        passed: recent.filter((x) => x.outcome === "passed").length,
        borderline: recent.filter((x) => x.outcome === "borderline").length,
        killed: killed.length - killed.filter((x) => x.outcome === "below_bar").length,
        belowBar: killed.filter((x) => x.outcome === "below_bar").length,
        revived: killed.filter((x) => wasRevived(x.job, x.opp)).length,
        evidenceKilled: all.filter((x) => x.outcome === "evidence_killed").length,
        killRate,
        alert: judged >= minSample && killRate != null && killRate > maxKillRate,
      };
    })
    .sort((a, b) => b.judged - a.judged || a.harness.localeCompare(b.harness));
}
