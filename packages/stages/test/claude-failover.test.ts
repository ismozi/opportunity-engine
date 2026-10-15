import { expect, it } from "vitest";
import { eq, getHarnessState, getJob, getSettings, recordingsDir, schema, setCooldown, setSetting } from "@oe/core";
import { FakeRunner } from "@oe/runner";
import { requestScout } from "../src";
import { pipeline } from "./helpers";
import { activateClaudeProfiles, prepareClaudeProfiles } from "../../../scripts/claude-profiles";

it("fails over between the Claude ids, preserves quota through re-detection, waits when both are out, and returns to primary at reset", async () => {
  let now = new Date();
  const { db, scheduler, runners } = await pipeline({ now: () => now });
  const s = getSettings(db);
  setSetting(db, "stageOverrides", { scout: { harness: "claude-code", fallback: false } });
  activateClaudeProfiles(db, prepareClaudeProfiles(s, "/tmp/primary", "/tmp/secondary"));
  runners.clear();
  for (const id of ["claude-code", "claude-gf"]) {
    runners.set(id, new FakeRunner({ id, recordingsDir: recordingsDir(), recordings: { scout: "demo-scout", video: "demo-video" }, billing: "subscription", speed: 0,
      faults: id === "claude-code" ? [{ stage: "scout", afterEvents: 5, kind: "quota", raw: "You've hit your session limit", retryAt: "+20m", times: 1 }] : [],
    }));
  }
  await scheduler.detectAll();
  const first = requestScout(db).job;
  await scheduler.runUntilIdle({ timeoutMs: 20_000 });
  const firstRuns = db.select().from(schema.runs).where(eq(schema.runs.jobId, first.id)).all();
  expect(firstRuns.map((run) => [run.harnessId, run.status])).toEqual([["claude-code", "error"], ["claude-gf", "ok"]]);
  expect(getJob(db, first.id)?.status).toBe("done");
  const cooldown = getHarnessState(db, "claude-code")!.cooldownUntil;
  await scheduler.detectAll();
  expect(getHarnessState(db, "claude-code")!.cooldownUntil).toBe(cooldown);

  const second = requestScout(db).job;
  await scheduler.runUntilIdle({ timeoutMs: 20_000 });
  expect(db.select().from(schema.runs).where(eq(schema.runs.jobId, second.id)).all().map((run) => run.harnessId)).toEqual(["claude-gf"]);

  setCooldown(db, "claude-gf", new Date(now.getTime() + 60 * 60_000).toISOString(), "quota", "second account exhausted");
  const waiting = requestScout(db).job;
  expect(scheduler.tick()).toBe(0);
  expect(getJob(db, waiting.id)?.status).toBe("blocked_no_harness");
  now = new Date(now.getTime() + 30 * 60_000);
  await scheduler.runUntilIdle({ timeoutMs: 20_000 });
  expect(getJob(db, waiting.id)?.status).toBe("done");
  expect(db.select().from(schema.runs).where(eq(schema.runs.jobId, waiting.id)).all().map((run) => run.harnessId)).toEqual(["claude-code"]);
  db.$client.close();
});
