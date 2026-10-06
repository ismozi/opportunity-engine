import {
  HUMAN,
  applyEvidenceRule,
  assessScoreBar,
  belowBarReason,
  transitionsFor,
  type ScoreBarAssessment,
  type Scores,
  localYmd,
  reviveTarget,
  sourcesFor,
  transition,
  decideApproval,
  getApproval,
  getBundle,
  getConcept,
  getOpportunity,
  latestBundle,
  trademarkTermsFor,
  enqueueJob,
  getJob,
  getSettings,
  nowIso,
  schema,
  systemEvent,
  unblockAll,
  type Job,
  type Tx,
  and,
  desc,
  eq,
  inArray,
} from "@oe/core";
import { auditGate } from "./stages/audit";

/** Things the dashboard (and the schedule) can ask for. Kept here so they are testable without Next.js. */

const ACTIVE = ["queued", "running", "blocked_no_harness", "paused"];

function activeJob(db: Tx, stage: string, pinnedHarness?: string): Job | undefined {
  const conds = [eq(schema.jobs.stage, stage), inArray(schema.jobs.status, ACTIVE)];
  if (pinnedHarness) conds.push(eq(schema.jobs.pinnedHarness, pinnedHarness));
  return db.select().from(schema.jobs).where(and(...conds)).orderBy(desc(schema.jobs.id)).get();
}

/** "Run scout": one scout at a time; clicking again returns the job already in progress. */
export function requestScout(db: Tx, trigger: "manual" | "schedule" = "manual"): { job: Job; created: boolean } {
  const existing = activeJob(db, "scout");
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "scout",
    idempotencyKey: `scout:${trigger}:${nowIso()}`,
    payload: { trigger },
    priority: 0,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  systemEvent(db, res.job.id, `Scout requested (${trigger}).`);
  return res;
}

/** Most Scout runs one click can start. */
export const MAX_SCOUT_BATCH = 10;

/**
 * "Run scout ×N": starts `count` new Scout runs that run side by side (as many at once as the worker and harness
 * limits allow). Unlike `requestScout`, runs already in progress don't stop new ones; each run dedupes against the
 * opportunities stored when it finishes.
 */
export function requestScouts(db: Tx, count: number): Job[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SCOUT_BATCH) throw new Error(`Start between 1 and ${MAX_SCOUT_BATCH} Scout runs`);
  const at = nowIso();
  const maxFailures = getSettings(db).worker.maxFailures;
  const out: Job[] = [];
  for (let i = 1; i <= count; i++) {
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: `scout:manual:${at}:${i}`, payload: { trigger: "manual", batch: { index: i, of: count } }, priority: 0, maxFailures });
    systemEvent(db, job.id, count > 1 ? `Scout requested (manual, ${i} of ${count} started together).` : "Scout requested (manual).");
    out.push(job);
  }
  return out;
}

/** "Test connection": a tiny pinned job on one harness. */
export function requestTestConnection(db: Tx, harnessId: string): { job: Job; created: boolean } {
  const existing = activeJob(db, "test_connection", harnessId);
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "test_connection",
    idempotencyKey: `test_connection:${harnessId}:${nowIso()}`,
    pinnedHarness: harnessId,
    priority: 5,
    maxFailures: 1,
  });
  systemEvent(db, res.job.id, `Connection test requested for ${harnessId}.`);
  return res;
}

/** "Retry" on a failed or cancelled job. */
export function retryJob(db: Tx, jobId: number): Job | undefined {
  const job = getJob(db, jobId);
  if (!job || !["failed", "cancelled"].includes(job.status)) return undefined;
  db.update(schema.jobs)
    .set({ status: "queued", failures: 0, lastError: null, finishedAt: null, payload: { ...(job.payload ?? {}), failedOn: [] }, updatedAt: nowIso() })
    .where(eq(schema.jobs.id, jobId))
    .run();
  systemEvent(db, jobId, "Retry requested.");
  return getJob(db, jobId);
}

