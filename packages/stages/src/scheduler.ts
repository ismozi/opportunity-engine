import { setTimeout as sleep } from "node:timers/promises";
import {
  blockJob,
  cancelJob,
  claimJob,
  getSettings,
  getJob,
  listJobs,
  notify,
  pauseAll,
  recordDetect,
  resumePaused,
  runnableJobs,
  schema,
  systemEvent,
  unblockAll,
  unblockDueJobs,
  type Job,
  and,
  eq,
  inArray,
} from "@oe/core";
import { maybeScheduleScout } from "./actions";
import { executeJob, type AbortReason, type EngineDeps, type JobOutcome } from "./engine";
import { executePublish, type Deployer, type EdgeClient } from "./publish";
import { selectHarness } from "./select";

export interface SchedulerDeps extends EngineDeps {
  workerId: string;
  /** Overrides for the publish task (tests and demos); default: from settings + .env. */
  deployer?: Deployer;
  edge?: EdgeClient | null;
  log?: (msg: string) => void;
  /** Blocked jobs without a known availability time are re-evaluated this often. */
  reevaluateEveryMs?: number;
}

/** Non-agent jobs: no harness, no prompt (e.g. publishing an approved landing page). */
export type TaskFn = (deps: SchedulerDeps, jobId: number, signal: AbortSignal) => Promise<JobOutcome>;
export const TASKS: Record<string, TaskFn> = {
  publish: (deps, jobId, signal) => executePublish({ db: deps.db, deployer: deps.deployer, edge: deps.edge, checkPage: deps.checkPage }, jobId, signal),
};

interface Active {
  controller: AbortController;
  harnessId: string;
  promise: Promise<JobOutcome>;
}

/**
 * The worker loop, as a class so tests, the demo and apps/worker share it.
 * Each tick: kill switch → abort runs on harnesses you disabled → unblock due jobs → claim runnable jobs
 * (respecting concurrency and per-harness limits) → launch them on the engine.
 */
export class Scheduler {
  private active = new Map<number, Active>();
  private killWasEngaged = false;
  private lastReevaluate = 0;

  constructor(private readonly deps: SchedulerDeps) {}

  get activeCount(): number {
    return this.active.size;
  }

  activeJobs(): Array<{ jobId: number; harnessId: string }> {
    return [...this.active.entries()].map(([jobId, a]) => ({ jobId, harnessId: a.harnessId }));
  }

  private log(msg: string): void {
    this.deps.log?.(msg);
  }

  /** Detects every configured runner and caches the result (installed, authenticated, version, billing). */
  async detectAll(): Promise<void> {
    for (const [id, runner] of this.deps.runners) {
      try {
        const d = await runner.detect();
        recordDetect(this.deps.db, id, d);
        this.log(`detect ${id}: ${d.installed ? `installed ${d.version ?? ""}` : "not installed"}, ${d.authenticated ? "authenticated" : "not authenticated"}`);
      } catch (err) {
        recordDetect(this.deps.db, id, { installed: false, authenticated: false, detail: (err as Error).message });
      }
    }
    unblockAll(this.deps.db);
  }

  tick(): number {
    const { db } = this.deps;
    const now = this.deps.now?.() ?? new Date();
    const s = getSettings(db);

    // Verify is retired: historical results stay, but queued/paused retries must never spend another agent run.
    const retired = db.select().from(schema.jobs).where(and(eq(schema.jobs.stage, "verify"), inArray(schema.jobs.status, ["queued", "blocked_no_harness", "paused"]))).all();
    for (const job of retired) {
      db.transaction((tx) => {
        cancelJob(tx, job.id);
        systemEvent(tx, job.id, "Verify retired: Scout now checks its own research and you review the idea. No agent run started.", "info");
      });
    }

    if (s.killSwitch.engaged) {
      if (!this.killWasEngaged) this.log("kill switch engaged: pausing all jobs");
      this.killWasEngaged = true;
      pauseAll(db);
      for (const a of this.active.values()) if (!a.controller.signal.aborted) a.controller.abort("kill_switch" satisfies AbortReason);
      return 0;
    }
    if (this.killWasEngaged) {
      this.killWasEngaged = false;
      const n = resumePaused(db);
      this.log(`kill switch released: resumed ${n} job(s)`);
    }

    for (const [jobId, a] of this.active) {
      if (getJob(db, jobId)?.status === "cancelled" && !a.controller.signal.aborted) a.controller.abort("chat_stopped" satisfies AbortReason);
      if (s.harnesses[a.harnessId] && !s.harnesses[a.harnessId]!.enabled && !a.controller.signal.aborted) {
        this.log(`job ${jobId}: ${a.harnessId} disabled mid-run, aborting`);
        a.controller.abort("harness_disabled" satisfies AbortReason);
      }
    }

    maybeScheduleScout(db, now);
    unblockDueJobs(db, now);
    const every = this.deps.reevaluateEveryMs ?? 30_000;
    if (now.getTime() - this.lastReevaluate > every) {
      this.lastReevaluate = now.getTime();
      unblockAll(db);
    }

    let started = 0;
    for (const job of runnableJobs(db)) {
      if (this.active.size >= s.worker.concurrency) break;
      if (this.active.has(job.id)) continue;
      const task = TASKS[job.stage];
      if (task) {
        const claimed = claimJob(db, job.id, this.deps.workerId, "system");
        if (claimed) {
          this.track(claimed, "system", task(this.deps, claimed.id, this.newController(claimed.id)));
          started++;
        }
        continue;
      }
      const sel = selectHarness(db, s, job, { runners: this.deps.runners, now });
      if (sel.kind === "wait") continue;
      if (sel.kind === "blocked") {
        this.block(job, sel.reason, sel.until, sel.statuses.every((h) => h.status === "cooling_down" || h.status === "no_adapter" || h.status === "capped"));
        continue;
      }
      const claimed = claimJob(db, job.id, this.deps.workerId, sel.harnessId);
      if (!claimed) continue;
      if (sel.note) systemEvent(db, job.id, sel.note, sel.note.includes("Flagged") ? "warn" : "info");
      this.launch(claimed, sel.harnessId);
      started++;
    }
    return started;
  }

