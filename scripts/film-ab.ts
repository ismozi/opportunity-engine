/**
 * Builds films from existing briefs with chosen models, to compare build models on the same brief:
 *
 *   pnpm film:ab --briefs 324,326 --arm opus-low=claude-opus-5-5:low --arm sonnet-adv=claude-sonnet-5-5:medium:claude-opus-5-5
 *
 * An arm is `label=model:effort[:advisor]` on claude-code (advisor "off" by default). Each build is a normal Video
 * job (`payload.brief` from the brief job, `payload.modelOverride` for the model), claimed by this process the moment
 * it is created, so a running worker never picks it up, and it never touches Settings. Builds run one after another;
 * `--max-five-hour N` stops before the next one once the plan's 5-hour use passes N% (default 85).
 * The films are kept, but the pitch's current film stays the one it had (A/B films are marked superseded), unless
 * `--make-current`. Prints each build's runs: model, turns, tokens, cost and the window it used.
 */
import os from "node:os";
import { configureRedaction, dbPath, enqueueJob, claimJob, eq, getJob, getSettings, loadRootEnv, openDb, recordingsDir, runsDir, schema, systemEvent, type Job } from "@oe/core";
import { createRunner, type AgentRunner } from "@oe/runner";
import { executeJob } from "../packages/stages/src/engine";

const HARNESS = "claude-code";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const briefs = (flag("briefs") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
const arms = args
  .flatMap((a, i) => (a === "--arm" ? [args[i + 1] ?? ""] : []))
  .map((spec) => {
    const m = /^([a-z0-9-]+)=([^:]+):([a-z]+)(?::(.+))?$/.exec(spec);
    if (!m) throw new Error(`--arm ${spec}: expected label=model:effort[:advisor]`);
    return { label: m[1]!, model: m[2]!, effort: m[3]!, advisor: m[4] ?? "off" };
  });
const maxFiveHour = Number(flag("max-five-hour") ?? 85);
const makeCurrent = args.includes("--make-current");
if (!briefs.length || !arms.length) {
  console.error("usage: pnpm film:ab --briefs <briefJobId,…> --arm label=model:effort[:advisor] [--arm …] [--max-five-hour 85] [--make-current]");
  process.exit(2);
}

const envNames = loadRootEnv();
configureRedaction(envNames);
const db = openDb(dbPath());
const settings = getSettings(db);
const h = settings.harnesses[HARNESS];
if (!h?.enabled) throw new Error(`${HARNESS} is not enabled`);
const runners = new Map<string, AgentRunner>([[HARNESS, createRunner({ ...h.definition, id: HARNESS }, { recordingsDir: recordingsDir(), parentEnv: process.env })]]);
const workerId = `${os.hostname()}:${process.pid}:film-ab`;

/** The plan's latest 5-hour and 7-day use, from the runs' rate-limit events. */
function usage(): { five?: number; seven?: number; at?: string } {
  const row = db.select().from(schema.events).where(eq(schema.events.type, "meta")).all().filter((e) => /^rate limit .*five_hour/.test(e.text)).pop();
  if (!row) return {};
  const five = /five_hour (\d+)%/.exec(row.text)?.[1];
  const seven = /seven_day (\d+)%/.exec(row.text)?.[1];
  return { five: five ? Number(five) : undefined, seven: seven ? Number(seven) : undefined, at: row.ts };
}

function report(job: Job): void {
  const runs = db.select().from(schema.runs).where(eq(schema.runs.jobId, job.id)).all();
  for (const r of runs)
    console.log(
      `  run ${r.id}${r.isRepair ? " (repair)" : ""}: ${r.model} ${r.effort ?? ""} · ${r.status} · ${r.turns ?? "?"} turns · in ${r.inputTokens ?? "?"} (cached ${r.cachedInputTokens ?? "?"}) · out ${r.outputTokens ?? "?"} · $${(r.usd ?? 0).toFixed(2)} · ${Math.round((r.durationMs ?? 0) / 60000)} min`,
    );
}

for (const briefJobId of briefs) {
  const briefJob = getJob(db, briefJobId);
  if (!briefJob || briefJob.stage !== "film_brief" || briefJob.status !== "done") throw new Error(`job ${briefJobId} is not a finished film brief`);
  const film = db.select().from(schema.jobs).where(eq(schema.jobs.idempotencyKey, `video:brief:${briefJobId}`)).get();
  const briefPayload = film?.payload?.brief as Record<string, unknown> | undefined;
  if (!briefPayload) throw new Error(`no film was built from brief job ${briefJobId} (its brief is read from that Video job)`);
  const pitchId = Number(briefJob.payload?.pitchId);
  const baseline = db.select().from(schema.videos).where(eq(schema.videos.pitchId, pitchId)).all().find((v) => v.status === "current");
  console.log(`\nBrief job #${briefJobId} (pitch #${pitchId}); current film: ${baseline ? `video #${baseline.id} from job #${baseline.jobId}` : "none"}`);
  for (const arm of arms) {
    const u = usage();
    if (u.five !== undefined && u.five >= maxFiveHour) {
      console.log(`Stopping: the 5-hour window is at ${u.five}% (limit ${maxFiveHour}%).`);
      process.exit(0);
    }
    const job = db.transaction((tx) => {
      const { job, created } = enqueueJob(tx, {
        stage: "video",
        idempotencyKey: `video:ab:${briefJobId}:${arm.label}`,
        opportunityId: briefJob.opportunityId,
        payload: { pitchId, brief: briefPayload, briefJobId, ab: arm.label, modelOverride: { harness: HARNESS, model: arm.model, effort: arm.effort, advisor: arm.advisor } },
        priority: 0,
        maxFailures: 1,
      });
      if (!created) return null;
      return claimJob(tx, job.id, workerId, HARNESS) ?? null;
    });
    if (!job) {
      console.log(`- ${arm.label}: already built (job with key video:ab:${briefJobId}:${arm.label}); skipped`);
      continue;
    }
    systemEvent(db, job.id, `A/B build of brief job #${briefJobId}: ${arm.model} (${arm.effort}), advisor ${arm.advisor} (scripts/film-ab.ts).`);
    console.log(`- ${arm.label}: job #${job.id} (${arm.model} ${arm.effort}, advisor ${arm.advisor}); usage before: 5h ${u.five ?? "?"}%, 7d ${u.seven ?? "?"}%`);
    const outcome = await executeJob({ db, runners, runsDir: runsDir() }, job.id, HARNESS, new AbortController().signal);
    if (outcome.status === "requeued" || outcome.status === "paused") {
      // Never leave it for a worker running other code and settings.
      db.update(schema.jobs).set({ status: "cancelled", lastError: `A/B build stopped: ${outcome.reason}` }).where(eq(schema.jobs.id, job.id)).run();
    }
    const after = usage();
    console.log(`  → ${outcome.status}${"reason" in outcome ? `: ${outcome.reason}` : ""}${"error" in outcome ? `: ${outcome.error}` : ""}; usage after: 5h ${after.five ?? "?"}%, 7d ${after.seven ?? "?"}%`);
    report(job);
    const made = db.select().from(schema.videos).where(eq(schema.videos.jobId, job.id)).get();
    if (made) console.log(`  film: /videos/${made.file} (video #${made.id})`);
    if (made && baseline && !makeCurrent) {
      db.update(schema.videos).set({ status: "superseded" }).where(eq(schema.videos.id, made.id)).run();
      db.update(schema.videos).set({ status: "current" }).where(eq(schema.videos.id, baseline.id)).run();
    }
  }
}
process.exit(0);
