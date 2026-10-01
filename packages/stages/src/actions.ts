import {
  decideApproval,
  getApproval,
  getConcept,
  getOpportunity,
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

/** You approve the publish gate for one bundle; the publish task then deploys exactly that bundle. */
export function approvePublish(db: Tx, approvalId: number, projectName: string): Job {
  const a = getApproval(db, approvalId);
  if (!a || a.gate !== "publish") throw new Error(`approval ${approvalId} not found`);
  const opp = a.opportunityId ? getOpportunity(db, a.opportunityId) : undefined;
  const name = projectName.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/.test(name)) throw new Error("project name: lowercase letters, digits and hyphens");
  const terms = trademarkTermsFor(getSettings(db), opp);
  const lower = name.replace(/-/g, "");
  const hit = terms.find((t) => t.length >= 4 && lower.includes(t.toLowerCase().replace(/[^a-z0-9]/g, "")));
  if (hit) throw new Error(`project name contains "${hit}" — no third-party names in subdomains`);
  decideApproval(db, approvalId, "approved", "me", { details: { projectName: name } });
  const { job } = enqueueJob(db, { stage: "publish", idempotencyKey: `publish:approval:${approvalId}`, opportunityId: a.opportunityId, payload: { approvalId }, priority: 5, maxFailures: 1 });
  systemEvent(db, job.id, `You approved publishing (approval #${approvalId}) as "${name}".`);
  return job;
}

export function rejectApproval(db: Tx, approvalId: number, note: string): void {
  decideApproval(db, approvalId, "rejected", "me", { note: note.trim() || "rejected" });
}
