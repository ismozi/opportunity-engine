/**
 * Worker: polls the job queue and runs stages through the harness-agnostic runner, streaming normalized events
 * to the DB so the dashboard can show them live. All scheduling logic lives in @oe/stages (Scheduler).
 */
import { execFileSync } from "node:child_process";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import {
  configureRedaction,
  dbPath,
  getSettings,
  loadRootEnv,
  openDb,
  recordingsDir,
  recoverStaleJobs,
  runsDir,
  type DB,
  type Settings,
} from "@oe/core";
import { createRunner, killProcessTree, type AgentRunner } from "@oe/runner";
import { Scheduler, applyDemoSettings, demoFetch } from "@oe/stages";

const TICK_MS = Number(process.env.OE_TICK_MS ?? 1_000);
const DETECT_EVERY_MS = 5 * 60_000;

function log(msg: string): void {
  console.log(`[worker ${new Date().toLocaleTimeString("en-CA", { hour12: false })}] ${msg}`);
}

function buildRunners(s: Settings): Map<string, AgentRunner> {
  const runners = new Map<string, AgentRunner>();
  for (const [id, h] of Object.entries(s.harnesses)) {
    try {
      runners.set(id, createRunner({ ...h.definition, id }, { recordingsDir: recordingsDir(), parentEnv: process.env }));
    } catch (err) {
      log(`cannot build runner ${id}: ${(err as Error).message}`);
    }
  }
  return runners;
}

/** Kills agent processes left behind by a crashed worker (only if they still look like an agent CLI). */
function killOrphans(pids: number[]): void {
  for (const pid of pids) {
    try {
      const cmd = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).trim();
      if (/\b(claude|codex)\b/.test(cmd)) {
        killProcessTree(pid, "SIGTERM");
        log(`killed orphaned agent process ${pid} (${cmd.slice(0, 60)})`);
      }
    } catch {
      // process is gone
    }
  }
}

async function main(): Promise<void> {
  const envNames = loadRootEnv();
  configureRedaction(envNames);
  const demo = process.env.OE_DEMO === "1";
  const db: DB = openDb(dbPath());
  if (demo) applyDemoSettings(db, Number(process.env.OE_FAKE_SPEED ?? 1));
  log(`db ${dbPath()} · runs ${runsDir()} · ${demo ? "DEMO mode (fake harnesses, no tokens)" : "real harnesses"}`);

  const recovered = recoverStaleJobs(db);
  if (recovered.jobIds.length) log(`recovered ${recovered.jobIds.length} job(s) left running by a previous worker: ${recovered.jobIds.join(", ")}`);
  killOrphans(recovered.pids);

  let settingsKey = JSON.stringify(getSettings(db).harnesses);
  const runners = buildRunners(getSettings(db));
  const scheduler = new Scheduler({
    db,
    runners,
    runsDir: runsDir(),
    workerId: `${os.hostname()}:${process.pid}`,
    fetch: demo ? demoFetch : undefined,
    log,
  });
  await scheduler.detectAll();
  let lastDetect = Date.now();

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log(`${signal}: stopping ${scheduler.activeCount} running job(s); they will be requeued`);
    await scheduler.stop();
    db.$client.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  log("ready");
  while (!stopping) {
    try {
      // Harness definitions edited in the dashboard (model, command, error patterns…) take effect for new runs.
      const s = getSettings(db);
      const key = JSON.stringify(s.harnesses);
      if (key !== settingsKey) {
        settingsKey = key;
        const fresh = buildRunners(s);
        runners.clear();
        for (const [id, r] of fresh) runners.set(id, r);
        log("harness settings changed: runners rebuilt");
        await scheduler.detectAll();
        lastDetect = Date.now();
      }
      if (Date.now() - lastDetect > DETECT_EVERY_MS) {
        lastDetect = Date.now();
        await scheduler.detectAll();
      }
      scheduler.tick();
    } catch (err) {
      log(`tick error: ${(err as Error).stack ?? String(err)}`);
    }
    await sleep(TICK_MS);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
