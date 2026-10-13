import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  configureRedaction,
  eq,
  getHarnessState,
  getJob,
  getSettings,
  listEvents,
  listNotifications,
  listOpportunities,
  recordingsDir,
  schema,
  setCooldown,
  setKillSwitch,
  setSetting,
  transitionsFor,
  updateHarnessSettings,
  type DB,
} from "@oe/core";
import { parallelRunNote, requestScout, requestScouts, requestTestConnection, scoutStage } from "../src";
import { pipeline } from "./helpers";

const A = "Offline chord transposer for volunteer church musicians";
const B = "Accessible PDF form converter for small nonprofits";
const C = "Palm OS memo exporter for long-time PDA users";
const D = "Board-game rulebook translator for indie publishers";
const E = "Weebly site migration assistant";

const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).all();
const eventsText = (db: DB, jobId: number) => listEvents(db, jobId, 0, 10_000).map((e) => e.text).join("\n");
const byTitle = (db: DB) => Object.fromEntries(listOpportunities(db).map((o) => [o.title, o]));

describe("parallel Scout runs", () => {
  it("starts N runs side by side up to the worker's limits; later runs dedupe against earlier ones", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "worker", { ...getSettings(db).worker, concurrency: 3, perHarnessConcurrency: 1 });
    const jobs = requestScouts(db, 3);
    expect(jobs).toHaveLength(3);
    expect(new Set(jobs.map((j) => j.id)).size).toBe(3);
    // Two harnesses, one job each: two Scouts start at once, the third waits for a free harness.
    expect(scheduler.tick()).toBe(2);
    expect(new Set(scheduler.activeJobs().map((a) => a.harnessId))).toEqual(new Set(["fake", "fake-b"]));
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    for (const j of jobs) expect(getJob(db, j.id)!.status).toBe("done");
    // The same recording three times: the repeats are stored as rule-killed duplicates of the first copies (the
    // kill-list idea is killed for that before any duplicate check).
    const opps = listOpportunities(db);
    expect(opps).toHaveLength(15);
    expect(opps.filter((o) => o.duplicateOf !== null)).toHaveLength(8);
    expect(() => requestScouts(db, 0)).toThrow();
    expect(() => requestScouts(db, 11)).toThrow();
  });

  it("gives each run of a batch its own mechanism families to start from", () => {
    expect(parallelRunNote({ trigger: "manual" })).toBe("");
    expect(parallelRunNote({ batch: { index: 1, of: 1 } })).toBe("");
    const notes = [1, 2, 3].map((index) => parallelRunNote({ batch: { index, of: 3 } }));
    for (const n of notes) expect(n).toMatch(/^- This is one of 3 research runs/);
    const families = notes.map((n) => n.match(/families: (.*)\. Leave/)![1]!.split(", "));
    expect(families.flat().length).toBe(new Set(families.flat()).size);
  });
});

