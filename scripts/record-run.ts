/**
 * pnpm record:run <name> <jobId> [jobId…]
 * Exports real job(s) as a fake-adapter recording (fixtures/recordings/<name>.json) so CI can replay a real run
 * without spending tokens. One job → `output`; several jobs (e.g. all Verify jobs of a scout) → `outputsByKey`,
 * keyed by opportunity title (the fake adapter picks the output whose key appears in the prompt).
 * Events are taken from the DB (already redacted). Pass OE_DB_PATH to read a DB other than data/oe.sqlite.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RecordingSchema } from "@oe/runner";
import { dbPath, eq, getJob, getOpportunity, listEvents, loadRootEnv, openDb, recordingsDir, schema } from "@oe/core";

loadRootEnv();
const [name, ...ids] = process.argv.slice(2);
if (!name || ids.length === 0 || !/^[a-z0-9-]+$/.test(name)) {
  console.error("usage: pnpm record:run <name: a-z0-9-> <jobId> [jobId…]");
  process.exit(1);
}
const db = openDb(dbPath());
const jobIds = ids.map(Number);

function lastGoodRun(jobId: number) {
  return db
    .select()
    .from(schema.runs)
    .where(eq(schema.runs.jobId, jobId))
    .all()
    .filter((r) => r.outputValid && existsSync(r.outputPath))
    .at(-1);
}

const first = getJob(db, jobIds[0]!);
if (!first) throw new Error(`job ${jobIds[0]} not found`);
const run = lastGoodRun(first.id);
if (!run) throw new Error(`job ${first.id} has no run with a valid output file`);

// Replay only the successful run's agent events, keeping their real pacing (capped at 3 s between events).
const events = listEvents(db, first.id, 0, 100_000).filter((e) => e.runId === run.id && ["message", "tool", "usage"].includes(e.type));
let prev = Date.parse(events[0]?.ts ?? run.startedAt);
const recordedEvents = events.map((e) => {
  const t = Date.parse(e.ts);
  const delayMs = Math.min(3_000, Math.max(0, t - prev));
  prev = t;
  return { delayMs, event: e.data };
});

const body: Record<string, unknown> = {
  version: 1,
  source: `recorded from job ${jobIds.join(", ")} (${run.harnessId} ${run.harnessVersion ?? ""} ${run.model ?? ""}) on ${new Date().toISOString().slice(0, 10)}`,
  stage: first.stage,
  model: run.model ?? "recorded-model",
  events: recordedEvents,
};
if (jobIds.length === 1) {
  body.output = JSON.parse(readFileSync(run.outputPath, "utf8"));
} else {
  const byKey: Record<string, unknown> = {};
  for (const id of jobIds) {
    const job = getJob(db, id);
    const good = job && lastGoodRun(id);
    const opp = job?.opportunityId ? getOpportunity(db, job.opportunityId) : undefined;
    if (!good || !opp) {
      console.warn(`skipping job ${id}: no valid output or no opportunity`);
      continue;
    }
    byKey[opp.title] = JSON.parse(readFileSync(good.outputPath, "utf8"));
  }
  body.outputsByKey = byKey;
}

RecordingSchema.parse(body);
const file = path.join(recordingsDir(), `${name}.json`);
writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
console.log(`wrote ${path.relative(process.cwd(), file)} (${recordedEvents.length} events). Use it via a fake harness: fake.recordings.${first.stage} = "${name}"`);