  private block(job: Job, reason: string, until: string | null, allCooling: boolean): void {
    const { db } = this.deps;
    blockJob(db, job.id, reason, until);
    if (job.blockedReason !== reason) systemEvent(db, job.id, `Waiting: ${reason}`, "warn");
    if (!job.notifiedBlocked) {
      notify(db, {
        kind: allCooling ? "all_cooling_down" : "blocked_no_harness",
        title: allCooling ? "All harnesses are cooling down" : "A job is waiting for a harness",
        body: until ? `Next harness available at ${new Date(until).toLocaleString("en-CA", { hour12: false })}. ${reason}` : reason,
        link: `/jobs/${job.id}`,
        dedupeKey: allCooling ? "all_cooling_down" : "blocked_no_harness",
      });
      db.update(schema.jobs).set({ notifiedBlocked: true }).where(eq(schema.jobs.id, job.id)).run();
    }
  }

  private pendingControllers = new Map<number, AbortController>();

  private newController(jobId: number): AbortSignal {
    const c = new AbortController();
    this.pendingControllers.set(jobId, c);
    return c.signal;
  }

  private track(job: Job, harnessId: string, run: Promise<JobOutcome>): void {
    const controller = this.pendingControllers.get(job.id) ?? new AbortController();
    this.pendingControllers.delete(job.id);
    this.log(`job ${job.id} (${job.stage}) → ${harnessId}`);
    const promise = run
      .catch((err): JobOutcome => ({ status: "failed", error: String(err) }))
      .then((outcome) => {
        this.log(`job ${job.id} ${outcome.status}${"reason" in outcome ? `: ${outcome.reason}` : ""}${"error" in outcome ? `: ${outcome.error}` : ""}`);
        return outcome;
      })
      .finally(() => this.active.delete(job.id));
    this.active.set(job.id, { controller, harnessId, promise });
  }

  private launch(job: Job, harnessId: string): void {
    const signal = this.newController(job.id);
    this.track(job, harnessId, executeJob(this.deps, job.id, harnessId, signal));
  }

  /** Aborts every running job (worker shutdown → requeued; kill switch → paused). */
  abortAll(reason: AbortReason): void {
    for (const a of this.active.values()) if (!a.controller.signal.aborted) a.controller.abort(reason);
  }

  async drain(): Promise<void> {
    await Promise.allSettled([...this.active.values()].map((a) => a.promise));
  }

  async stop(): Promise<void> {
    this.abortAll("shutdown");
    await this.drain();
  }

  /**
   * Ticks until nothing is queued or running (blocked and paused jobs do not keep it busy). For tests and the demo.
   */
  async runUntilIdle(opts: { pollMs?: number; timeoutMs?: number; onTick?: () => void } = {}): Promise<void> {
    const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
    for (;;) {
      this.tick();
      opts.onTick?.();
      const pending = listJobs(this.deps.db, { statuses: ["queued", "running"] }).length;
      if (this.active.size === 0 && pending === 0) return;
      if (Date.now() > deadline) throw new Error("runUntilIdle timed out");
      await Promise.race([sleep(opts.pollMs ?? 20), ...[...this.active.values()].map((a) => a.promise)]);
    }
  }
}