/** Re-evaluate every blocked job now (after enabling a harness, clearing a cooldown, re-detecting…). */
export function reevaluateBlocked(db: Tx): number {
  return unblockAll(db);
}

/** Enqueues a scheduled scout when the schedule is on and the last scout is older than the interval. */
export function maybeScheduleScout(db: Tx, now: Date = new Date()): Job | undefined {
  const s = getSettings(db);
  if (!s.scoutSchedule.enabled) return undefined;
  const last = db.select().from(schema.jobs).where(eq(schema.jobs.stage, "scout")).orderBy(desc(schema.jobs.id)).get();
  if (last && now.getTime() - Date.parse(last.createdAt) < s.scoutSchedule.intervalDays * 86_400_000) return undefined;
  const res = requestScout(db, "schedule");
  return res.created ? res.job : undefined;
}

/** "Run Concept" on a verified opportunity (one at a time per opportunity). */
export function requestConcept(db: Tx, opportunityId: number): { job: Job; created: boolean } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  if (!["VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"].includes(opp.state)) throw new Error(`Concept runs on verified opportunities (this one is ${opp.state})`);
  const existing = db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.stage, "concept"), eq(schema.jobs.opportunityId, opportunityId), inArray(schema.jobs.status, ACTIVE)))
    .get();
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "concept",
    idempotencyKey: `concept:opp:${opportunityId}:${nowIso()}`,
    opportunityId,
    priority: 1,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  systemEvent(db, res.job.id, `Concept requested for #${opportunityId} "${opp.title}".`);
  return res;
}

/** (Re)generate the landing page + distribution kit for one concept. */
export function requestAssets(db: Tx, conceptId: number): { job: Job; created: boolean } {
  const c = getConcept(db, conceptId);
  if (!c || c.status !== "active") throw new Error(`concept ${conceptId} is not active`);
  const existing = db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.stage, "assets"), eq(schema.jobs.opportunityId, c.opportunityId), inArray(schema.jobs.status, ACTIVE)))
    .all()
    .find((j) => Number(j.payload?.conceptId) === conceptId);
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "assets",
    idempotencyKey: `assets:concept:${conceptId}:${nowIso()}`,
    opportunityId: c.opportunityId,
    payload: { conceptId },
    priority: 1,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  systemEvent(db, res.job.id, `Assets requested for concept "${c.name}".`);
  return res;
}

/** A new art direction for a concept's latest landing page (same copy and kit; a new version to approve). */
export function requestDesign(db: Tx, conceptId: number): { job: Job; created: boolean } {
  const c = getConcept(db, conceptId);
  if (!c || c.status !== "active") throw new Error(`concept ${conceptId} is not active`);
  const bundle = latestBundle(db, conceptId);
  if (!bundle) throw new Error(`concept "${c.name}" has no landing page yet: write one first`);
  const existing = db
    .select()
    .from(schema.jobs)
    .where(and(inArray(schema.jobs.stage, ["assets", "design"]), eq(schema.jobs.opportunityId, c.opportunityId), inArray(schema.jobs.status, ACTIVE)))
    .all()
    .find((j) => Number(j.payload?.conceptId) === conceptId);
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "design",
    idempotencyKey: `design:bundle:${bundle.id}:${nowIso()}`,
    opportunityId: c.opportunityId,
    payload: { conceptId, bundleId: bundle.id },
    priority: 1,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  systemEvent(db, res.job.id, `New design requested for "${c.name}" (landing page v${bundle.version}).`);
  return res;
}

