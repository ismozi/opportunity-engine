import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilmPlanSchema, recordingsDir, type FilmPlan } from "@oe/core";
import { Scheduler, mediaDir, renderPrompt, requestScout, requestVideo, spentForJob, videoStage, type RenderVideoInput } from "../src";
import type { StageContext } from "../src/types";
import { currentPitches, eq, getSettings, repoRoot, schema, setSetting, type DB } from "./helpers";
import { pipeline, quickRenderVideo } from "./helpers";

/**
 * A film made in two runs: the treatment commissions music, images and sounds; the pipeline generates them within the
 * film's budget (fake providers here: no call); the production run builds the film with the files in its workdir.
 */

const FIXTURE = path.join(repoRoot(), "fixtures", "video", "capo-sheet-depth");
const TREATMENT_KEY = "This is the first of two runs";
const PRODUCTION_KEY = "the pipeline has now generated what you commissioned";
const treatment = (): FilmPlan => FilmPlanSchema.parse(JSON.parse(readFileSync(path.join(FIXTURE, "treatment.json"), "utf8")));
const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).orderBy(schema.runs.id).all();
const videoJobs = (db: DB) => db.select().from(schema.jobs).where(eq(schema.jobs.stage, "video")).all();

let videos: string;
let recDir: string;
beforeEach(() => {
  videos = mkdtempSync(path.join(os.tmpdir(), "oe-film-"));
  recDir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
  process.env.OE_VIDEOS_DIR = videos;
  cpSync(recordingsDir(), recDir, { recursive: true });
});
afterEach(() => {
  delete process.env.OE_VIDEOS_DIR;
  rmSync(videos, { recursive: true, force: true });
  rmSync(recDir, { recursive: true, force: true });
});

/** A recording that answers the treatment prompt with `plan` and the production prompt with the sample film. */
function filmRecording(name: string, plan: unknown, production: unknown = JSON.parse(readFileSync(path.join(FIXTURE, "output.json"), "utf8"))): void {
  const base = JSON.parse(readFileSync(path.join(recDir, "demo-video.json"), "utf8"));
  const rec = { ...base, output: undefined, siteDir: undefined, outputsByKey: { [TREATMENT_KEY]: plan, [PRODUCTION_KEY]: production }, siteDirByKey: { [PRODUCTION_KEY]: "../video/capo-sheet-depth/video" }, siteTarget: "video" };
  writeFileSync(path.join(recDir, `${name}.json`), JSON.stringify(rec));
}

async function filmPipeline(recordings: { fake: string; "fake-b": string }) {
  const map = (video: string) => ({ scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", video, test_connection: "demo-test-connection", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit" });
  const p = await pipeline({ recordingsDir: recDir, recordings: { fake: map(recordings.fake), "fake-b": map(recordings["fake-b"]) } });
  setSetting(p.db, "videoMusic", { ...getSettings(p.db).videoMusic, provider: "fake" });
  setSetting(p.db, "videoMedia", { ...getSettings(p.db).videoMedia, provider: "fake" });
  setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
  requestScout(p.db);
  await p.scheduler.runUntilIdle({ timeoutMs: 30_000 });
  const seen: RenderVideoInput[] = [];
  const scheduler = new Scheduler({ db: p.db, runners: p.runners, runsDir: p.runsDir, workerId: "t", heartbeatMs: 50, renderVideo: async (input) => (seen.push(input), quickRenderVideo(input)) });
  await scheduler.detectAll();
  return { ...p, scheduler, seen };
}

