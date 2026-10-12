import { and, count, desc, eq } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { opportunities, transitions, type Opportunity } from "./db/schema";
import { getSettings } from "./settings";

/** SPEC section 6. AWAITING_APPROVAL is set by Evaluate (Stage 6) before the build gate. */
export const PIPELINE_STATES = [
  "DISCOVERED",
  "VERIFIED",
  "CONCEPTED",
  "ASSETS_READY",
  "TESTING",
  "EVALUATED",
  "AWAITING_APPROVAL",
  "BUILDING",
  "STAGED",
  "LIVE",
  "MONITORING",
] as const;
export const STATES = [...PIPELINE_STATES, "KILLED", "PARKED"] as const;
export type State = (typeof STATES)[number];

export type Gate = "publish" | "build" | "deploy";

interface Edge {
  from: State;
  to: State;
  /** Human gate (guardrail 1). */
  gate?: Gate;
  /** Human-only action that is not a spend/publish gate (e.g. "Extend N days"). */
  humanOnly?: boolean;
}

export const EDGES: readonly Edge[] = [
  { from: "DISCOVERED", to: "VERIFIED" },
  { from: "VERIFIED", to: "CONCEPTED" },
  { from: "CONCEPTED", to: "ASSETS_READY" },
  { from: "ASSETS_READY", to: "TESTING", gate: "publish" },
  { from: "TESTING", to: "EVALUATED" },
  { from: "EVALUATED", to: "AWAITING_APPROVAL" },
  { from: "AWAITING_APPROVAL", to: "BUILDING", gate: "build" },
  { from: "AWAITING_APPROVAL", to: "TESTING", humanOnly: true },
  { from: "BUILDING", to: "STAGED" },
  { from: "STAGED", to: "LIVE", gate: "deploy" },
  { from: "LIVE", to: "MONITORING" },
];

export interface Actor {
  type: "human" | "agent" | "system";
  /** "me", "claude-code/claude-sonnet-5", "system:evidence-rule" */
  name: string;
}

export const HUMAN: Actor = { type: "human", name: "me" };

export class TransitionError extends Error {}

export function findEdge(from: State, to: State): Edge | undefined {
  return EDGES.find((e) => e.from === from && e.to === to);
}

/** Checks a transition without applying it. Returns the reason it is not allowed, or undefined. */
export function canTransition(from: State, to: State, actor: Actor, reason: string): string | undefined {
  if (from === to) return `already ${to}`;
  if (from === "KILLED") {
    // Revive: only you, with a reason, back to where it was killed from (checked in transition()).
    if (actor.type !== "human") return "only a human can revive a killed opportunity";
    if (to === "PARKED") return "revive it first, then park it";
    return reason.trim() ? undefined : "reviving requires a reason";
  }
  if (to === "KILLED" || to === "PARKED") {
    if (!reason.trim()) return `moving to ${to} requires a reason`;
    if (to === "PARKED" && from === "PARKED") return "already PARKED";
    return undefined;
  }
  if (from === "PARKED") return actor.type === "human" ? undefined : "only a human can unpark";
  const edge = findEdge(from, to);
  if (!edge) return `${from} → ${to} is not an allowed transition`;
  if ((edge.gate || edge.humanOnly) && actor.type !== "human") {
    return edge.gate ? `${from} → ${to} is behind the "${edge.gate}" gate and needs your approval` : `${from} → ${to} is a human-only action`;
  }
  if (!reason.trim()) return "a reason is required";
  return undefined;
}

export interface TransitionInput {
  opportunityId: number;
  to: State;
  actor: Actor;
  reason: string;
  jobId?: number | null;
  runId?: number | null;
}

