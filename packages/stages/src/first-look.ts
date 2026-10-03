import {
  HUMAN,
  and,
  applyEvidenceRule,
  currentPitches,
  enqueueJob,
  eq,
  getOpportunity,
  getSettings,
  inArray,
  latestPitch,
  listOpportunities,
  localYmd,
  nowIso,
  reviveTarget,
  schema,
  setPitchDecision,
  sourcesFor,
  systemEvent,
  transition,
  transitionsFor,
  type Job,
  type Opportunity,
  type Pitch,
  type State,
  type Tx,
} from "@oe/core";
import { awaitsVerifyDecision } from "./actions";

/**
 * Your first look at an idea: its pitch (the landing page it would have), then a choice. "Go deeper" designs concepts
 * from it (their landing pages and kits follow); "Not for me" kills it with your reason. Both stay revivable. Rule
 * kills (the evidence rule, the kill list, duplicates) never get this far: guardrail 7 is not a judgment.
 */

const ACTIVE = ["queued", "running", "blocked_no_harness", "paused"];

/**
 * Where an idea stands for a first look:
 * - verified: Verify passed it (or you did); Go deeper starts Concept.
 * - your_call: Verify couldn't settle it; Go deeper marks it verified.
 * - killed: Verify (or you) killed it by judgment; Go deeper revives it, re-checks the evidence rule and verifies it.
 * - final: a rule killed it; it can't go further.
 * - beyond: it already has concepts, or it's parked: its own page shows what's next.
 * - unjudged: Verify hasn't judged it yet.
 */
export type FirstLookStatus = "verified" | "your_call" | "killed" | "final" | "beyond" | "unjudged";

export function firstLookStatus(db: Tx, opp: Opportunity): FirstLookStatus {
  switch (opp.state) {
    case "VERIFIED":
      return "verified";
    case "DISCOVERED":
      if (opp.verification && awaitsVerifyDecision(db, opp.id)) return "your_call";
      return opp.seeded ? "your_call" : "unjudged";
    case "KILLED": {
      const r = reviveTarget(db, opp.id);
      return r.ok && (r.to === "DISCOVERED" || r.to === "VERIFIED") ? "killed" : "final";
    }
    default:
      return "beyond";
  }
}

function activePitchJob(db: Tx, opportunityId: number): Job | undefined {
  return db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.stage, "pitch"), eq(schema.jobs.opportunityId, opportunityId), inArray(schema.jobs.status, ACTIVE)))
    .get();
}

/** Why an idea can't get a pitch, or undefined when it can. */
export function cannotPitch(db: Tx, opp: Opportunity): string | undefined {
  const st = firstLookStatus(db, opp);
  if (st === "final") return "a rule killed it, so it can't go further";
  if (st === "unjudged") return "Verify hasn't judged it yet; its pitch is written right after";
  if (st === "beyond") return opp.state === "PARKED" ? "it's parked: unpark it first" : "it already has concepts and landing pages";
  return undefined;
}

/** "Write the pitch" (again): one pitch job at a time per idea. */
export function requestPitch(db: Tx, opportunityId: number): { job: Job; created: boolean } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  const why = cannotPitch(db, opp);
  if (why) throw new Error(`No pitch for “${opp.title}”: ${why}.`);
  const existing = activePitchJob(db, opportunityId);
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "pitch",
    idempotencyKey: `pitch:opp:${opportunityId}:${nowIso()}`,
    opportunityId,
    priority: 1,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  systemEvent(db, res.job.id, `Pitch requested for #${opportunityId} “${opp.title}”.`);
  return res;
}

/** Ideas judged before pitches existed (or whose pitch run failed) that could still get one. */
export function pitchBacklog(db: Tx): Opportunity[] {
  const pitched = currentPitches(db);
  return listOpportunities(db).filter((o) => !pitched.has(o.id) && !cannotPitch(db, o) && !activePitchJob(db, o.id));
}

/** Queues a pitch for each idea in the backlog. Returns the jobs created. */
export function requestBacklogPitches(db: Tx): number[] {
  return db.transaction((tx) => pitchBacklog(tx).map((o) => requestPitch(tx, o.id).job.id));
}

export interface FirstLookItem {
  opp: Opportunity;
  pitch: Pitch;
  status: Exclude<FirstLookStatus, "final" | "beyond" | "unjudged">;
}

const ORDER = { verified: 0, your_call: 1, killed: 2 } as const;