describe("Scout → checked research → films on fake harnesses", () => {
  it("yields ≥3 opportunities, each verified with dated sources, killed with a reason, or left for you to decide, with costs per harness", async () => {
    const { db, scheduler } = await pipeline();
    const { job } = requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });

    expect(getJob(db, job.id)).toMatchObject({ status: "done" });
    const opps = byTitle(db);
    expect(Object.keys(opps)).toHaveLength(5);
    expect(opps[A]).toMatchObject({ state: "VERIFIED", crossCheck: null });
    // D: weak but not fatal, so its corrected scores decide. Its wedge doesn't hold (LayoutLingo already keeps the
    // layout), so the gap gate drops it whatever the overall (a judgment kill, revivable).
    expect(opps[D]).toMatchObject({ state: "KILLED", crossCheck: null, overallScore: 2.7 });
    expect(opps[D]!.killReason).toMatch(/^No wedge: LayoutLingo already keeps the layout .* \(competition gap 1, needs 3; overall 2\.7\)\.$/);
    expect(listNotifications(db).some((n) => n.title.startsWith("Your call"))).toBe(false);
    expect(opps[B]!.state).toBe("KILLED");
    expect(opps[B]!.killReason).toMatch(/^Evidence rule: 0 verified sources/);
    // C: killed on a reason backed by a quote from a page it reported; the soft worry stayed a concern.
    expect(opps[C]!.killReason).toMatch(/^No wedge: PalmConvert/);
    expect((opps[C]!.verification as { concerns: string[] }).concerns).toEqual(["The audience may be too small to reach revenue within 90 days."]);
    expect(opps[E]!.killReason).toBe('On the kill list ("Weebly migration")');

    // Verified opportunities have ≥2 verified, dated sources; D's corrected date is stored.
    for (const title of [A, D]) {
      const srcs = db.select().from(schema.sources).where(eq(schema.sources.opportunityId, opps[title]!.id)).all();
      expect(srcs.filter((s) => s.verified).length).toBeGreaterThanOrEqual(2);
      expect(srcs.every((s) => s.agentPublishedAt && s.httpStatus === 200)).toBe(true);
    }

    // Every transition carries an actor and a reason.
    for (const o of Object.values(opps)) {
      for (const t of transitionsFor(db, o.id)) {
        expect(t.actor).toBeTruthy();
        expect(t.reason).toBeTruthy();
      }
    }
    expect(transitionsFor(db, opps[B]!.id).at(-1)).toMatchObject({ toState: "KILLED", actorType: "system", actor: "system:evidence-rule" });
    expect(transitionsFor(db, opps[A]!.id).at(-1)).toMatchObject({ toState: "VERIFIED", actorType: "agent", actor: "fake/fake-model-a" });

    // Scout researches and checks in one run; costs and tokens are still recorded.
    const runs = db.select().from(schema.runs).all();
    expect(runs.filter((r) => r.stage === "scout").map((r) => r.harnessId)).toEqual(["fake"]);
    expect(runs.filter((r) => r.stage === "verify")).toEqual([]);
    for (const r of runs) {
      expect(r).toMatchObject({ status: "ok", outputValid: true });
      expect(r.usd).toBeGreaterThan(0);
      expect(r.inputTokens).toBeGreaterThan(0);
      expect(r.durationMs).not.toBeNull();
      expect(r.promptVersion).toMatch(/^(scout|verify|pitch|video)@[0-9a-f]{12}$/);
      expect(r.model).toMatch(/^fake-model-/);
    }
    // The prompt text of every version used is kept.
    expect(db.select().from(schema.promptVersions).all().map((p) => p.name).sort()).toEqual(["scout", "video"]);

    expect(db.select().from(schema.pitches).all()).toEqual([]);
    const filmed = new Set(db.select().from(schema.videos).all().map((v) => v.opportunityId));
    expect(filmed.has(opps[A]!.id)).toBe(true);
    expect([B, C, D, E].some((t) => filmed.has(opps[t]!.id))).toBe(false);
  });

  it("is idempotent: applying the same scout output twice creates nothing new", async () => {
    const { db, scheduler } = await pipeline();
    const { job } = requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const output = JSON.parse(readFileSync(runsOf(db, job.id)[0]!.outputPath, "utf8"));
    const again = db.transaction((tx) =>
      scoutStage.apply(tx, { db, job: getJob(db, job.id)!, settings: getSettings(db), now: new Date(), today: "2026-09-30" }, scoutStage.schema.parse(output), { runId: 1, harnessId: "fake", model: "m" }),
    );
    expect(again).toMatchObject({ skipped: "already applied" });
    expect(listOpportunities(db)).toHaveLength(5);
  });
});

