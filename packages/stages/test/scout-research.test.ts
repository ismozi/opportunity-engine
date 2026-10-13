import { copyFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { enqueueJob, eq, getJob, getSettings, listJobs, listOpportunities, recordingsDir, schema, scoutRejections, setSetting, sourcesFor, ResearchedScoutOutputSchema, type ResearchedScoutOutput } from "@oe/core";
import { requestScout, requestVerify, retryJob } from "../src";
import { pipeline, stubFetch } from "./helpers";

type Recording = { output: ResearchedScoutOutput };
function recording(change: (output: ResearchedScoutOutput) => void) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oe-research-"));
  for (const f of readdirSync(recordingsDir()).filter((f) => f.endsWith(".json"))) copyFileSync(path.join(recordingsDir(), f), path.join(dir, f));
  const r = JSON.parse(readFileSync(path.join(dir, "demo-scout.json"), "utf8")) as Recording;
  change(r.output);
  writeFileSync(path.join(dir, "changed.json"), JSON.stringify(r));
  return dir;
}
async function researched(change: (output: ResearchedScoutOutput) => void, fetch = stubFetch) {
  const p = await pipeline({ recordingsDir: recording(change), fetch, recordings: { fake: { scout: "changed" }, "fake-b": { scout: "changed" } } });
  setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
  const { job } = requestScout(p.db);
  await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
  return { ...p, job, idea: () => listOpportunities(p.db).find((o) => o.title.startsWith("Offline chord"))! };
}