/** You approve the publish gate for one bundle; the publish task then deploys exactly that bundle. */
export function approvePublish(db: Tx, approvalId: number, projectName: string, opts: { acceptHighAuditIssues?: boolean } = {}): Job {
  const a = getApproval(db, approvalId);
  if (!a || a.gate !== "publish") throw new Error(`approval ${approvalId} not found`);
  // An agent-written page is approved only after its audit; a serious finding needs your explicit confirmation.
  const bundle = a.bundleId ? getBundle(db, a.bundleId) : undefined;
  if (bundle) {
    const gate = auditGate(db, bundle);
    if (!gate.ok && !(gate.needsConfirm && opts.acceptHighAuditIssues)) throw new Error(`Not approved: ${gate.reason}.`);
  }
  const opp = a.opportunityId ? getOpportunity(db, a.opportunityId) : undefined;
  const name = projectName.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/.test(name)) throw new Error("project name: lowercase letters, digits and hyphens");
  const terms = trademarkTermsFor(getSettings(db), opp);
  const lower = name.replace(/-/g, "");
  const hit = terms.find((t) => t.length >= 4 && lower.includes(t.toLowerCase().replace(/[^a-z0-9]/g, "")));
  if (hit) throw new Error(`project name contains "${hit}" — no third-party names in subdomains`);
  decideApproval(db, approvalId, "approved", "me", { details: { projectName: name, ...(opts.acceptHighAuditIssues ? { acceptedHighAuditIssues: true } : {}) } });
  const { job } = enqueueJob(db, { stage: "publish", idempotencyKey: `publish:approval:${approvalId}`, opportunityId: a.opportunityId, payload: { approvalId }, priority: 5, maxFailures: 1 });
  systemEvent(db, job.id, `You approved publishing (approval #${approvalId}) as "${name}".`);
  return job;
}

export function rejectApproval(db: Tx, approvalId: number, note: string): void {
  decideApproval(db, approvalId, "rejected", "me", { note: note.trim() || "rejected" });
}

// ─────────────────────────── human calls on Verify ───────────────────────────

/** True when Verify left this one for you (borderline), or you revived one it killed. */
export function awaitsVerifyDecision(db: Tx, opportunityId: number): boolean {
  const opp = getOpportunity(db, opportunityId);
  if (!opp || opp.state !== "DISCOVERED" || !opp.verification) return false;
  return !activeVerify(db, opportunityId);
}

function activeVerify(db: Tx, opportunityId: number): Job | undefined {
  return db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.stage, "verify"), eq(schema.jobs.opportunityId, opportunityId), inArray(schema.jobs.status, ACTIVE)))
    .get();
}

/**
 * "Mark as verified": your call on a borderline (or revived) opportunity. The evidence rule still applies (guardrail
 * 7): it is re-checked today, so sources that aged out since Verify ran block it.
 */
export function markVerified(db: Tx, opportunityId: number, reason: string, now: Date = new Date()): { conceptJob?: number } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  if (opp.state !== "DISCOVERED") throw new Error(`only a discovered opportunity can be marked verified (this one is ${opp.state})`);
  if (!opp.verification && !opp.seeded) throw new Error("Verify hasn't checked its sources yet: run Verify first");
  const s = getSettings(db);
  const rule = applyEvidenceRule(sourcesFor(db, opportunityId), localYmd(now), s.evidence);
  if (!rule.pass) throw new Error(`the evidence rule fails today (${rule.killReason}). Re-run Verify, or kill it`);
  return db.transaction((tx) => {
    transition(tx, { opportunityId, to: "VERIFIED", actor: HUMAN, reason: reason.trim() ? `Your call: ${reason.trim()}` : "" });
    let conceptJob: number | undefined;
    if (s.autoChain.verifyToConcept) {
      conceptJob = enqueueJob(tx, { stage: "concept", idempotencyKey: `concept:opp:${opportunityId}:auto`, opportunityId, priority: 1, maxFailures: s.worker.maxFailures }).job.id;
    }
    return { conceptJob };
  });
}

/**
 * Opportunities Verify called "borderline" before the score bar existed, still waiting for you (not ones you revived):
 * what the bar would decide from the scores Verify already gave. No agent run needed.
 */
