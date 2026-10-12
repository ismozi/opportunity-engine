/**
 * pnpm demo:m1 — scripted M1 acceptance demo. No tokens, no network: two fake harnesses replay recorded runs.
 *
 * Scenario A: Run scout → the first harness hits a quota error mid-run → it cools down and the job completes on the
 *             second harness → Scout research is checked → ≥3 opportunities, each verified with dated sources or killed.
 * Scenario B: Run scout → the first harness is disabled mid-run (as from the dashboard) → the job completes on the
 *             second harness.
 * Prints the live log, the board, per-harness usage, and PASS/FAIL per criterion. Exit code 1 on any failure.
 */
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  demoHarnesses,
  getHarnessState,
  getJob,
  listEvents,
  listOpportunities,
  openDb,
  recordingsDir,
  schema,
  seedOpportunity,
  getSettings,
  setSetting,
  sourcesFor,
  transitionsFor,
  updateHarnessSettings,
  usageToday,
  type DB,
} from "@oe/core";
import { FakeRunner, type AgentRunner, type FakeFault } from "@oe/runner";
import { Scheduler, demoFetch, requestScout } from "@oe/stages";

const SPEED = Number(process.env.OE_DEMO_SPEED ?? 0.02); // 0.02 = 50× faster than the recorded pacing
const tty = process.stdout.isTTY;
const c = (code: string, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s: string) => c("2", s);
const bold = (s: string) => c("1", s);
const green = (s: string) => c("32", s);
const red = (s: string) => c("31", s);
const yellow = (s: string) => c("33", s);

const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

async function setup(label: string, faults: Partial<Record<"fake" | "fake-b", FakeFault[]>> = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `oe-demo-${label}-`));
  const db = openDb(path.join(dir, "demo.sqlite"));
  setSetting(db, "harnessPriority", ["fake", "fake-b"]);
  setSetting(db, "harnesses", demoHarnesses(SPEED));
  // M1 exercises checked Scout research; films are covered by demo:reels.
  setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
  seedOpportunity(db);
  const recordings = { scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", test_connection: "demo-test-connection" };
  const runners = new Map<string, AgentRunner>(
    (["fake", "fake-b"] as const).map((id) => [
      id,
      new FakeRunner({ id, recordingsDir: recordingsDir(), recordings, speed: SPEED, faults: faults[id], model: `fake-model-${id === "fake" ? "a" : "b"}`, billing: "api" }),
    ]),
  );
  const scheduler = new Scheduler({ db, runners, runsDir: path.join(dir, "runs"), workerId: `demo-${label}`, fetch: demoFetch, heartbeatMs: 200 });
  await scheduler.detectAll();
  return { db, scheduler };
}

/** Prints new events for every job as they are written (the terminal version of the dashboard's live log). */
function tailer(db: DB) {
  const seen = new Map<number, number>();
  const harnessOfRun = new Map<number, string>();
  return () => {
    for (const r of db.select().from(schema.runs).all()) harnessOfRun.set(r.id, r.harnessId);
    for (const job of db.select().from(schema.jobs).all()) {
      for (const e of listEvents(db, job.id, seen.get(job.id) ?? 0)) {
        seen.set(job.id, e.id);
        if (e.type === "usage" || e.type === "meta" || e.type === "result") continue;
        const who = e.runId ? (harnessOfRun.get(e.runId) ?? "?") : "engine";
        const text = e.text.split("\n")[0]!.slice(0, 150);
        const line = `  ${dim(new Date(e.ts).toLocaleTimeString("en-CA", { hour12: false }))} ${dim(`#${job.id} ${job.stage}`.padEnd(12))} ${who.padEnd(7)} ${text}`;
        console.log(e.level === "error" ? red(line) : e.level === "warn" ? yellow(line) : e.type === "system" ? bold(line) : line);
      }
    }
  };
}

function printBoard(db: DB): void {
  console.log(`\n${bold("Board")}`);
  for (const o of listOpportunities(db).reverse()) {
    const verified = sourcesFor(db, o.id).filter((s) => s.verified).length;
    const yourCall = o.state === "DISCOVERED" && !!o.verification;
    const note =
      o.state === "KILLED"
        ? red(`— ${o.killReason}`)
        : o.seeded
          ? dim("(seed)")
          : yourCall
            ? yellow(`— your call: ${(o.verification as { review?: string[] }).review?.[0] ?? "Verify left it for you"}`)
            : green(`— ${verified} verified dated sources${o.crossCheck === false ? ", no cross-check" : ""}`);
    console.log(`  ${o.state.padEnd(10)} ★${(o.overallScore?.toFixed(1) ?? "—").padEnd(4)} ${o.title} ${note}`);
  }
}

function printUsage(db: DB): void {
  console.log(`\n${bold("Per-harness usage")}`);
  for (const id of ["fake", "fake-b"]) {
    const u = usageToday(db, id);
    const state = getHarnessState(db, id);
    const cooling = state?.cooldownUntil ? yellow(` cooling down until ${state.cooldownUntil} (${state.cooldownKind})`) : "";
    console.log(`  ${id.padEnd(7)} runs ${u.runs} · tokens ${(u.inputTokens + u.outputTokens).toLocaleString("en-US")} · $${u.usdReal.toFixed(3)} · ${(u.minutes * 60).toFixed(1)}s${cooling}`);
  }
}

