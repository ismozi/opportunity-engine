import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderPrompt, requestBacklogVideos, requestScout, requestVideo, videoBacklog, videoStage } from "../src";
import type { StageContext } from "../src/types";
import { currentPitches, currentVideo, eq, getSettings, repoRoot, schema, setSetting, type DB } from "./helpers";
import { pipeline, quickRenderVideo } from "./helpers";
import { recordingsDir } from "@oe/core";
import type { RenderVideoInput } from "../src";
import { VideoOutputSchema } from "@oe/core";
import { Scheduler } from "../src";

/** The Video stage in the pipeline: every new pitch gets a film, made by an agent and rendered without tokens. */

const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).all();
const videoJobs = (db: DB) => db.select().from(schema.jobs).where(eq(schema.jobs.stage, "video")).all();

describe("video stage", () => {
  it("films every new pitch from its page, read-only and offline, and stores the render", async () => {
    const { db, scheduler } = await pipeline();
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitches = [...currentPitches(db).values()];
    expect(pitches.length).toBeGreaterThanOrEqual(3);
    for (const p of pitches) {
      const v = currentVideo(db, p.id)!;
      expect(v, `pitch #${p.id}`).toBeDefined();
      expect(v.file).toBe(`job-${v.jobId}.mp4`);
      expect(v.durationSec).toBe(35);
      expect(Object.keys(v.files)).toContain("film.js");
      expect((v.meta as { caption: string }).caption).toMatch(/in development/i);
    }
    const job = videoJobs(db)[0]!;
    expect(job.status).toBe("done");
    const run = runsOf(db, job.id)[0]!;
    expect(run.policy).toMatchObject({ web: "none", network: "none" });
    expect((run.policy as { writePaths: string[] }).writePaths).toContain("video/**");
    // The pitch page is there to read, not to change.
    const page = path.join(run.workdir, "page", "index.html");
    expect(statSync(page).mode & 0o222).toBe(0);
    expect(db.select().from(schema.notifications).all().some((n) => n.title === "New pitch videos to watch")).toBe(true);
  }, 60_000);

  it("can be switched off, then made on request: one job per pitch at a time, and a backlog for the rest", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(videoJobs(db)).toHaveLength(0);
    const pitches = [...currentPitches(db).values()];
    expect(videoBacklog(db).sort()).toEqual(pitches.map((p) => p.id).sort());

    const first = requestVideo(db, pitches[0]!.id);
    expect(first.created).toBe(true);
    expect(requestVideo(db, pitches[0]!.id)).toMatchObject({ created: false, job: { id: first.job.id } });
    expect(requestBacklogVideos(db)).toHaveLength(pitches.length - 1);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(pitches.every((p) => currentVideo(db, p.id))).toBe(true);
    expect(videoBacklog(db)).toEqual([]);

    // Making another supersedes the old one.
    const old = currentVideo(db, pitches[0]!.id)!;
    requestVideo(db, pitches[0]!.id);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(currentVideo(db, pitches[0]!.id)!.id).not.toBe(old.id);
    expect(db.select().from(schema.videos).where(eq(schema.videos.id, old.id)).get()!.status).toBe("superseded");
  }, 60_000);

  it("sends a check that crashes to the repair run on the same workdir, not to a fresh run", async () => {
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
      renderVideo: async (input) => {
        if (calls++ === 0) throw new Error("page.evaluate: TypeError: Failed to execute 'setValueAtTime' on 'AudioParam'");
        return quickRenderVideo(input);
      },
    });
    await scheduler.detectAll();
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const runs = runsOf(db, job.id);
    expect(runs.map((r) => r.isRepair)).toEqual([false, true]);
    expect(runs[1]!.workdir).toBe(runs[0]!.workdir);
    expect(db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id)).get()).toMatchObject({ status: "done", failures: 0 });
  }, 60_000);

  it("deals each film three forms the recent films didn't use, and shows it the recent films to stay away from", async () => {
    const { db, scheduler } = await pipeline();
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const [first, second] = [...currentPitches(db).values()];
    // Make the latest film a pixel-sprite one, as a real run would have recorded it.
    const latest = currentVideo(db, first!.id)!;
    db.update(schema.videos).set({ meta: { ...(latest.meta as object), form: "pixel-sprite", look: "Green LCD pixels", visual_anchor: "a stylus" } }).where(eq(schema.videos.id, latest.id)).run();
    const ctx = { db, job: { id: 999, payload: { pitchId: second!.id } }, settings: getSettings(db), now: new Date(), today: "2026-10-08", renderVideo: quickRenderVideo } as unknown as StageContext;
    const vars = videoStage.promptVars(ctx);
    expect(vars.recent_films).toMatch(/Pixel-art sprite story\. Green LCD pixels \(anchor: a stylus\)/);
    expect(vars.recent_films).toMatch(/own: kinetic type/);
    const dealt = [...vars.dealt_forms!.matchAll(/\(`([a-z-]+)`\)/g)].map((m) => m[1]);
    expect(dealt).toHaveLength(3);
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
  }, 60_000);

  it("scores with the synth kit when no music model is available, and says why once", async () => {
    const key = process.env.ELEVENLABS_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    try {
      const { db, scheduler } = await pipeline();
      setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
      requestScout(db);
      await scheduler.runUntilIdle({ timeoutMs: 30_000 });
      const pitch = [...currentPitches(db).values()][0]!;
      const { job } = requestVideo(db, pitch.id);
      await scheduler.runUntilIdle({ timeoutMs: 30_000 });
      const done = db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id)).get()!;
      expect(done.status).toBe("done");
      expect(done.payload).toMatchObject({ music: { on: false, why: "no ELEVENLABS_API_KEY in .env" } });
      const events = db.select().from(schema.events).where(eq(schema.events.jobId, job.id)).all().map((e) => e.text);
      expect(events.filter((e) => e.includes("Music: scored with the synth kit"))).toHaveLength(1);
      const vars = videoStage.promptVars({ db, job: done, settings: getSettings(db), now: new Date(), today: "2026-10-09" } as StageContext);
      expect(vars.sound_section).toContain("Leave `music` out of output.json");
      expect(vars.video_contract).toContain("A video without sound fails.");
    } finally {
      if (key !== undefined) process.env.ELEVENLABS_API_KEY = key;
    }
  }, 60_000);

  it("with a music model: generates the brief's track once, hands its cues to the render and to the repair run", async () => {
    const videos = mkdtempSync(path.join(os.tmpdir(), "oe-videos-"));
    const recDir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
    process.env.OE_VIDEOS_DIR = videos;
    try {
      cpSync(recordingsDir(), recDir, { recursive: true });
      const rec = JSON.parse(readFileSync(path.join(recDir, "demo-video.json"), "utf8"));
      rec.output = JSON.parse(readFileSync(path.join(repoRoot(), "fixtures", "video", "capo-sheet-music", "output.json"), "utf8"));
      rec.siteDir = "../video/capo-sheet-music/video";
      writeFileSync(path.join(recDir, "music-video.json"), JSON.stringify(rec));
      const map = { scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", video: "music-video", test_connection: "demo-test-connection", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit" };
      const { db, runners, runsDir, scheduler: first } = await pipeline({ recordingsDir: recDir, recordings: { fake: map, "fake-b": map } });
      setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "fake" });
      setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
      requestScout(db);
      await first.runUntilIdle({ timeoutMs: 30_000 });
      const seen: RenderVideoInput[] = [];
      let calls = 0;
      const scheduler = new Scheduler({
        db,
        runners,
        runsDir,
        workerId: "t",
        heartbeatMs: 50,
        renderVideo: async (input) => {
          seen.push(input);
          // The first render finds a problem: the repair run keeps the brief, so the track is not made again.
          if (calls++ === 0) return { ...(await quickRenderVideo(input)), errors: ["the end card is cut off"], file: undefined };
          return quickRenderVideo(input);
        },
      });
      await scheduler.detectAll();
      requestVideo(db, [...currentPitches(db).values()][0]!.id);
      await scheduler.runUntilIdle({ timeoutMs: 60_000 });
      const job = videoJobs(db)[0]!;
      expect(job.status).toBe("done");
      expect(job.payload).toMatchObject({ music: { on: true } });
      expect(seen[0]!.music).toMatchObject({ provider: "fake", generated: true });
      expect(seen[0]!.music!.cues.sections.map((x) => x.name)).toEqual(["hook", "turn", "drop", "end"]);
      expect(seen[0]!.music!.track.base64.length).toBeGreaterThan(1_000_000);
      expect(seen[1]!.music).toMatchObject({ generated: false, hash: seen[0]!.music!.hash });
      const run = runsOf(db, job.id)[0]!;
      expect(JSON.parse(readFileSync(path.join(run.workdir, "review", "music.json"), "utf8")).bpm).toBeCloseTo(100, 0);
      const vars = videoStage.promptVars({ db, job, settings: getSettings(db), now: new Date(), today: "2026-10-09" } as StageContext);
      expect(vars.sound_section).toContain('OE.music.section("drop")');
      expect(vars.video_contract).toContain("for the sound effects on top of the music track");
      expect(existsSync(path.join(videos, "music"))).toBe(true);
    } finally {
      delete process.env.OE_VIDEOS_DIR;
      rmSync(videos, { recursive: true, force: true });
      rmSync(recDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("sends a music brief that doesn't add up to the film back to the agent, before any track is made", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "fake" });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = [...currentPitches(db).values()][0]!;
    const out = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(repoRoot(), "fixtures", "video", "capo-sheet-music", "output.json"), "utf8")));
    out.music!.sections[0]!.duration_sec = 6;
    let rendered = false;
    const ctx = { db, job: { id: 998, payload: { pitchId: pitch.id } }, settings: getSettings(db), now: new Date(), today: "2026-10-09", renderVideo: async () => ((rendered = true), quickRenderVideo({} as RenderVideoInput)) } as unknown as StageContext;
    const found = await videoStage.validate!(ctx, out, { files: { "index.html": "<p>x</p>" } });
    expect(found.errors.join()).toMatch(/music: the sections add up to 25\.2 s but duration_sec is 24/);
    expect(rendered).toBe(false);
  }, 60_000);

  it("accepts a storyboard whose start times are called time or start", () => {
    const base = VideoOutputSchema.parse({ ...JSON.parse(JSON.stringify(sample())) });
    const renamed = { ...sample(), storyboard: sample().storyboard.map(({ at_sec, ...rest }, i) => (i % 2 ? { ...rest, time: at_sec } : { ...rest, start: String(at_sec) })) };
    expect(VideoOutputSchema.parse(renamed).storyboard.map((s) => s.at_sec)).toEqual(base.storyboard.map((s) => s.at_sec));
  });
});

function sample() {
  return JSON.parse(readFileSync(path.join(repoRoot(), "fixtures", "video", "told", "output.json"), "utf8")) as { storyboard: Array<{ at_sec: number; scene: string; sound: string }> };
}