export function scoreBarPreview(db: Tx, opportunityId: number): ScoreBarAssessment | null {
  const opp = getOpportunity(db, opportunityId);
  if (!opp || !awaitsVerifyDecision(db, opportunityId)) return null;
  const v = opp.verification as { verdict?: string; corrected_scores?: Scores; scoreBar?: unknown };
  if (v.verdict !== "borderline" || v.scoreBar || !v.corrected_scores) return null;
  if (transitionsFor(db, opportunityId).at(-1)?.fromState === "KILLED") return null;
  return assessScoreBar(v.corrected_scores, opp.scoutScores, undefined, getSettings(db).verifyBar);
}

/** Decide an earlier borderline verdict with the score bar: verified at or above it, killed (revivable) below. */
export function applyScoreBar(db: Tx, opportunityId: number, now: Date = new Date()): { to: "VERIFIED" | "KILLED"; score: number; conceptJob?: number } {
  const bar = scoreBarPreview(db, opportunityId);
  if (!bar) throw new Error("only an opportunity Verify called borderline before the score bar, still waiting for you, can be decided this way");
  const opp = getOpportunity(db, opportunityId)!;
  const s = getSettings(db);
  if (bar.pass) {
    const rule = applyEvidenceRule(sourcesFor(db, opportunityId), localYmd(now), s.evidence);
    if (!rule.pass) throw new Error(`the evidence rule fails today (${rule.killReason}). Re-run Verify, or kill it`);
  }
  return db.transaction((tx) => {
    tx.update(schema.opportunities)
      .set({ verification: { ...opp.verification, scoreBar: bar }, updatedAt: nowIso() })
      .where(eq(schema.opportunities.id, opportunityId))
      .run();
    if (!bar.pass) {
      transition(tx, { opportunityId, to: "KILLED", actor: HUMAN, reason: `${belowBarReason(bar)} (score bar applied to an earlier Verify)` });
      return { to: "KILLED" as const, score: bar.score };
    }
    transition(tx, { opportunityId, to: "VERIFIED", actor: HUMAN, reason: `Score bar applied to an earlier Verify: ${bar.score.toFixed(1)} (bar ${bar.bar.toFixed(1)})` });
    let conceptJob: number | undefined;
    if (s.autoChain.verifyToConcept) {
      conceptJob = enqueueJob(tx, { stage: "concept", idempotencyKey: `concept:opp:${opportunityId}:auto`, opportunityId, priority: 1, maxFailures: s.worker.maxFailures }).job.id;
    }
    return { to: "VERIFIED" as const, score: bar.score, conceptJob };
  });
}

/** "Re-run Verify" on a discovered opportunity (a fresh adversarial review, on whichever harness is up next). */
export function requestVerify(db: Tx, opportunityId: number): { job: Job; created: boolean } {
  const opp = getOpportunity(db, opportunityId);
  if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
  if (opp.state !== "DISCOVERED") throw new Error(`Verify runs on discovered opportunities (this one is ${opp.state})`);
  const existing = activeVerify(db, opportunityId);
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "verify",
    idempotencyKey: `verify:opp:${opportunityId}:${nowIso()}`,
    opportunityId,
    priority: 1,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  systemEvent(db, res.job.id, `Verify requested again for #${opportunityId} "${opp.title}".`);
  return res;
}

/** "Revive": undo a judgment kill (the verifier's or yours). Rule kills stay final (see reviveTarget). */
export function reviveOpportunity(db: Tx, opportunityId: number, reason: string): { to: string } {
  const target = reviveTarget(db, opportunityId);
  if (!target.ok) throw new Error(`It can't be revived: ${target.why}.`);
  transition(db, { opportunityId, to: target.to, actor: HUMAN, reason: reason.trim() ? `Revived: ${reason.trim()}` : "" });
  return { to: target.to };
}