describe("failover (SPEC 4.5)", () => {
  it("a quota error mid-run cools the harness down and the job completes on the next one", async () => {
    const raw = "You've hit your session limit · resets 6pm (America/Vancouver)";
    const { db, scheduler } = await pipeline({ faults: { fake: [{ stage: "scout", afterEvents: 5, kind: "quota", raw, retryAt: "+20m" }] } });
    const { job } = requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });

    const runs = runsOf(db, job.id);
    expect(runs.map((r) => [r.harnessId, r.status, r.errorKind])).toEqual([
      ["fake", "error", "quota"],
      ["fake-b", "ok", null],
    ]);
    expect(getJob(db, job.id)).toMatchObject({ status: "done", failures: 0 });
    const state = getHarnessState(db, "fake")!;
    expect(state.cooldownKind).toBe("quota");
    expect(Date.parse(state.cooldownUntil!) - Date.now()).toBeGreaterThan(18 * 60_000);
    expect(eventsText(db, job.id)).toMatch(/fake hit a quota error → cooling down until/);

    // The replacement Scout checks its own research; no cross-model review is requested.
    const opps = byTitle(db);
    expect(opps[A]).toMatchObject({ state: "VERIFIED", crossCheck: null });
    expect(transitionsFor(db, opps[A]!.id).at(-1)!.reason).toMatch(/waiting for your review/);
  });

  it("invalid output gets one repair run on the same harness", async () => {
    const { db, scheduler } = await pipeline({ recordings: { fake: { scout: ["demo-scout-invalid", "demo-scout"], verify: "demo-verify" } } });
    const { job } = requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(runsOf(db, job.id).map((r) => [r.harnessId, r.isRepair, r.status])).toEqual([
      ["fake", false, "invalid_output"],
      ["fake", true, "ok"],
    ]);
    expect(runsOf(db, job.id)[1]!.promptVersion).toMatch(/^scout-repair@/);
    expect(getJob(db, job.id)!.status).toBe("done");
  });

  it("keeps other stages' repairs offline and structural", async () => {
    const { db, scheduler, runners } = await pipeline({ recordings: { fake: { test_connection: ["demo-scout-invalid", "demo-test-connection"] } } });
    const run = vi.spyOn(runners.get("fake")!, "run");
    const { job } = requestTestConnection(db, "fake");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.status).toBe("done");
    expect(runsOf(db, job.id)[1]!.promptVersion).toMatch(/^repair@/);
    expect(run.mock.calls[1]![0].policy).toMatchObject({ web: "none", network: "none" });
    expect(run.mock.calls[1]![0].prompt).toContain("Keep the content and facts unchanged");
  });

  it("still-invalid output after the repair fails over to the next harness", async () => {
    const { db, scheduler } = await pipeline({ recordings: { fake: { scout: ["demo-scout-invalid"], verify: "demo-verify" } } });
    const { job } = requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(runsOf(db, job.id).map((r) => [r.harnessId, r.isRepair, r.status])).toEqual([
      ["fake", false, "invalid_output"],
      ["fake", true, "invalid_output"],
      ["fake-b", false, "ok"],
    ]);
    expect(getJob(db, job.id)).toMatchObject({ status: "done", failures: 1 });
  });

  it("jobs wait in blocked_no_harness, you get notified, and they resume when a harness frees up", async () => {
    let now = new Date();
    const { db, scheduler } = await pipeline({ now: () => now });
    setCooldown(db, "fake", new Date(now.getTime() + 10 * 60_000).toISOString(), "quota", "session limit");
    const soon = new Date(now.getTime() + 5 * 60_000).toISOString();
    setCooldown(db, "fake-b", soon, "rate_limit", "429");
    const { job } = requestScout(db);
    scheduler.tick();
    expect(getJob(db, job.id)).toMatchObject({ status: "blocked_no_harness", availableAt: soon });
    expect(listNotifications(db)[0]).toMatchObject({ kind: "all_cooling_down", link: `/jobs/${job.id}` });

    now = new Date(now.getTime() + 6 * 60_000);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.status).toBe("done");
    expect(runsOf(db, job.id)[0]!.harnessId).toBe("fake-b");
  });

  it("gives up after the configured number of failures", async () => {
    const crash = { kind: "crash" as const, afterEvents: 1, raw: "segfault", times: 99 };
    const { db, scheduler } = await pipeline({ faults: { fake: [crash], "fake-b": [crash] } });
    const { job } = requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)).toMatchObject({ status: "failed", failures: 3 });
    expect(runsOf(db, job.id).map((r) => r.harnessId)).toEqual(["fake", "fake-b", "fake"]);
  });
});

describe("human controls", () => {
  it("disabling the running harness mid-run requeues the job, which completes on the next harness", async () => {
    const { db, scheduler } = await pipeline({ speed: 0.05 });
    const { job } = requestScout(db);
    scheduler.tick();
    await sleep(250);
    expect(getJob(db, job.id)).toMatchObject({ status: "running", currentHarness: "fake" });
    updateHarnessSettings(db, "fake", { enabled: false });
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });

    expect(runsOf(db, job.id).map((r) => [r.harnessId, r.status])).toEqual([
      ["fake", "aborted"],
      ["fake-b", "ok"],
    ]);
    expect(getJob(db, job.id)).toMatchObject({ status: "done", failures: 0 });
    expect(eventsText(db, job.id)).toMatch(/fake was disabled in the dashboard: run stopped, job requeued/);
    expect(listOpportunities(db)).toHaveLength(5);
  });

  it("the kill switch pauses everything and resumes when released", async () => {
    const { db, scheduler } = await pipeline({ speed: 0.05 });
    const { job } = requestScout(db);
    scheduler.tick();
    await sleep(200);
    setKillSwitch(db, true, "test");
    scheduler.tick();
    await scheduler.drain();
    expect(getJob(db, job.id)!.status).toBe("paused");
    expect(runsOf(db, job.id)[0]!.status).toBe("aborted");
    scheduler.tick();
    expect(getJob(db, job.id)!.status).toBe("paused");

    setKillSwitch(db, false);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(getJob(db, job.id)!.status).toBe("done");
  });

  it("test connection runs on the pinned harness and clears its cooldown", async () => {
    const { db, scheduler } = await pipeline();
    setCooldown(db, "fake", new Date(Date.now() + 3600_000).toISOString(), "quota", "limit");
    const { job } = requestTestConnection(db, "fake");
    await scheduler.runUntilIdle({ timeoutMs: 10_000 });
    expect(getJob(db, job.id)).toMatchObject({ status: "done", result: { ok: true, harness: "fake" } });
    expect(getHarnessState(db, "fake")!.cooldownUntil).toBeNull();
  });
});

