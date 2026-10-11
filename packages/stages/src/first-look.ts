import {
  HUMAN,
  and,
  applyEvidenceRule,
  currentPitches,
  currentOpportunityVideos,
  cancelJob,
  getVideo,
  ideaReview,
  recordIdeaReview,
  redact,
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
import { awaitsVerifyDecision, requestConcept } from "./actions";

/**
 * Your first look at an idea is its film. Validate queues its checked Pitch, then Concept; Pass skips its page. Both stay revivable. Rule
 * kills (the evidence rule, the kill list, duplicates) never get this far: guardrail 7 is not a judgment.
 */

const ACTIVE = ["queued", "running", "blocked_no_harness", "paused"];

/**
 * Where an idea stands for a first look:
 * - verified: Verify passed it (or you did); Validate queues Pitch, then Concept.
 * - your_call: Verify couldn't settle it; Validate marks it verified.
 * - killed: Verify (or you) killed it by judgment; Validate revives it, re-checks the evidence rule and verifies it.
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
  if (st === "unjudged") return "Verify hasn't judged it yet";
  if (st === "beyond") return opp.state === "PARKED" ? "it's parked: unpark it first" : "it already has concepts and landing pages";
  if (ideaReview(db, opp.id)?.decision !== "validated") return "validate its reel first";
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

function checkEvidence(db: Tx, opportunityId: number, now: Date): void {
  const rule = applyEvidenceRule(sourcesFor(db, opportunityId), localYmd(now), getSettings(db).evidence);
  if (!rule.pass) throw new Error(`the evidence rule fails today (${rule.killReason}), so it can't go further. Re-run Verify, or let it go`);
}

/** Validate a film: recheck evidence, record the human choice and make its page before starting Concept. */
export function validateIdea(db: Tx, videoId: number, note: string, now: Date = new Date()): { pitchJob?: number; conceptJob?: number; from: FirstLookStatus } {
  const video = getVideo(db, videoId);
  if (!video) throw new Error("That film no longer exists.");
  const opportunityId = video.opportunityId;
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  const status = firstLookStatus(db, opp);
  const why = redact(note.trim());
  if (status === "final") throw new Error("A rule killed it, so it can't go further.");
  if (status === "beyond" || status === "unjudged") throw new Error(`It is ${opp.state.toLowerCase()}: open its page for what comes next.`);
  if (status === "killed" && !why) throw new Error("Validating an idea Verify killed overrides its judgment: say what it missed.");
  if (ideaReview(db, opportunityId)?.decision === "validated") {
    const active = activePitchJob(db, opportunityId);
    return { from: status, ...(active ? { pitchJob: active.id } : {}) };
  }
  const revive = status === "killed" ? reviveTarget(db, opp.id) : undefined;
  checkEvidence(db, opp.id, now);

  return db.transaction((tx) => {
    if (revive?.ok) transition(tx, { opportunityId, to: revive.to as State, actor: HUMAN, reason: `Revived from its reel: ${why}` });
    const cur = getOpportunity(tx, opportunityId)!;
    if (cur.state === "DISCOVERED") {
      transition(tx, { opportunityId, to: "VERIFIED", actor: HUMAN, reason: `Your call, from its reel: ${why || "worth a closer look"}` });
    }
    const pitch = latestPitch(tx, opportunityId);
    recordIdeaReview(tx, opportunityId, "validated", why || "Validated from its reel", videoId);
    if (pitch?.status === "current") {
      setPitchDecision(tx, pitch.id, "interested", why);
      return { conceptJob: requestConcept(tx, opportunityId).job.id, from: status };
    }
    const job = requestPitch(tx, opportunityId).job;
    systemEvent(tx, job.id, `You validated reel video #${videoId}. Its pitch page comes next, then Concept.`);
    return { pitchJob: job.id, from: status };
  });
}

/** Continue a validated idea whose page is already ready (including legacy pages). */
export function goDeeper(db: Tx, opportunityId: number, _note: string): { conceptJob: number; from: FirstLookStatus } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp || ideaReview(db, opportunityId)?.decision !== "validated" || !latestPitch(db, opportunityId)) throw new Error("Validate its reel and wait for its pitch page first.");
  return { conceptJob: requestConcept(db, opportunityId).job.id, from: firstLookStatus(db, opp) };
}

/** Newest films awaiting a pipeline decision; legacy judgment-kill films remain revivable with a reason. */
export function reelReviewQueue(db: Tx) {
  return [...currentOpportunityVideos(db).values()].flatMap((video) => {
    const opp = getOpportunity(db, video.opportunityId);
    if (!opp || ideaReview(db, opp.id)) return [];
    const status = firstLookStatus(db, opp);
    return status === "verified" || status === "your_call" || status === "killed" ? [{ opp, video, status }] : [];
  }).sort((a, b) => b.video.createdAt.localeCompare(a.video.createdAt) || b.video.id - a.video.id);
}

/** "Not for me": kills it with your reason (revivable), or, when Verify already killed it, records that you agree. */
export function passOnIdea(db: Tx, opportunityId: number, note: string): { killed: boolean } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  const status = firstLookStatus(db, opp);
  if (status === "beyond" || status === "unjudged") throw new Error(`It is ${opp.state.toLowerCase()}: use Kill on its page.`);
  if (status === "final") throw new Error("A rule killed it, so it can't go further.");
  const why = redact(note.trim()) || "not interesting enough to dig into";
  return db.transaction((tx) => {
    const killed = opp.state !== "KILLED";
    if (killed) transition(tx, { opportunityId, to: "KILLED", actor: HUMAN, reason: `Passed from its reel: ${why}` });
    recordIdeaReview(tx, opportunityId, "passed", why);
    for (const job of tx.select().from(schema.jobs).where(and(eq(schema.jobs.opportunityId, opportunityId), inArray(schema.jobs.stage, ["pitch", "concept"]), inArray(schema.jobs.status, ACTIVE))).all()) cancelJob(tx, job.id);
    const pitch = latestPitch(tx, opportunityId);
    if (pitch) setPitchDecision(tx, pitch.id, "passed", why);
    return { killed };
  });
}