/** The only way to change an opportunity's state. Logs actor, timestamp and reason. Call inside a transaction. */
export function transition(db: Tx, input: TransitionInput): Opportunity {
  const opp = db.select().from(opportunities).where(eq(opportunities.id, input.opportunityId)).get();
  if (!opp) throw new TransitionError(`opportunity ${input.opportunityId} not found`);
  const from = opp.state as State;
  const problem = canTransition(from, input.to, input.actor, input.reason);
  if (problem) throw new TransitionError(problem);
  if (from === "PARKED" && opp.parkedFrom && input.to !== opp.parkedFrom && input.to !== "KILLED") {
    throw new TransitionError(`unpark returns to ${opp.parkedFrom}`);
  }
  if (from === "KILLED") {
    const revive = reviveTarget(db, opp.id);
    if (!revive.ok) throw new TransitionError(revive.why);
    if (input.to !== revive.to) throw new TransitionError(`reviving returns it to ${revive.to}, where it was killed`);
  }
  if (input.to === "TESTING") {
    const max = getSettings(db).maxConcurrentTests;
    const testing = db.select({ n: count() }).from(opportunities).where(eq(opportunities.state, "TESTING")).get()?.n ?? 0;
    if (testing >= max) throw new TransitionError(`at most ${max} opportunities can be TESTING at once`);
  }
  const at = nowIso();
  db.update(opportunities)
    .set({
      state: input.to,
      stateChangedAt: at,
      updatedAt: at,
      killReason: input.to === "KILLED" ? input.reason : from === "KILLED" ? null : opp.killReason,
      parkedFrom: input.to === "PARKED" ? from : from === "PARKED" ? null : opp.parkedFrom,
    })
    .where(eq(opportunities.id, opp.id))
    .run();
  db.insert(transitions)
    .values({
      opportunityId: opp.id,
      fromState: from,
      toState: input.to,
      actorType: input.actor.type,
      actor: input.actor.name,
      reason: input.reason,
      jobId: input.jobId ?? null,
      runId: input.runId ?? null,
      createdAt: at,
    })
    .run();
  return db.select().from(opportunities).where(eq(opportunities.id, opp.id)).get()!;
}

/**
 * Where a killed opportunity can be revived to, and whether it can be at all. Judgments can be revived (kills by an
 * agent such as the verifier, or by you); rule-based kills can't: the evidence rule is a non-negotiable guardrail,
 * and duplicates and kill-list hits are decided by your own settings.
 */
export function reviveTarget(db: Tx, opportunityId: number): { ok: true; to: State; killedBy: string } | { ok: false; why: string } {
  const kill = db
    .select()
    .from(transitions)
    .where(and(eq(transitions.opportunityId, opportunityId), eq(transitions.toState, "KILLED")))
    .orderBy(desc(transitions.id))
    .get();
  if (!kill) return { ok: false, why: "it has no recorded kill to undo" };
  if (kill.actorType === "system") {
    return { ok: false, why: `it was killed by a rule (${kill.actor}), not a judgment: ${kill.actor === "system:evidence-rule" ? "the evidence rule is a guardrail" : "change the setting behind it instead"}` };
  }
  if (!kill.fromState) return { ok: false, why: "Scout filtered it out (a duplicate, a kill-list hit or its own constraint check), before it reached human review" };
  if (kill.fromState === "PARKED" || kill.fromState === "KILLED") return { ok: false, why: "it was killed while parked; nothing to return it to" };
  return { ok: true, to: kill.fromState as State, killedBy: kill.actor };
}

/** Logs the creation of an opportunity as a transition from nothing into its initial state. */
export function logCreation(db: Tx, opp: Opportunity, actor: Actor, reason: string, jobId?: number | null, runId?: number | null): void {
  db.insert(transitions)
    .values({
      opportunityId: opp.id,
      fromState: null,
      toState: opp.state,
      actorType: actor.type,
      actor: actor.name,
      reason,
      jobId: jobId ?? null,
      runId: runId ?? null,
      createdAt: opp.createdAt,
    })
    .run();
}

export function countInState(db: Tx, state: State): number {
  return db.select({ n: count() }).from(opportunities).where(and(eq(opportunities.state, state))).get()?.n ?? 0;
}