async function scenarioA(): Promise<void> {
  console.log(bold("\n━━ Scenario A: Run scout; the first harness hits a quota error mid-run ━━"));
  const quota: FakeFault = { stage: "scout", afterEvents: 6, kind: "quota", raw: "You've hit your session limit · resets 6pm (America/Vancouver)", retryAt: "+20m" };
  const { db, scheduler } = await setup("a", { fake: [quota] });
  const tail = tailer(db);
  const { job } = requestScout(db, "manual");
  await scheduler.runUntilIdle({ timeoutMs: 120_000, onTick: tail, pollMs: 50 });
  tail();

  const runs = db.select().from(schema.runs).all();
  const scoutRuns = runs.filter((r) => r.jobId === job.id);
  const cooldown = getHarnessState(db, "fake");
  check("Run scout completes", getJob(db, job.id)?.status === "done", `scout job #${job.id}: ${getJob(db, job.id)?.status}`);
  check(
    "Quota error → first harness cools down → job completes on the second",
    scoutRuns[0]?.harnessId === "fake" && scoutRuns[0]?.errorKind === "quota" && scoutRuns.at(-1)?.harnessId === "fake-b" && scoutRuns.at(-1)?.status === "ok" && !!cooldown?.cooldownUntil,
    `runs: ${scoutRuns.map((r) => `${r.harnessId}:${r.status}${r.errorKind ? `/${r.errorKind}` : ""}`).join(" → ")}; fake cooling until ${cooldown?.cooldownUntil}`,
  );

  const scouted = listOpportunities(db).filter((o) => o.scoutJobId === job.id);
  const datedSources = (id: number) => sourcesFor(db, id).filter((s) => s.verified && s.agentPublishedAt).length >= 2;
  const yourCall = (o: (typeof scouted)[number]) => o.state === "DISCOVERED" && !!o.verification;
  const decided = scouted.filter((o) => {
    if (o.state === "KILLED") return !!o.killReason;
    if (o.state === "VERIFIED" || yourCall(o)) return datedSources(o.id);
    return false;
  });
  check(
    "≥3 opportunities, each verified with dated sources, explicitly killed, or left for your call",
    scouted.length >= 3 && decided.length === scouted.length,
    `${scouted.length} scouted: ${scouted.filter((o) => o.state === "VERIFIED").length} verified, ${scouted.filter(yourCall).length} for your call, ${scouted.filter((o) => o.state === "KILLED").length} killed, ${scouted.length - decided.length} undecided`,
  );
  check(
    "Every transition logged with actor and reason",
    scouted.every((o) => transitionsFor(db, o.id).every((t) => t.actor && t.reason)),
    `${scouted.reduce((n, o) => n + transitionsFor(db, o.id).length, 0)} transitions`,
  );
  check(
    "Cost, tokens and time recorded per harness",
    runs.length > 0 && runs.every((r) => r.durationMs != null && r.promptVersion && (r.usd != null || r.inputTokens != null)),
    `${runs.length} runs, each with harness, model, prompt version, duration and USD/tokens`,
  );
  check("No independent Verify agent runs", runs.every((r) => r.stage !== "verify"), "Scout checks its own research; the human is the second opinion");
  printBoard(db);
  printUsage(db);
}

async function scenarioB(): Promise<void> {
  console.log(bold("\n━━ Scenario B: Run scout; disable the first harness mid-run ━━"));
  const { db, scheduler } = await setup("b");
  const tail = tailer(db);
  const { job } = requestScout(db, "manual");
  scheduler.tick();
  // Wait until the scout run on the first harness is visibly in progress, then disable it (dashboard action).
  for (let i = 0; i < 200 && db.select().from(schema.events).all().filter((e) => e.jobId === job.id && e.type === "tool").length < 3; i++) {
    await sleep(20);
    tail();
  }
  console.log(yellow("  >>> Disabling 'fake' from the dashboard while the scout is running"));
  updateHarnessSettings(db, "fake", { enabled: false });
  await scheduler.runUntilIdle({ timeoutMs: 120_000, onTick: tail, pollMs: 50 });
  tail();
  const scoutRuns = db.select().from(schema.runs).all().filter((r) => r.jobId === job.id);
  check(
    "Disabling the running harness mid-run → job completes on the second",
    getJob(db, job.id)?.status === "done" && scoutRuns[0]?.harnessId === "fake" && scoutRuns[0]?.status === "aborted" && scoutRuns.at(-1)?.harnessId === "fake-b",
    `runs: ${scoutRuns.map((r) => `${r.harnessId}:${r.status}`).join(" → ")}`,
  );
}

await scenarioA();
await scenarioB();

console.log(`\n${bold("M1 acceptance checks")}`);
for (const ch of checks) console.log(`  ${ch.ok ? green("PASS") : red("FAIL")}  ${ch.name}\n        ${dim(ch.detail)}`);
const failed = checks.filter((ch) => !ch.ok).length;
console.log(failed ? red(`\n${failed} check(s) failed`) : green(`\nAll ${checks.length} checks passed`));
console.log(dim("The same flow in the UI: pnpm dev:demo → http://127.0.0.1:3000 → Run scout → Disable fake."));
process.exit(failed ? 1 : 0);
