import { getOpportunity, harnessConcurrency, harnessStatus, stageHarnessOrder, type HarnessStatus, type Job, type Settings, type Tx } from "@oe/core";
import type { AgentRunner } from "@oe/runner";
import { STRICT_POLICY_STAGES, defaultPolicy } from "./prompt";

export type Selection =
  | { kind: "run"; harnessId: string; note?: string }
  /** A usable harness exists but is busy right now: leave the job queued. */
  | { kind: "wait"; reason: string }
  /** Nothing can run this job until `until` (null = needs your action: install, log in, enable, …). */
  | { kind: "blocked"; reason: string; until: string | null; statuses: HarnessStatus[] };

function describe(s: HarnessStatus): string {
  const when = s.until ? ` until ${new Date(s.until).toLocaleString("en-CA", { hour12: false })}` : "";
  return `${s.id}: ${s.status.replace(/_/g, " ")}${when}${s.reason && s.status !== "available" ? ` (${s.reason})` : ""}`;
}

export interface SelectOptions {
  runners: ReadonlyMap<string, AgentRunner>;
  now?: Date;
}

/**
 * SPEC 4.5: global priority order + per-stage overrides (a chosen harness, alone or with fallback, or a priority list); skip disabled / not installed / not authenticated /
 * cooling down / capped / busy harnesses. Verify prefers a harness other than the one that ran Scout on the same
 * opportunity; it waits while that harness is merely busy and falls back to the same one (flagged) only when no
 * other harness is usable. Build/Deploy never run on an adapter that cannot enforce their policy.
 */
export function selectHarness(db: Tx, s: Settings, job: Job, opts: SelectOptions): Selection {
  const now = opts.now ?? new Date();
  const limit = (id: string) => harnessConcurrency(s, id);

  // Chat keeps the explicitly selected model/agent. Unlike a connection test, it honors every cap and cooldown.
  if (job.stage === "idea_chat") {
    const id = String(job.payload?.chatHarness ?? "");
    const st = harnessStatus(db, s, id, now);
    if (st.status !== "available" || !opts.runners.has(id)) return { kind: "blocked", reason: describe(st), until: st.until ?? null, statuses: [st] };
    return st.busy < limit(id) ? { kind: "run", harnessId: id } : { kind: "wait", reason: `${id} is busy` };
  }
  if (job.pinnedHarness) {
    const id = job.pinnedHarness;
    const st = harnessStatus(db, s, id, now);
    if (!opts.runners.has(id)) return { kind: "blocked", reason: `${id}: no adapter`, until: null, statuses: [st] };
    if (st.busy >= limit(id)) return { kind: "wait", reason: `${id} is busy` };
    // A pinned job (test connection) runs even while cooling down or unauthenticated: that is how you re-check it.
    return { kind: "run", harnessId: id };
  }

  const chosen = s.stageOverrides[job.stage]?.harness;
  const order = stageHarnessOrder(s, job.stage);
  const statuses = order.map((id) => harnessStatus(db, s, id, now));
  let usable = statuses.filter((h) => h.status === "available" && opts.runners.has(h.id));
  const refused: string[] = [];
  if (STRICT_POLICY_STAGES.has(job.stage)) {
    const policy = defaultPolicy(job.stage);
    usable = usable.filter((h) => {
      const report = opts.runners.get(h.id)!.checkPolicy(policy);
      if (!report.enforced) refused.push(`${h.id} cannot enforce the ${job.stage} policy (${report.gaps.join("; ")})`);
      return report.enforced;
    });
  }

  // After a crash/timeout on a harness, prefer others for this job.
  const failedOn = Array.isArray(job.payload?.failedOn) ? (job.payload!.failedOn as string[]) : [];
  const fresh = usable.filter((h) => !failedOn.includes(h.id));
  if (fresh.length) usable = fresh;

  const free = (list: HarnessStatus[]) => list.find((h) => h.busy < limit(h.id));

  // A harness you chose for the stage wins over the cross-check: run it (or wait while it is busy).
  if (chosen) {
    const own = usable.find((h) => h.id === chosen);
    if (own) return own.busy < limit(own.id) ? { kind: "run", harnessId: own.id } : { kind: "wait", reason: `${own.id} is busy (chosen for ${job.stage})` };
  }

  const differentFrom = s.stageOverrides[job.stage]?.preferDifferentFromStage;
  if (!chosen && differentFrom === "scout" && job.opportunityId) {
    const avoid = getOpportunity(db, job.opportunityId)?.scoutHarness;
    if (avoid) {
      const others = usable.filter((h) => h.id !== avoid);
      if (others.length) {
        const pick = free(others);
        return pick
          ? { kind: "run", harnessId: pick.id, note: `Cross-model check: Scout ran on ${avoid}, Verify runs on ${pick.id}.` }
          : { kind: "wait", reason: `waiting for a harness other than ${avoid} (cross-model check)` };
      }
      const same = usable.find((h) => h.id === avoid);
      if (same) {
        if (same.busy >= limit(same.id)) return { kind: "wait", reason: `${avoid} is busy` };
        const why = statuses.filter((h) => h.id !== avoid).map(describe).join("; ") || "no other harness configured";
        return { kind: "run", harnessId: avoid, note: `No other harness available (${why}); verifying on ${avoid}, the same harness as Scout. Flagged: no cross-model check.` };
      }
    }
  }

  const pick = free(usable);
  if (pick) return { kind: "run", harnessId: pick.id };
  if (usable.length) return { kind: "wait", reason: "all usable harnesses are busy" };

  const times = statuses.filter((h) => h.until && Date.parse(h.until) > now.getTime()).map((h) => h.until!).sort();
  const reason = ["No harness available", ...statuses.map(describe), ...refused].join(" · ");
  return { kind: "blocked", reason, until: times[0] ?? null, statuses };
}
