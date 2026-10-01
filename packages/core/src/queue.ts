import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { jobs, runs, type Job } from "./db/schema";

export type JobStatus = "queued" | "running" | "blocked_no_harness" | "paused" | "done" | "failed" | "cancelled";
export const ACTIVE_STATUSES: JobStatus[] = ["queued", "running", "blocked_no_harness", "paused"];

export interface EnqueueInput {
  stage: string;
  idempotencyKey: string;
  opportunityId?: number | null;
  payload?: Record<string, unknown>;
  priority?: number;
  pinnedHarness?: string | null;
  maxFailures?: number;
}

/** Idempotent: a second enqueue with the same key returns the existing job. */
export function enqueueJob(db: Tx, input: EnqueueInput): { job: Job; created: boolean } {
  const at = nowIso();
  const inserted = db
    .insert(jobs)
    .values({
      stage: input.stage,
      status: "queued",
      opportunityId: input.opportunityId ?? null,
      payload: input.payload ?? {},
      idempotencyKey: input.idempotencyKey,
      priority: input.priority ?? 0,
      pinnedHarness: input.pinnedHarness ?? null,
      maxFailures: input.maxFailures ?? 3,
      createdAt: at,
      updatedAt: at,
    })
    .onConflictDoNothing({ target: jobs.idempotencyKey })
    .returning()
    .get();
  if (inserted) return { job: inserted, created: true };
  return { job: db.select().from(jobs).where(eq(jobs.idempotencyKey, input.idempotencyKey)).get()!, created: false };
}

export function getJob(db: Tx, id: number): Job | undefined {
  return db.select().from(jobs).where(eq(jobs.id, id)).get();
}

/** Queued jobs in the order they should be tried. */
export function runnableJobs(db: Tx): Job[] {
  return db.select().from(jobs).where(eq(jobs.status, "queued")).orderBy(desc(jobs.priority), asc(jobs.id)).all();
}

/** Atomically moves a queued job to running. Returns the claimed job or undefined if someone else got it. */
export function claimJob(db: Tx, id: number, workerId: string, harnessId: string): Job | undefined {
  const at = nowIso();
  return db
    .update(jobs)
    .set({
      status: "running",
      lockedBy: workerId,
      currentHarness: harnessId,
      heartbeatAt: at,
      startedAt: sql`coalesce(${jobs.startedAt}, ${at})`,
      attempts: sql`${jobs.attempts} + 1`,
      availableAt: null,
      blockedReason: null,
      updatedAt: at,
    })
    .where(and(eq(jobs.id, id), eq(jobs.status, "queued")))
    .returning()
    .get();
}

export function heartbeat(db: Tx, id: number): void {
  db.update(jobs).set({ heartbeatAt: nowIso() }).where(and(eq(jobs.id, id), eq(jobs.status, "running"))).run();
}

export function completeJob(db: Tx, id: number, result: Record<string, unknown>): void {
  const at = nowIso();
  db.update(jobs)
    .set({ status: "done", result, finishedAt: at, updatedAt: at, lockedBy: null, currentHarness: null, lastError: null })
    .where(eq(jobs.id, id))
    .run();
}

export function failJob(db: Tx, id: number, error: string): void {
  const at = nowIso();
  db.update(jobs)
    .set({ status: "failed", lastError: error, finishedAt: at, updatedAt: at, lockedBy: null, currentHarness: null })
    .where(eq(jobs.id, id))
    .run();
}

/** Back to the queue so the next available harness restarts the stage from the beginning. */
export function requeueJob(db: Tx, id: number, opts: { error?: string; countFailure?: boolean } = {}): Job {
  const at = nowIso();
  return db
    .update(jobs)
    .set({
      status: "queued",
      lockedBy: null,
      currentHarness: null,
      lastError: opts.error ?? sql`${jobs.lastError}`,
      failures: opts.countFailure ? sql`${jobs.failures} + 1` : sql`${jobs.failures}`,
      updatedAt: at,
    })
    .where(eq(jobs.id, id))
    .returning()
    .get()!;
}

