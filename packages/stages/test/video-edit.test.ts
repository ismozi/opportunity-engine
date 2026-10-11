import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { PagePitchOutputSchema, VideoEditRequestSchema, VideoOutputSchema, cancelJob, completeJob, configureRedaction, createPitch, createVideo, currentVideo, enqueueJob, eq, getJob, getSettings, getVideo, recordingsDir, repoRoot, schema, seedOpportunity, setSetting, updateHarnessSettings } from "@oe/core";
import { Scheduler, activeVideoJob, currentStudio, ffmpegPath, renderPrompt, requestVideo, requestVideoEdit, videoEditStage } from "../src";
import type { StageContext } from "../src";
import { circleOnFrame, placeFeedbackFrames } from "../src/video/feedback";
import { pageFixture, pipeline, quickRenderVideo } from "./helpers";

const notes = [
  { at_sec: 2.37, comment: "Move this word away from the edge", circle: { x: 0.6, y: 0.1, width: 0.3, height: 0.2 } },
  { at_sec: 7.125, comment: "Soften the sound at this cut" },
];

async function film(opts: Parameters<typeof pipeline>[0] = {}) {
  const p = await pipeline(opts);
  const opp = seedOpportunity(p.db).opportunity;
  const { landing, files } = pageFixture("capo-sheet");
  const raw = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-pitch.json"), "utf8")).output;
  const pitch = createPitch(p.db, { opportunityId: opp.id, output: PagePitchOutputSchema.parse({ ...raw, landing }), site: files, lint: { errors: [], warnings: [] } });
  const output = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(repoRoot(), "fixtures/video/capo-sheet/output.json"), "utf8")));
  const sourceJob = enqueueJob(p.db, { stage: "video", idempotencyKey: "original", opportunityId: opp.id, payload: { pitchId: pitch.id } }).job;
  completeJob(p.db, sourceJob.id, {});
  const video = createVideo(p.db, { opportunityId: opp.id, pitchId: pitch.id, output, files: { "index.html": "<p>Original composition</p>", "film.js": "// source" }, report: {}, file: "job-999999999.mp4", durationSec: output.duration_sec, jobId: sourceJob.id });
  return { ...p, pitch, video, sourceJob };
}