describe("secrets (guardrail 10)", () => {
  it("never reach prompts, and are redacted from everything stored", async () => {
    const secret = "tok-supersecret-9f8e7d6c5b4a";
    process.env.DEPLOY_API_TOKEN = secret;
    configureRedaction();
    try {
      // A recording whose agent output echoes the secret (as if it leaked through a web page).
      const dir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
      const base = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-test-connection.json"), "utf8"));
      base.events.unshift({ delayMs: 0, event: { type: "message", text: `found token ${secret} in a page` } });
      writeFileSync(path.join(dir, "leaky.json"), JSON.stringify(base));
      for (const f of ["demo-scout", "demo-verify"]) writeFileSync(path.join(dir, `${f}.json`), readFileSync(path.join(recordingsDir(), `${f}.json`)));

      const { db, scheduler, runners } = await pipeline({ recordingsDir: dir, recordings: { fake: { test_connection: "leaky", scout: "demo-scout", verify: "demo-verify" } } });
      const prompts: string[] = [];
      const fake = runners.get("fake")!;
      const original = fake.run.bind(fake);
      fake.run = (req) => {
        prompts.push(req.prompt);
        return original(req);
      };
      setSetting(db, "harnessPriority", ["fake"]);
      requestTestConnection(db, "fake");
      requestScout(db);
      await scheduler.runUntilIdle({ timeoutMs: 20_000 });

      expect(prompts.length).toBeGreaterThan(1);
      for (const p of prompts) expect(p).not.toContain(secret);
      const dump = JSON.stringify([
        db.select().from(schema.events).all(),
        db.select().from(schema.runs).all(),
        db.select().from(schema.jobs).all(),
        db.select().from(schema.opportunities).all(),
      ]);
      expect(dump).not.toContain(secret);
      expect(dump).toContain("[REDACTED:DEPLOY_API_TOKEN]");
    } finally {
      delete process.env.DEPLOY_API_TOKEN;
      configureRedaction();
    }
  });
});

describe("model and reasoning selection (per harness + per stage)", () => {
  it("uses the Scout model override for the whole research job and ignores retired Verify settings", async () => {
    const { db, scheduler, runners } = await pipeline();
    const seen: Array<{ stage: string; model?: string; effort?: string; advisor?: string }> = [];
    for (const r of runners.values()) {
      const original = r.run.bind(r);
      r.run = (req) => {
        seen.push({ stage: req.stage, model: req.model, effort: req.effort, advisor: req.advisor });
        return original(req);
      };
    }
    const harnesses = getSettings(db).harnesses;
    for (const id of ["fake", "fake-b"]) {
      harnesses[id] = {
        ...harnesses[id]!,
        definition: { ...harnesses[id]!.definition, model: "fake-model-default", effort: "low", advisor: "fake-advisor" },
        stageModels: { scout: { model: "fake-model-scout", effort: "high", advisor: "off" }, verify: { model: "unused-verify", effort: "low" } },
      };
    }
    setSetting(db, "harnesses", harnesses);
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(seen.find((x) => x.stage === "scout")).toMatchObject({ model: "fake-model-scout", effort: "high", advisor: "off" });
    expect(seen.filter((x) => x.stage === "verify")).toEqual([]);
    const runs = db.select().from(schema.runs).all();
    expect(runs.find((r) => r.stage === "scout")).toMatchObject({ model: "fake-model-scout", effort: "high" });
    expect(runs.filter((r) => r.stage === "verify")).toEqual([]);
    // The human supplies the second opinion.
    expect(listOpportunities(db).filter((o) => o.state === "VERIFIED" && !o.seeded).every((o) => o.crossCheck === null)).toBe(true);
  });
});