describe("Scout owns the full research; the human owns the second opinion", () => {
  it.each([1, 2])("accepts %i checked survivors without padding or repair", async (count) => {
    const { db, job } = await researched((o) => {
      o.candidates = o.candidates.slice(0, count);
      for (const c of o.candidates) { c.lens = "need"; c.product_shape = "app_addon"; }
    });
    expect(getJob(db, job.id)).toMatchObject({ status: "done", attempts: 1, failures: 0 });
    expect(listOpportunities(db)).toHaveLength(count);
    expect(db.select().from(schema.runs).all()).toHaveLength(1);
  });

  it("skips the repair of an honest empty batch; the next attempt starts fresh with every rejected idea", async () => {
    const dir = recording((o) => { o.candidates = []; o.shortlist.forEach((s) => { s.status = "killed"; s.reason = "No checked evidence for a surviving wedge."; }); });
    const p = await pipeline({ recordingsDir: dir, recordings: { fake: { scout: "changed" }, "fake-b": { scout: "demo-scout" } } });
    setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
    const runs = [vi.spyOn(p.runners.get("fake")!, "run"), vi.spyOn(p.runners.get("fake-b")!, "run")];
    const { job } = requestScout(p.db);
    await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(p.db, job.id)).toMatchObject({ status: "done", attempts: 2, failures: 1 });
    expect(p.db.select().from(schema.runs).all().map((r) => [r.isRepair, r.status, r.promptVersion.split("@")[0]])).toEqual([[false, "invalid_output", "scout"], [false, "ok", "scout"]]);
    const [first] = runs[0]!.mock.calls.map(([req]) => req);
    const [second] = runs[1]!.mock.calls.map(([req]) => req);
    expect(first!.prompt).toMatch(/already researched and rejected[^\n]*\n {2}\(none yet\)/);
    expect(second!.prompt).toContain("  - Etsy AI wall art [");
    expect(second!.prompt).toContain("Offline chord transposer for volunteer church musicians [");
    expect(second!.prompt).toContain("No checked evidence for a surviving wedge.");
    expect((getJob(p.db, job.id)!.payload!.rejected as unknown[]).length).toBe(12);
    // The next Scout remembers them too, except the ideas that became opportunities (already in its prior list).
    const later = scoutRejections(p.db).map((r) => r.title);
    expect(later).toContain("Etsy AI wall art");
    expect(later).not.toContain("Offline chord transposer for volunteer church musicians");
  });

  it("continues research in a repair with web access, original context and unchanged limits", async () => {
    const dir = recording((o) => { o.candidates[0]!.research.sources.pop(); });
    const p = await pipeline({ recordingsDir: dir, recordings: { fake: { scout: ["changed", "demo-scout"] } } });
    setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
    const run = vi.spyOn(p.runners.get("fake")!, "run");
    const { job } = requestScout(p.db);
    await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(p.db, job.id)).toMatchObject({ status: "done", attempts: 1, failures: 0 });
    const [first, repair] = run.mock.calls.map(([req]) => req);
    expect(repair!.policy).toEqual(first!.policy);
    expect(repair!.policy).toMatchObject({ web: "search_and_fetch", network: "web_only", shell: false, credentials: [], writePaths: ["output.json"] });
    expect(repair!.limits).toEqual(first!.limits);
    expect(repair!.workdir).toBe(first!.workdir);
    const task = first!.prompt.replace(/\n[^\n]*Write exactly one JSON file[\s\S]*$/, "");
    const [before, after] = task.split(/\n {2}\(none yet\)\n(?=- Mechanism families)/);
    expect(after).toBeDefined();
    expect(repair!.prompt).toContain(before);
    expect(repair!.prompt).toContain(after);
    // The first attempt's rejected shortlist is already in the continuation's task context.
    expect(repair!.prompt).toContain("  - Etsy AI wall art [");
    expect(repair!.prompt).toContain("continue searching for replacements");
    expect(repair!.prompt).not.toContain("{task_prompt}");
    expect(p.db.select().from(schema.runs).all().map((r) => r.promptVersion)).toEqual([expect.stringMatching(/^scout@/), expect.stringMatching(/^scout-repair@/)]);
  });

  it("still fails empty batches after the bounded attempts and creates no fake survivors", async () => {
    const { db, job } = await researched((o) => { o.candidates = []; });
    expect(getJob(db, job.id)).toMatchObject({ status: "failed", attempts: 3, failures: 3 });
    expect(getJob(db, job.id)!.lastError).toMatch(/^No survivors: Scout researched and rejected 7 ideas/);
    expect(listOpportunities(db)).toEqual([]);
    expect(listJobs(db).map((j) => j.stage)).toEqual(["scout"]);
    expect(db.select().from(schema.runs).all().map((r) => r.isRepair)).toEqual([false, false, false]);
  });

  it("repairs an empty batch with no rejected shortlist, which is a mistake rather than an answer", async () => {
    const { db, job } = await researched((o) => { o.candidates = []; o.shortlist = []; });
    expect(getJob(db, job.id)!.status).toBe("failed");
    expect(db.select().from(schema.runs).all().map((r) => r.isRepair)).toEqual([false, true, false, true, false, true]);
  });

  it("uses checked publication dates and claim support, not Scout's initial citations", async () => {
    const { db, idea } = await researched((o) => {
      const c = o.candidates[0]!;
      c.research.sources[0]!.actual_published_at = "2020-01-01";
      c.research.sources[1]!.supports_claim = false;
    });
    expect(idea()).toMatchObject({ state: "KILLED", crossCheck: null });
    expect(idea().killReason).toMatch(/Evidence rule: 1 verified/);
    expect(sourcesFor(db, idea().id).filter((s) => s.verified)).toHaveLength(1);
    expect(listJobs(db).map((j) => j.stage)).toEqual(["scout"]);
  });

  it("does not count undated or unread sources", async () => {
    const { idea } = await researched((o) => {
      o.candidates[0]!.research.sources[0]!.actual_published_at = null;
      o.candidates[0]!.research.sources[1]!.exists = false;
      o.candidates[0]!.research.sources[1]!.quote = null;
    });
    expect(idea().killReason).toMatch(/Evidence rule: 1 verified/);
  });

  it("worker HTTP misses override the agent, while bot blocking remains inconclusive", async () => {
    for (const [status, state] of [[404, "KILLED"], [410, "KILLED"], [403, "VERIFIED"], [429, "VERIFIED"]] as const) {
      const f = (async () => new Response("", { status })) as typeof fetch;
      const { db, idea } = await researched(() => {}, f);
      expect(idea().state, String(status)).toBe(state);
      expect(sourcesFor(db, idea().id).every((s) => s.httpStatus === status)).toBe(true);
    }
  });

  it("re-fetches every distinct URL once, without an agent review", async () => {
    const urls: string[] = [];
    const f = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => { urls.push(String(url)); return stubFetch(url, init); }) as typeof fetch;
    const { db } = await researched(() => {}, f);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.length).toBeGreaterThanOrEqual(10);
    expect(db.select().from(schema.runs).all().map((r) => r.stage)).toEqual(["scout"]);
  });

  it("a high average cannot bypass a missing wedge", async () => {
    const { idea } = await researched((o) => {
      const c = o.candidates[0]!;
      c.scores = Object.fromEntries(Object.keys(c.scores).map((k) => [k, 5])) as typeof c.scores;
      c.research.wedge_check = { holds: false, note: "An existing app already does this exact job for these people." };
    });
    expect(idea().state).toBe("KILLED");
    expect(idea().killReason).toMatch(/^No wedge:/);
    expect(idea().verifiedScores!.competition_gap).toBe(2);
  });

  it("kills an idea the user couldn't use or judge themselves, and requires the check on new research", async () => {
    const { idea } = await researched((o) => {
      o.candidates[0]!.constraint_check.judge_it_myself = { pass: false, note: "Only a working luthier could tell whether the setup advice is right." };
    });
    expect(idea().state).toBe("KILLED");
    expect(idea().killReason).toMatch(/I can use or judge it myself/);
    const r = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-scout.json"), "utf8")) as Recording;
    delete (r.output.candidates[0]!.constraint_check as Partial<ResearchedScoutOutput["candidates"][number]["constraint_check"]>).judge_it_myself;
    expect(ResearchedScoutOutputSchema.safeParse(r.output).success).toBe(false);
  });

  it("applies the existing score-bar setting to final Scout scores", async () => {
    const { idea } = await researched((o) => { o.candidates[0]!.scores = { demand_visibility: 2, structural_reason: 2, why_now_strength: 2, competition_gap: 3, solo_feasibility: 2, revenue_ceiling: 2 }; });
    expect(idea().killReason).toMatch(/^Below the bar: 2.2 after Scout/);
  });

  it.each(["missing check", "duplicate check", "unlisted check", "missing quote"])("repairs %s in the same Scout job", async (problem) => {
    const dir = recording((o) => {
      const c = o.candidates[0]!;
      if (problem === "missing check") c.research.sources.pop();
      if (problem === "duplicate check") c.research.sources.push(c.research.sources[0]!);
      if (problem === "unlisted check") c.research.sources[0]!.url = "https://example.com/unlisted";
      if (problem === "missing quote") c.research.sources[0]!.quote = null;
    });
    const p = await pipeline({ recordingsDir: dir, recordings: { fake: { scout: ["changed", "demo-scout"] } } });
    setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
    const { job } = requestScout(p.db);
    await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(p.db, job.id)!.status).toBe("done");
    expect(p.db.select().from(schema.runs).all().map((r) => [r.stage, r.isRepair, r.status])).toEqual([["scout", false, "invalid_output"], ["scout", true, "ok"]]);
  });

  it("cancels queued, blocked and paused legacy Verify jobs even without an available harness", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "harnessPriority", []);
    const ids = ["queued", "blocked_no_harness", "paused"].map((status) => {
      const { job } = enqueueJob(db, { stage: "verify", idempotencyKey: `old:${status}` });
      db.update(schema.jobs).set({ status }).where(eq(schema.jobs.id, job.id)).run();
      return job.id;
    });
    // Old paused jobs must be found beyond the recent-jobs page and with the global kill switch engaged.
    for (let i = 0; i < 110; i++) enqueueJob(db, { stage: "scout", idempotencyKey: `newer:${i}` });
    setSetting(db, "killSwitch", { ...getSettings(db).killSwitch, engaged: true });
    scheduler.tick();
    expect(ids.map((id) => getJob(db, id)!.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
    expect(db.select().from(schema.runs).all()).toEqual([]);
    expect(() => requestVerify(db, 1)).toThrow(/retired/);
    expect(() => retryJob(db, ids[0]!)).toThrow(/retired/);
  });
});