describe("a film in two runs", () => {
  it("treatment, then the media, then production with the real files in front of it", async () => {
    filmRecording("film", treatment());
    const { db, scheduler, seen } = await filmPipeline({ fake: "film", "fake-b": "film" });
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 60_000 });
    const done = videoJobs(db).find((j) => j.id === job.id)!;
    expect(done.status).toBe("done");
    const runs = runsOf(db, job.id);
    expect(runs.map((r) => [r.isRepair, r.promptVersion.split("@")[0]])).toEqual([
      [false, "film-treatment"],
      [false, "film-production"],
    ]);
    expect(runs[1]!.workdir).toBe(runs[0]!.workdir);
    expect(runs.every((r) => (r.policy as { web: string; network: string }).web === "none" && (r.policy as { network: string }).network === "none")).toBe(true);
    expect((runs[0]!.policy as { writePaths: string[] }).writePaths).not.toContain("video/**");

    // The treatment and what it produced are kept on the job.
    const payload = done.payload as { prelude: { output: FilmPlan; produced: { media: { images: Array<{ name: string }> }; music: { hash: string } } } };
    expect(payload.prelude.output.images.map((i) => i.name)).toEqual(["stand", "capo"]);
    expect(payload.prelude.produced.media.images.map((i) => i.name)).toEqual(["stand", "capo"]);

    // The production run worked with the files in front of it, read-only.
    const wd = runs[1]!.workdir;
    for (const f of ["assets/stand.jpg", "assets/stand.depth.png", "assets/capo.jpg", "assets/capo.cutout.png", "treatment.json"]) {
      expect(existsSync(path.join(wd, f)), f).toBe(true);
      expect(statSync(path.join(wd, f)).mode & 0o222, f).toBe(0);
    }
    expect(existsSync(path.join(wd, "review", "music.png"))).toBe(true);
    const cues = JSON.parse(readFileSync(path.join(wd, "review", "music.json"), "utf8"));
    expect(cues.sections.map((s: { name: string }) => s.name)).toEqual(["hook", "pressure", "drop", "end"]);
    expect(cues.spectrum).toBeUndefined(); // the curves stay out of the agent's file
    const listed = JSON.parse(readFileSync(path.join(wd, "review", "media.json"), "utf8"));
    expect(listed.images[0]).toMatchObject({ name: "stand", depth: true, cutout: false });
    expect(listed.sounds.map((s: { name: string }) => s.name)).toEqual(["page-turn", "clamp", "boom"]);

    // The render got the track, the assets and the sounds.
    const input = seen.at(-1)!;
    expect(input.music).toMatchObject({ provider: "fake" });
    expect(input.music!.cues.spectrum!.bands).toBe(24);
    expect(Object.keys(input.media!.files).sort()).toEqual(["capo.cutout.png", "capo.jpg", "stand.depth.png", "stand.jpg"]);
    expect(input.media!.assets.stand).toMatchObject({ depth: true, cutout: false });
    expect(Object.keys(input.media!.sounds)).toEqual(["page-turn", "clamp", "boom"]);
    const video = db.select().from(schema.videos).where(eq(schema.videos.jobId, job.id)).get()!;
    expect((video.report as { media: { images: string[] } }).media.images).toEqual(["stand", "capo"]);
  }, 120_000);

  it("asks the treatment to commission every figure as an image instead of drawing it in code", async () => {
    filmRecording("film", treatment());
    const { db } = await filmPipeline({ fake: "film", "fake-b": "film" });
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    const queued = videoJobs(db).find((j) => j.id === job.id)!;
    const ctx = { db, job: queued, settings: getSettings(db), now: new Date(), today: "2026-10-08" } as StageContext;
    const prelude = videoStage.prelude!(ctx)!;
    const vars = prelude.promptVars(ctx);
    const prompt = renderPrompt(readFileSync(path.join(repoRoot(), "prompts", "film-treatment.md"), "utf8"), { ...vars, output_path: "output.json", output_schema: "{}" });
    expect(prompt).not.toContain("{figures}");
    expect(prompt).toContain("### Figures: generate them, never draw them in code");
    expect(prompt).toMatch(/hands \(signing and gestures above all\)/);
  }, 60_000);

  it("shows the production run its treatment, the media as made and the WebGL kit", async () => {
    filmRecording("film", treatment());
    const { db, scheduler } = await filmPipeline({ fake: "film", "fake-b": "film" });
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 60_000 });
    const done = videoJobs(db).find((j) => j.id === job.id)!;
    const ctx = { db, job: done, settings: getSettings(db), now: new Date(), today: "2026-10-08" } as StageContext;
    expect(videoStage.promptFor!(ctx)).toBe("film-production");
    const vars = videoStage.promptVars(ctx);
    const prompt = renderPrompt(readFileSync(path.join(repoRoot(), "prompts", "film-production.md"), "utf8"), { ...vars, output_path: "output.json", output_schema: "{}" });
    expect(prompt).not.toMatch(/\{(treatment_json|treatment_file|media_list|video_contract|sound_section|figures|fonts|notice|trademarks|duration_sec|page_dir|landing_json|product_name)\}/);
    // Figures come from the generated images, never drawn in code.
    expect(prompt).toContain("**Figures come from the images, never from code**");
    expect(prompt).toContain("use the generated image that shows it");
    expect(prompt).toContain("`assets/stand.jpg`");
    expect(prompt).toMatch(/`assets\/stand\.jpg` \d+×\d+, colours #[0-9a-f]{6}/);
    expect(prompt).toContain("`assets/capo.cutout.png`");
    expect(prompt).toMatch(/Sections as they landed: hook 0–[\d.]+ s, pressure/);
    expect(prompt).toContain("import { THREE, stage, texture, imagePlane, particles, spectrumTerrain, post");
    expect(prompt).toContain('S.sample(t, "name"');
    expect(prompt).toContain("`page-turn` 1 s");
  }, 120_000);

  it("sends an over-budget or inconsistent treatment back before anything is generated", async () => {
    const { db } = await filmPipeline({ fake: "demo-video", "fake-b": "demo-video" });
    setSetting(db, "videoMedia", { ...getSettings(db).videoMedia, budgetUsd: 0.05 });
    const pitch = [...currentPitches(db).values()][0]!;
    const ctx = { db, job: { id: 997, payload: { pitchId: pitch.id } }, settings: getSettings(db), now: new Date(), today: "2026-10-08" } as unknown as StageContext;
    // The fake providers cost nothing: the budget counts only what is paid. Switch both to the paid ones on paper.
    ctx.job.payload = { ...ctx.job.payload, music: { on: true, why: "" }, media: { on: true, why: "" } };
    ctx.settings = { ...ctx.settings, videoMusic: { ...ctx.settings.videoMusic, provider: "elevenlabs", usdPerMinute: 0.17 }, videoMedia: { ...ctx.settings.videoMedia, provider: "fal", budgetUsd: 0.05 } };
    const pre = videoStage.prelude!(ctx)!;
    const t = treatment();
    const over = await pre.validate!(ctx, t, {});
    expect(over.errors.join("\n")).toMatch(/budget: this treatment costs \$0\.14, over the film's \$0\.050/);
    const bad = await pre.validate!(ctx, { ...t, images: [{ ...t.images[1]!, model: "krea-2-turbo" }, t.images[0]!, { ...t.images[0]!, prompt: `${t.images[0]!.prompt} A Microsoft logo on the wall.` }] }, {});
    const text = bad.errors.join("\n");
    expect(text).toMatch(/images\.capo\.style_of: "stand" must be an image listed before it/);
    expect(text).toMatch(/krea-2-turbo takes no style reference/);
    expect(text).toMatch(/"stand" is listed twice/);
    expect(text).toMatch(/images\.stand: "microsoft" is a third-party name/);
    const noMusic = await pre.validate!(ctx, { ...t, music: undefined }, {});
    expect(noMusic.errors.join()).toMatch(/this film gets a music track: write its brief/);
    expect(existsSync(mediaDir())).toBe(false);
  }, 120_000);

  it("keeps the treatment and its media when the production run fails over: nothing is generated twice", async () => {
    // Harness A writes a good treatment, then a production output that stays invalid after its repair; B takes over.
    filmRecording("film", treatment());
    filmRecording("film-broken", treatment(), { title: "no" });
    const { db, scheduler } = await filmPipeline({ fake: "film-broken", "fake-b": "film" });
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 60_000 });
    const done = videoJobs(db).find((j) => j.id === job.id)!;
    expect(done.status).toBe("done");
    const runs = runsOf(db, job.id);
    expect(runs.map((r) => `${r.harnessId}:${r.promptVersion.split("@")[0]}${r.isRepair ? ":repair" : ""}`)).toEqual([
      "fake:film-treatment",
      "fake:film-production",
      "fake:repair:repair",
      "fake-b:film-production",
    ]);
    // B's fresh workdir got the same media, from the cache.
    expect(existsSync(path.join(runs[3]!.workdir, "assets", "stand.jpg"))).toBe(true);
    const ledgers = (await import("node:fs")).readdirSync(mediaDir()).filter((f) => f.endsWith(".json"));
    expect(ledgers).toHaveLength(7); // 2 images, a depth map, a cutout, 3 sounds: each made once
    expect(spentForJob(job.id)).toBe(0); // fakes are free
  }, 120_000);

  it("stays a single run, made in code, when no media service is available", async () => {
    const { db, scheduler } = await filmPipeline({ fake: "demo-video", "fake-b": "demo-video" });
    setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "off" });
    setSetting(db, "videoMedia", { ...getSettings(db).videoMedia, provider: "off" });
    const pitch = [...currentPitches(db).values()][0]!;
    const { job } = requestVideo(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 60_000 });
    expect(runsOf(db, job.id).map((r) => r.promptVersion.split("@")[0])).toEqual(["video"]);
    expect(videoJobs(db).find((j) => j.id === job.id)!.payload).toMatchObject({ media: { on: false, why: "generated media is off in Settings" } });
  }, 120_000);
});
