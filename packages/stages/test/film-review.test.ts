import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordingsDir } from "@oe/core";
import { ffmpegPath, renderPrompt, requestScout, requestVideo, videoStage } from "../src";
import type { StageContext } from "../src/types";
import { keepRender, readReviewIndex, restoreRender, writeReviewMaterial } from "../src/video/review";
import { currentPitches, eq, getSettings, repoRoot, schema, setSetting, type DB } from "./helpers";
import { pipeline } from "./helpers";

/**
 * A film's self-review: after a clean render, the agent looks at frames of the real MP4 and improves the film, round
 * after round, until it says it is satisfied (or the cap in Settings). A round that fails never costs the film.
 */

const SAMPLE = path.join(repoRoot(), "fixtures", "video", "capo-sheet");
const ONE_RUN_KEY = "The film was made in code and scored with the kit";
const sampleOutput = () => JSON.parse(readFileSync(path.join(SAMPLE, "output.json"), "utf8")) as Record<string, unknown>;
const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).orderBy(schema.runs.id).all();
const eventsOf = (db: DB, jobId: number) => db.select().from(schema.events).where(eq(schema.events.jobId, jobId)).all().map((e) => e.text);

let videos: string;
let recDir: string;
beforeEach(() => {
  videos = mkdtempSync(path.join(os.tmpdir(), "oe-review-"));
  recDir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
  process.env.OE_VIDEOS_DIR = videos;
  cpSync(recordingsDir(), recDir, { recursive: true });
});
afterEach(() => {
  delete process.env.OE_VIDEOS_DIR;
  rmSync(videos, { recursive: true, force: true });
  rmSync(recDir, { recursive: true, force: true });
});

/** The demo film's recording, with `review` as every review round's answer. */
function reviewRecording(name: string, review: unknown): void {
  const base = JSON.parse(readFileSync(path.join(recDir, "demo-video.json"), "utf8"));
  const rec = { ...base, outputsByKey: { [ONE_RUN_KEY]: review }, siteDirByKey: { [ONE_RUN_KEY]: "" } };
  writeFileSync(path.join(recDir, `${name}.json`), JSON.stringify(rec));
}

async function filmWithReview(name: string, rounds: number) {
  const map = { scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", video: name, test_connection: "demo-test-connection", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit" };
  const p = await pipeline({ recordingsDir: recDir, recordings: { fake: map, "fake-b": map }, reviewRounds: rounds });
  setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
  requestScout(p.db);
  await p.scheduler.runUntilIdle({ timeoutMs: 30_000 });
  const pitch = [...currentPitches(p.db).values()][0]!;
  const { job } = requestVideo(p.db, pitch.id);
  await p.scheduler.runUntilIdle({ timeoutMs: 60_000 });
  const done = p.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id)).get()!;
  const video = p.db.select().from(schema.videos).where(eq(schema.videos.jobId, job.id)).get();
  return { ...p, done, video, runs: runsOf(p.db, job.id), events: eventsOf(p.db, job.id) };
}