/** Pitches waiting for your first look: Verify's survivors first, then your calls, then its kills; best score first. */
export function firstLookQueue(db: Tx): FirstLookItem[] {
  const items: FirstLookItem[] = [];
  for (const [oppId, pitch] of currentPitches(db)) {
    if (pitch.decision) continue;
    const opp = getOpportunity(db, oppId);
    if (!opp) continue;
    const status = firstLookStatus(db, opp);
    if (status === "verified" || status === "your_call" || status === "killed") items.push({ opp, pitch, status });
  }
  return items.sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.opp.overallScore ?? 0) - (a.opp.overallScore ?? 0) || b.pitch.id - a.pitch.id);
}

function checkEvidence(db: Tx, opportunityId: number, now: Date): void {
  const rule = applyEvidenceRule(sourcesFor(db, opportunityId), localYmd(now), getSettings(db).evidence);
  if (!rule.pass) throw new Error(`the evidence rule fails today (${rule.killReason}), so it can't go further. Re-run Verify, or let it go`);
}

/**
 * "Go deeper": you liked what you saw. Gets the idea to VERIFIED (marking your call, or reviving Verify's kill, with
 * the evidence rule re-checked today), records your decision on the pitch, and starts Concept, whose first concept
 * grows from the pitch. Overriding a kill needs a reason, like any revive.
 */
export function goDeeper(db: Tx, opportunityId: number, note: string, now: Date = new Date()): { conceptJob: number; from: FirstLookStatus } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  const status = firstLookStatus(db, opp);
  const why = note.trim();
  if (status === "final") throw new Error("A rule killed it, so it can't go further.");
  if (status === "beyond" || status === "unjudged") throw new Error(`It is ${opp.state.toLowerCase()}: open its page for what comes next.`);
  if (status === "killed" && !why) throw new Error("Going deeper on an idea Verify killed overrides its judgment: say what it missed.");
  const revive = status === "killed" ? reviveTarget(db, opp.id) : undefined;
  if (status === "your_call" || (revive?.ok && revive.to === "DISCOVERED")) checkEvidence(db, opp.id, now);

  return db.transaction((tx) => {
    if (revive?.ok) transition(tx, { opportunityId, to: revive.to as State, actor: HUMAN, reason: `Revived from its pitch: ${why}` });
    const cur = getOpportunity(tx, opportunityId)!;
    if (cur.state === "DISCOVERED") {
      transition(tx, { opportunityId, to: "VERIFIED", actor: HUMAN, reason: `Your call, from its pitch: ${why || "worth a closer look"}` });
    }
    const pitch = latestPitch(tx, opportunityId);
    if (pitch) setPitchDecision(tx, pitch.id, "interested", why);
    const active = tx
      .select()
      .from(schema.jobs)
      .where(and(eq(schema.jobs.stage, "concept"), eq(schema.jobs.opportunityId, opportunityId), inArray(schema.jobs.status, ACTIVE)))
      .get();
    const job =
      active ??
      enqueueJob(tx, { stage: "concept", idempotencyKey: `concept:opp:${opportunityId}:deeper:${nowIso()}`, opportunityId, priority: 1, maxFailures: getSettings(tx).worker.maxFailures }).job;
    if (!active) systemEvent(tx, job.id, `You chose to go deeper on #${opportunityId} “${opp.title}”${pitch ? ` from its pitch (v${pitch.version})` : ""}.`);
    return { conceptJob: job.id, from: status };
  });
}

/** "Not for me": kills it with your reason (revivable), or, when Verify already killed it, records that you agree. */
export function passOnIdea(db: Tx, opportunityId: number, note: string): { killed: boolean } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  const status = firstLookStatus(db, opp);
  if (status === "beyond" || status === "unjudged") throw new Error(`It is ${opp.state.toLowerCase()}: use Kill on its page.`);
  const why = note.trim() || "not interesting enough to dig into";
  return db.transaction((tx) => {
    const killed = opp.state !== "KILLED";
    if (killed) transition(tx, { opportunityId, to: "KILLED", actor: HUMAN, reason: `Not for me, from its pitch: ${why}` });
    const pitch = latestPitch(tx, opportunityId);
    if (pitch) setPitchDecision(tx, pitch.id, "passed", why);
    return { killed };
  });
}

/** Your latest first-look decision on an idea, with when you made it (for the history and the review screen). */
export function lastFirstLook(db: Tx, opportunityId: number): { pitch: Pitch; at: string; byKill: boolean } | undefined {
  const pitch = latestPitch(db, opportunityId);
  if (!pitch?.decision || !pitch.decidedAt) return undefined;
  const t = transitionsFor(db, opportunityId).at(-1);
  return { pitch, at: pitch.decidedAt, byKill: t?.toState === "KILLED" && t.actorType === "human" };
}
