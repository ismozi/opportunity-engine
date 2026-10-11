import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderPrompt, requestBacklogVideos, requestScout, requestFilm, videoBacklog, videoStage } from "../src";
import type { StageContext } from "../src/types";
import { listOpportunities, currentOpportunityVideo, eq, getSettings, repoRoot, schema, setSetting, type DB } from "./helpers";
import { pipeline, quickRenderVideo } from "./helpers";
import { seedOpportunity, recordingsDir } from "@oe/core";
import type { RenderVideoInput } from "../src";
import { VideoOutputSchema } from "@oe/core";
import { Scheduler } from "../src";
import { filmFormsVars } from "../src/stages/video";

/** The Video stage in the pipeline: every new pitch gets a film, made by an agent and rendered without tokens. */

const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).all();
const videoJobs = (db: DB) => db.select().from(schema.jobs).where(eq(schema.jobs.stage, "video")).all();

describe("video stage", () => {
  it("films every new pitch from its product card, read-only and offline, and stores the render", async () => {
    const { db, scheduler } = await pipeline();
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitches = listOpportunities(db).filter((o) => o.state === "VERIFIED");
    expect(pitches).toHaveLength(1);
    for (const p of pitches) {
      const v = currentOpportunityVideo(db, p.id)!;
      expect(v, `pitch #${p.id}`).toBeDefined();
      expect(v.file).toBe(`job-${v.jobId}.mp4`);
      expect(v.durationSec).toBe(24);
      expect(Object.keys(v.files)).toContain("film.js");
      expect((v.meta as { caption: string }).caption).toMatch(/in development/i);
    }
    const job = videoJobs(db)[0]!;
    expect(job.status).toBe("done");
    const run = runsOf(db, job.id)[0]!;
    expect(run.policy).toMatchObject({ web: "none", network: "none" });
    expect((run.policy as { writePaths: string[] }).writePaths).toContain("video/**");
    // The product in words is there to read, not to change; the page's files (its design) are not there at all.
    const card = path.join(run.workdir, "product.json");
    expect(statSync(card).mode & 0o222).toBe(0);
    expect(JSON.parse(readFileSync(card, "utf8"))).toMatchObject({ product_name: expect.any(String), promise: expect.any(String), wedge: expect.any(String), review: expect.any(Object) });
    expect(existsSync(path.join(run.workdir, "page"))).toBe(false);
    expect(db.select().from(schema.notifications).all().some((n) => n.title === "New ideas to judge in Reels")).toBe(true);
  }, 60_000);

  it("can be switched off, then made on request: one job per pitch at a time, and a backlog for the rest", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(videoJobs(db)).toHaveLength(0);
    const pitches = listOpportunities(db).filter((o) => o.state === "VERIFIED");
    expect(videoBacklog(db).sort()).toEqual(pitches.map((p) => p.id).sort());

    const first = requestFilm(db, pitches[0]!.id);
    expect(first.created).toBe(true);
    expect(requestFilm(db, pitches[0]!.id)).toMatchObject({ created: false, job: { id: first.job.id } });
    expect(requestBacklogVideos(db)).toHaveLength(pitches.length - 1);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(pitches.every((p) => currentOpportunityVideo(db, p.id))).toBe(true);
    expect(videoBacklog(db)).toEqual([]);

    // Making another supersedes the old one.
    const old = currentOpportunityVideo(db, pitches[0]!.id)!;
    requestFilm(db, pitches[0]!.id);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(currentOpportunityVideo(db, pitches[0]!.id)!.id).not.toBe(old.id);
    expect(db.select().from(schema.videos).where(eq(schema.videos.id, old.id)).get()!.status).toBe("superseded");
  }, 60_000);

  it("sends a final check that crashes to the repair run on the same workdir, not to a fresh run", async () => {
    const { db, runners, runsDir, scheduler: first } = await pipeline();
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await first.runUntilIdle({ timeoutMs: 30_000 });
    let calls = 0;
    const scheduler = new Scheduler({
      db,
      runners,
      runsDir,
      workerId: "t",
      heartbeatMs: 50,
      // Call 0 is the agent's own ./film render in the studio; call 1 is the final check.
      renderVideo: async (input) => {
        if (calls++ === 1) throw new Error("page.evaluate: TypeError: Failed to execute 'setValueAtTime' on 'AudioParam'");
        return quickRenderVideo(input);
      },
    });
    await scheduler.detectAll();
    const pitch = listOpportunities(db).filter((o) => o.state === "VERIFIED")[0]!;
    const { job } = requestFilm(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const runs = runsOf(db, job.id);
    expect(runs.map((r) => r.isRepair)).toEqual([false, true]);
    expect(runs[1]!.workdir).toBe(runs[0]!.workdir);
    expect(db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id)).get()).toMatchObject({ status: "done", failures: 0 });
  }, 60_000);

  it("deals each film a form the recent films didn't use and two wild cards, and shows it the recent films to stay away from", async () => {
    const { db, scheduler } = await pipeline();
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const seed = seedOpportunity(db).opportunity;
    requestFilm(db, seed.id);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const [first, second] = listOpportunities(db).filter((o) => o.state === "VERIFIED");
    // Make the latest film a pixel-sprite one, as a real run would have recorded it.
    const latest = currentOpportunityVideo(db, first!.id)!;
    db.update(schema.videos).set({ meta: { ...(latest.meta as object), form: "pixel-sprite", look: "Green LCD pixels", visual_anchor: "a stylus" } }).where(eq(schema.videos.id, latest.id)).run();
    const ctx = { db, job: { id: 999, opportunityId: second!.id, payload: {} }, settings: getSettings(db), now: new Date(), today: "2026-10-08", renderVideo: quickRenderVideo } as unknown as StageContext;
    const vars: Record<string, string> = { ...videoStage.promptVars(ctx), ...filmFormsVars(ctx) };
    expect(vars.direction).toContain(`Dealt for this film: ${vars.dealt_forms}, and two wild cards from outside product films: ${vars.wild_cards}.`);
    expect(vars.wild_cards!.split("; ")).toHaveLength(2);
    expect(vars.recent_films).toMatch(/Pixel-art sprite story\. Green LCD pixels \(anchor: a stylus\)/);
    expect(vars.recent_films).toMatch(/Hand-drawn ink and pencil/);
    const dealt = [...vars.dealt_forms!.matchAll(/\(`([a-z-]+)`\)/g)].map((m) => m[1]);
    expect(dealt).toHaveLength(1);
    expect(dealt).not.toContain("pixel-sprite");
    expect(vars.film_forms).toContain("(`continuous-zoom`)");
    const prompt = renderPrompt(readFileSync(path.join(repoRoot(), "prompts", "video.md"), "utf8"), { ...vars, output_path: "output.json", output_schema: "{}" });
    expect(prompt).not.toMatch(/\{(film_forms|dealt_forms|recent_films|video_contract|fonts|notice|trademarks)\}/);
    expect(prompt).toContain("the piece that opens your showreel");
    expect(prompt).toContain(`Dealt for this film: ${vars.dealt_forms}`);
    // A film that repeats a recent form is accepted with a warning, not sent back.
    const output = VideoOutputSchema.parse({ ...sample(), form: "pixel-sprite" });
    const found = await videoStage.validate!(ctx, output, { files: { "index.html": "<p>x</p>" } });
    expect(found.warnings.join("\n")).toMatch(/form "pixel-sprite" repeats a recent film/);
    // New films run 25 s at most (older and sample films ran longer and still render).
    const long = await videoStage.validate!(ctx, VideoOutputSchema.parse({ ...sample(), duration_sec: 35 }), { files: { "index.html": "<p>x</p>" } });
    expect(long.errors.join("\n")).toMatch(/duration_sec: 35 s is too long: a film runs 12–25 s/);
  }, 60_000);

  it("scores with the synth kit when no music model is available, and tells the agent why", async () => {
    const keys = { FAL_KEY: process.env.FAL_KEY, ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY };
    delete process.env.FAL_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    try {
      const { db, scheduler } = await pipeline();
      setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
      setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "elevenlabs", maxPerDay: 10000 });
      requestScout(db);
      await scheduler.runUntilIdle({ timeoutMs: 30_000 });
      const pitch = listOpportunities(db).filter((o) => o.state === "VERIFIED")[0]!;
      const { job } = requestFilm(db, pitch.id);
      await scheduler.runUntilIdle({ timeoutMs: 30_000 });
      const done = db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id)).get()!;
      expect(done.status).toBe("done");
      const vars = videoStage.promptVars({ db, job: done, settings: getSettings(db), now: new Date(), today: "2026-10-09" } as StageContext);
      expect(vars.means).toContain("**No music model** for this film (no ELEVENLABS_API_KEY in .env): score it with the kit.");
      expect(vars.sound_section).toContain("Score this film's world");
      expect(vars.sound_section).not.toContain("./film music");
      expect(vars.studio_help).not.toContain("./film music");
      expect(vars.video_contract).toContain("A video without sound fails.");
    } finally {
      for (const [k, v] of Object.entries(keys)) if (v !== undefined) process.env[k] = v;
    }
  }, 60_000);

  it("accepts a storyboard whose start times are called time or start", () => {
    const base = VideoOutputSchema.parse({ ...JSON.parse(JSON.stringify(sample())) });
    const renamed = { ...sample(), storyboard: sample().storyboard.map(({ at_sec, ...rest }, i) => (i % 2 ? { ...rest, time: at_sec } : { ...rest, start: String(at_sec) })) };
    expect(VideoOutputSchema.parse(renamed).storyboard.map((s) => s.at_sec)).toEqual(base.storyboard.map((s) => s.at_sec));
  });
});

function sample() {
  return JSON.parse(readFileSync(path.join(repoRoot(), "fixtures", "video", "capo-sheet", "output.json"), "utf8")) as { storyboard: Array<{ at_sec: number; scene: string; sound: string }> };
}