describe("film review rounds", () => {
  it("stops as soon as the agent is satisfied, in the same workdir, and stores the reviewed film", async () => {
    reviewRecording("rev-ok", { ...sampleOutput(), review: { seen: "The end card reads at a glance.", changes: ["Moved the tagline up 80 px"], satisfied: true } });
    const { done, video, runs, events } = await filmWithReview("rev-ok", 4);
    expect(done.status).toBe("done");
    expect(runs.map((r) => [r.isRepair, r.promptVersion.split("@")[0]])).toEqual([
      [false, "video"],
      [false, "film-review"],
    ]);
    expect(runs[1]!.workdir).toBe(runs[0]!.workdir);
    expect(events.some((e) => e.includes("Review round 1 (satisfied): Moved the tagline up 80 px"))).toBe(true);
    expect(video!.runId).toBe(runs[1]!.id);
    expect((video!.meta as { review?: { satisfied: boolean } }).review?.satisfied).toBe(true);
  }, 120_000);

  it("keeps going while the agent isn't satisfied, up to the cap in Settings", async () => {
    reviewRecording("rev-more", { ...sampleOutput(), review: { seen: "The cut at 6 s jumps.", changes: ["Eased the cut at 6 s"], satisfied: false } });
    const { done, runs, events } = await filmWithReview("rev-more", 3);
    expect(done.status).toBe("done");
    expect(runs.map((r) => r.promptVersion.split("@")[0])).toEqual(["video", "film-review", "film-review", "film-review"]);
    expect(events.some((e) => e.includes("Review stopped at the 3-round limit"))).toBe(true);
  }, 120_000);

  it("keeps the film it had when a round can't produce a valid one: no failure counted, no failover", async () => {
    reviewRecording("rev-bad", { ...sampleOutput() }); // no review verdict: invalid, and still invalid after the repair
    const { done, video, runs, events } = await filmWithReview("rev-bad", 4);
    expect(done.status).toBe("done");
    expect(done.failures).toBe(0);
    expect(runs.map((r) => [r.isRepair, r.promptVersion.split("@")[0]])).toEqual([
      [false, "video"],
      [false, "film-review"],
      [true, "repair"],
    ]);
    expect(runs.every((r) => r.harnessId === "fake")).toBe(true);
    expect(video!.runId).toBe(runs[0]!.id);
    expect(events.some((e) => e.includes("Review round 1 ended without a valid result") && e.includes("the version before it is kept"))).toBe(true);
  }, 120_000);

  it("is off at 0 rounds: the first clean film is stored", async () => {
    reviewRecording("rev-off", { ...sampleOutput(), review: { seen: "x", changes: [], satisfied: true } });
    const { runs } = await filmWithReview("rev-off", 0);
    expect(runs.map((r) => r.promptVersion.split("@")[0])).toEqual(["video"]);
  }, 120_000);

  it("shows the round its frames, cuts, loudness and earlier rounds, with nothing left unfilled", async () => {
    const { db, scheduler } = await pipeline({ reviewRounds: 5 });
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    const workdir = mkdtempSync(path.join(os.tmpdir(), "oe-review-wd-"));
    mkdirSync(path.join(workdir, "review"), { recursive: true });
    writeFileSync(
      path.join(workdir, "review", "film.json"),
      JSON.stringify({ duration_sec: 24, frames: [{ file: "review/frames/t00.0s.jpg", t: 0, why: "the first frame" }], cuts: [{ file: "review/cuts/cut-06.0s.jpg", t: 6, from: 5.7, to: 6.6 }], loudness_per_sec: [-30, -18.4] }),
    );
    const ctx = { db, job: { ...job, payload: job.payload }, settings: getSettings(db), now: new Date(), today: "2026-10-09" } as StageContext;
    const previous = [{ review: { seen: "The hands looked scribbled.", changes: ["Replaced the hands with a word"], satisfied: false } }];
    const vars = videoStage.review!.promptVars(ctx, { round: 2, maxRounds: 5, workdir, previous });
    const prompt = renderPrompt(readFileSync(path.join(repoRoot(), "prompts", "film-review.md"), "utf8"), { ...vars, output_path: "output.json", output_schema: "{}" });
    expect(prompt).not.toMatch(/\{(product_name|round|max_rounds|rounds_left|review_material|previous_rounds|film_sources|page_dir|notice|trademarks|figures|video_contract|fonts)\}/);
    expect(prompt).toContain("round 2 of at most 5");
    expect(prompt).toContain("`review/frames/t00.0s.jpg`: 0.00 s, the first frame");
    expect(prompt).toContain("`review/cuts/cut-06.0s.jpg`: 5.7–6.6 s, the cut at 6 s");
    expect(prompt).toContain("(dBFS): -30, -18.");
    expect(prompt).toContain("Round 1: saw: The hands looked scribbled.");
    expect(prompt).toContain("You have 3 more rounds after this");
    expect(prompt).toContain("**Figures come from the images, never from code**");
    rmSync(workdir, { recursive: true, force: true });
  }, 60_000);
});

describe("film review on a real render", () => {
  it("gives the review round frames and cut strips of the MP4 it rendered", async () => {
    const { db, scheduler } = await pipeline({ realVideo: true, reviewRounds: 2 });
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 240_000 });
    const done = db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id)).get()!;
    expect(done.status).toBe("done");
    const runs = runsOf(db, job.id);
    expect(runs.map((r) => r.promptVersion.split("@")[0])).toEqual(["video", "film-review"]);
    const index = readReviewIndex(runs[1]!.workdir)!;
    expect(index.duration_sec).toBe(24);
    expect(index.frames.length).toBeGreaterThanOrEqual(6);
    expect(index.cuts.length).toBeGreaterThanOrEqual(3);
    for (const f of [...index.frames, ...index.cuts]) expect(existsSync(path.join(runs[1]!.workdir, f.file)), f.file).toBe(true);
    expect(index.loudness_per_sec).toHaveLength(24);
    expect(existsSync(path.join(videos, `job-${job.id}.mp4`))).toBe(true);
  }, 300_000);
});

describe("review material", () => {
  it("takes stills and cut strips from the rendered MP4, and keeps a render to put back", () => {
    const workdir = mkdtempSync(path.join(os.tmpdir(), "oe-review-wd-"));
    const mp4 = path.join(videos, "job-7.mp4");
    const made = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30", "-t", "8", "-pix_fmt", "yuv420p", mp4]);
    expect(made.status).toBe(0);
    const index = writeReviewMaterial(workdir, mp4, { durationSec: 8, scenes: [0, 3, 6], closer: [4.25], loudness: [-20, -18] });
    expect(index.frames.map((f) => f.t)).toEqual([0, 1, 4, 4.25, 7, 7.95]);
    expect(index.cuts.map((c) => [c.t, c.from, c.to])).toEqual([
      [3, 2.7, 3.6],
      [6, 5.7, 6.6],
    ]);
    for (const f of [...index.frames, ...index.cuts]) expect(existsSync(path.join(workdir, f.file)), f.file).toBe(true);
    expect(readReviewIndex(workdir)?.loudness_per_sec).toEqual([-20, -18]);

    keepRender(workdir, "job-7.mp4", undefined);
    writeFileSync(mp4, "overwritten by a failed round");
    restoreRender(workdir, "job-7.mp4", undefined);
    expect(readFileSync(mp4).length).toBeGreaterThan(1000);
    rmSync(workdir, { recursive: true, force: true });
  }, 60_000);
});
