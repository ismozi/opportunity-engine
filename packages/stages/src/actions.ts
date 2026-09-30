import {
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