export function blockJob(db: Tx, id: number, reason: string, availableAt: string | null): void {
  db.update(jobs)
    .set({ status: "blocked_no_harness", blockedReason: reason, availableAt, lockedBy: null, currentHarness: null, updatedAt: nowIso() })
    .where(eq(jobs.id, id))
    .run();
}

/**
 * Blocked jobs whose earliest-availability time has passed get another chance. Jobs blocked with no known time
 * (harness not installed / not logged in / disabled) wait for `unblockAll` (settings change, re-detect, periodic).
 */
export function unblockDueJobs(db: Tx, now: Date = new Date()): number {
  const res = db
    .update(jobs)
    .set({ status: "queued", updatedAt: nowIso() })
    .where(and(eq(jobs.status, "blocked_no_harness"), isNotNull(jobs.availableAt), lte(jobs.availableAt, now.toISOString())))
    .run();
  return res.changes;
}

/** All blocked jobs back to queued (after a harness was re-enabled, re-detected or its cooldown cleared). */
export function unblockAll(db: Tx): number {
  return db.update(jobs).set({ status: "queued", updatedAt: nowIso() }).where(eq(jobs.status, "blocked_no_harness")).run().changes;
}

/** Kill switch: every queued/blocked job is paused (running ones are paused by the engine as they abort). */
export function pauseAll(db: Tx): number {
  return db
    .update(jobs)
    .set({ status: "paused", updatedAt: nowIso() })
    .where(inArray(jobs.status, ["queued", "blocked_no_harness"]))
    .run().changes;
}

export function pauseJob(db: Tx, id: number): void {
  db.update(jobs).set({ status: "paused", lockedBy: null, currentHarness: null, updatedAt: nowIso() }).where(eq(jobs.id, id)).run();
}

export function resumePaused(db: Tx): number {
  return db.update(jobs).set({ status: "queued", updatedAt: nowIso() }).where(eq(jobs.status, "paused")).run().changes;
}

export function cancelJob(db: Tx, id: number): void {
  const at = nowIso();
  db.update(jobs)
    .set({ status: "cancelled", finishedAt: at, updatedAt: at, lockedBy: null, currentHarness: null })
    .where(and(eq(jobs.id, id), inArray(jobs.status, ["queued", "blocked_no_harness", "paused"])))
    .run();
}

/**
 * Worker start-up recovery: jobs left `running` by a dead worker go back to the queue (the stage restarts from
 * the beginning — stages are idempotent) and their in-flight runs are marked `interrupted`.
 * Returns the pids of runs that were in flight so the caller can kill orphaned agent processes.
 */
export function recoverStaleJobs(db: Tx, opts: { staleBefore?: Date } = {}): { jobIds: number[]; pids: number[] } {
  // Default: only jobs whose heartbeat (every 5 s) stopped more than 30 s ago, so a second live worker's jobs are
  // never requeued under it.
  const cutoff = (opts.staleBefore ?? new Date(Date.now() - 30_000)).toISOString();
  const stale = db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, "running"), or(isNull(jobs.heartbeatAt), lte(jobs.heartbeatAt, cutoff))))
    .all();
  const pids: number[] = [];
  for (const job of stale) {
    const inflight = db.select().from(runs).where(and(eq(runs.jobId, job.id), eq(runs.status, "running"))).all();
    for (const r of inflight) {
      if (r.pid) pids.push(r.pid);
      db.update(runs).set({ status: "interrupted", endedAt: nowIso(), errorRaw: "worker stopped while this run was in flight" }).where(eq(runs.id, r.id)).run();
    }
    requeueJob(db, job.id, { error: "requeued after worker restart" });
  }
  return { jobIds: stale.map((j) => j.id), pids };
}

export function listJobs(db: Tx, opts: { statuses?: JobStatus[]; limit?: number } = {}): Job[] {
  const q = db.select().from(jobs);
  const filtered = opts.statuses?.length ? q.where(inArray(jobs.status, opts.statuses)) : q;
  return filtered.orderBy(desc(jobs.id)).limit(opts.limit ?? 100).all();
}