describe("Video Editing", () => {
  it("stores both types of timestamped feedback, routes to the editing model and replaces the source only after validation", async () => {
    const { db, scheduler, pitch, video } = await film();
    updateHarnessSettings(db, "fake-b", { stageModels: { video_edit: { model: "chosen-editor" } } });
    setSetting(db, "stageOverrides", { ...getSettings(db).stageOverrides, video_edit: { harness: "fake-b" } });
    const { job } = requestVideoEdit(db, { videoId: video.id, notes });
    expect(job).toMatchObject({ stage: "video_edit", payload: { sourceVideoId: video.id, notes } });
    expect(activeVideoJob(db, pitch.id)?.id).toBe(job.id);
    expect(requestVideo(db, pitch.id)).toMatchObject({ created: false, job: { id: job.id } });
    expect(() => requestVideoEdit(db, { videoId: video.id, notes })).toThrow(/already active/);
    expect(currentVideo(db, pitch.id)?.id).toBe(video.id);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(getJob(db, job.id)).toMatchObject({ status: "done", result: { sourceVideoId: video.id } });
    const edited = currentVideo(db, pitch.id)!;
    expect(edited.jobId).toBe(job.id);
    expect(getVideo(db, video.id)?.status).toBe("superseded");
    const run = db.select().from(schema.runs).where(eq(schema.runs.jobId, job.id)).get()!;
    expect(run).toMatchObject({ harnessId: "fake-b", model: "chosen-editor" });
    expect(run.policy).toMatchObject({ web: "none", network: "none", shell: true, allowedCommands: ["./film"] });
    expect(run.promptVersion).toMatch(/^video-edit@/);
    const feedback = path.join(run.workdir, "feedback/notes.json");
    expect(statSync(feedback).mode & 0o222).toBe(0);
    expect(JSON.parse(readFileSync(feedback, "utf8")).notes).toMatchObject(notes);
    // Re-applying is idempotent, and edits bound to a replaced source can't be requested again.
    const ctx = { db, job: getJob(db, job.id)!, settings: getSettings(db) } as StageContext;
    expect(videoEditStage.apply(db, ctx, VideoOutputSchema.parse(edited.meta), { runId: run.id, harnessId: "fake-b", model: run.model })).toMatchObject({ skipped: "already applied", videoId: edited.id });
    expect(requestVideoEdit(db, { videoId: video.id, notes }).job.payload).toMatchObject({ sourceVideoId: video.id, expectedVideoId: edited.id });
  }, 60_000);

  it("validates feedback bounds, keeps exact playback time and redacts secrets before persistence", async () => {
    const { db, video } = await film();
    for (const invalid of [[], [{ at_sec: -1, comment: "x" }], [{ at_sec: 1, comment: " " }], [{ at_sec: 1, comment: "x", circle: { x: 0.9, y: 0, width: 0.2, height: 0.2 } }]]) {
      expect(VideoEditRequestSchema.safeParse({ videoId: video.id, notes: invalid }).success).toBe(false);
    }
    expect(() => requestVideoEdit(db, { videoId: video.id, notes: [{ at_sec: video.durationSec + 0.1, comment: "too late" }] })).toThrow(/past the end/);
    configureRedaction([], { TEST_API_KEY: "secret-value-1234567890" });
    try {
      const { job } = requestVideoEdit(db, { videoId: video.id, notes: [{ at_sec: 7.125, comment: "Remove secret-value-1234567890" }] });
      expect(job.payload?.notes).toEqual([{ at_sec: 7.125, comment: "Remove [REDACTED:TEST_API_KEY]" }]);
    } finally { configureRedaction(); }
  });

  it("edits older films that predate form, look, anchor and tempo metadata", async () => {
    const { db, pitch, video, scheduler } = await film();
    const { form: _form, visual_anchor: _anchor, look: _look, tempo_bpm: _tempo, ...legacy } = video.meta as Record<string, unknown>;
    db.update(schema.videos).set({ meta: legacy }).where(eq(schema.videos.id, video.id)).run();
    const { job } = requestVideoEdit(db, { videoId: video.id, notes });
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(getJob(db, job.id)?.status).toBe("done");
    expect(VideoOutputSchema.safeParse(currentVideo(db, pitch.id)?.meta).success).toBe(true);
  }, 60_000);

  it("restores generated material without inheriting the old render allowance, and seeds an editable source", async () => {
    const { db, video, sourceJob } = await film();
    const image = { name: "hero", file: "/missing/hero.jpg", width: 540, height: 960, hash: "already-paid", prompt: "Paper" };
    db.update(schema.jobs).set({ payload: { ...sourceJob.payload, studio: { music: null, images: [image], sounds: [], renders: 9, lastRender: { key: "old", report: {} }, down: { media: "past failure" } } } }).where(eq(schema.jobs.id, sourceJob.id)).run();
    const { job } = requestVideoEdit(db, { videoId: video.id, notes });
    expect(currentStudio(db, job.id)).toMatchObject({ images: [image], renders: 0, lastRender: null, down: {} });
    const ctx = { db, job, settings: getSettings(db), now: new Date(), today: "2026-10-11", renderVideo: quickRenderVideo } as StageContext;
    const workdir = mkdtempSync(path.join(os.tmpdir(), "oe-edit-seed-"));
    videoEditStage.setupWorkdir!(ctx, workdir);
    expect(readFileSync(path.join(workdir, "video/film.js"), "utf8")).toBe("// source");
    expect(statSync(path.join(workdir, "video/film.js")).mode & 0o200).not.toBe(0);
    expect(statSync(path.join(workdir, "source/output.json")).mode & 0o222).toBe(0);
    const prompt = renderPrompt(readFileSync(path.join(repoRoot(), "prompts/video-edit.md"), "utf8"), { ...videoEditStage.promptVars(ctx), output_path: "output.json", output_schema: "{}" });
    expect(prompt).toContain('"at_sec": 7.125');
    expect(prompt).toContain("note without a circle is equally actionable");
    expect(prompt).not.toMatch(/\{(feedback|source_output|product_card|video_contract|sound_section)\}/);
    expect(prompt).not.toContain("Pitch yourself three concepts");
    // Old 35-second films remain editable, even without a generated track.
    db.update(schema.videos).set({ durationSec: 35 }).where(eq(schema.videos.id, video.id)).run();
    const result = await videoEditStage.validate!(ctx, { ...VideoOutputSchema.parse(video.meta), duration_sec: 35 }, { files: { "index.html": "<p>In development. Coming soon.</p>" } });
    expect(result.errors.join("\n")).not.toContain("35 s is too long");
  });

  it("doesn't overwrite a newer version and lets a cancelled edit be submitted again", async () => {
    const { db, pitch, video } = await film();
    const first = requestVideoEdit(db, { videoId: video.id, notes }, "first").job;
    cancelJob(db, first.id);
    const second = requestVideoEdit(db, { videoId: video.id, notes }, "second").job;
    const newer = createVideo(db, { opportunityId: video.opportunityId, pitchId: pitch.id, output: VideoOutputSchema.parse(video.meta), files: video.files, report: {}, file: "job-999999998.mp4", durationSec: video.durationSec });
    const ctx = { db, job: second } as StageContext;
    expect(videoEditStage.apply(db, ctx, VideoOutputSchema.parse(video.meta), { runId: 1, harnessId: "fake", model: null })).toMatchObject({ skipped: expect.stringContaining("newer") });
    expect(currentVideo(db, pitch.id)?.id).toBe(newer.id);
  });

  it("keeps the original on a failed edit, with a repair on the same seeded workdir", async () => {
    const { db, pitch, video, runners, runsDir } = await film();
    const { job } = requestVideoEdit(db, { videoId: video.id, notes });
    db.update(schema.jobs).set({ maxFailures: 1 }).where(eq(schema.jobs.id, job.id)).run();
    const scheduler = new Scheduler({ db, runners, runsDir, workerId: "edit-failure", heartbeatMs: 50, renderVideo: async (input) => ({ ...await quickRenderVideo(input), errors: ["Words are outside the frame"], file: undefined }) });
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(getJob(db, job.id)?.status).toBe("failed");
    expect(currentVideo(db, pitch.id)?.id).toBe(video.id);
    const runs = db.select().from(schema.runs).where(eq(schema.runs.jobId, job.id)).all();
    expect(runs.map((r) => r.isRepair)).toEqual([false, true]);
    expect(runs[0]!.workdir).toBe(runs[1]!.workdir);
  }, 60_000);

  it("preserves source feedback through quota failover", async () => {
    const { db, pitch, video, scheduler } = await film({ faults: { fake: [{ stage: "video_edit", afterEvents: 1, kind: "quota", raw: "Usage limit reached", retryAt: "+2h" }] } });
    const { job } = requestVideoEdit(db, { videoId: video.id, notes });
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(getJob(db, job.id)?.status).toBe("done");
    expect(currentVideo(db, pitch.id)?.jobId).toBe(job.id);
    const runs = db.select().from(schema.runs).where(eq(schema.runs.jobId, job.id)).all();
    expect(runs.map((r) => r.harnessId)).toEqual(["fake", "fake-b"]);
    for (const run of runs) expect(JSON.parse(readFileSync(path.join(run.workdir, "feedback/notes.json"), "utf8")).notes).toMatchObject(notes);
  }, 60_000);

  it("draws the circle at the same frame-relative position, without changing pixels elsewhere", () => {
    const png = new PNG({ width: 200, height: 300 });
    png.data.fill(255);
    const drawn = PNG.sync.read(circleOnFrame(PNG.sync.write(png), { x: 0.25, y: 0.2, width: 0.5, height: 0.4 }));
    const pixel = (x: number, y: number) => [...drawn.data.subarray((y * drawn.width + x) * 4, (y * drawn.width + x) * 4 + 4)];
    expect(pixel(100, 60)).toEqual([80, 220, 255, 255]);
    expect(pixel(150, 120)).not.toEqual([255, 255, 255, 255]);
    expect(pixel(100, 120)).toEqual([255, 255, 255, 255]);
    expect(pixel(0, 0)).toEqual([255, 255, 255, 255]);
  });

  it("extracts the actual source frames and marks only the note with a circle", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "oe-edit-frames-"));
    const old = process.env.OE_VIDEOS_DIR;
    process.env.OE_VIDEOS_DIR = dir;
    try {
      const made = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=white:s=108x192:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "job-1.mp4")], { timeout: 10_000 });
      expect(made.status, made.stderr.toString()).toBe(0);
      const workdir = path.join(dir, "run");
      const files = placeFeedbackFrames(workdir, { file: "job-1.mp4", durationSec: 1 }, [{ ...notes[0]!, at_sec: 0.25 }, { ...notes[1]!, at_sec: 1 }]);
      expect(files).toEqual(["feedback/note-1.png", "feedback/note-2.png"]);
      const marked = PNG.sync.read(readFileSync(path.join(workdir, files[0]!)));
      const plain = PNG.sync.read(readFileSync(path.join(workdir, files[1]!)));
      expect(marked.width).toBe(540);
      expect(marked.height).toBe(960);
      expect(marked.data.equals(plain.data)).toBe(false);
      expect(statSync(path.join(workdir, files[0]!)).mode & 0o222).toBe(0);
    } finally {
      if (old === undefined) delete process.env.OE_VIDEOS_DIR;
      else process.env.OE_VIDEOS_DIR = old;
    }
  });
});
