import { execFile, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilmPlanSchema, getJob, recordingsDir, type FilmPlan } from "@oe/core";
import { Scheduler, currentStudio, ffmpegPath, mediaDir, readStudioCommand, renderPrompt, requestScout, requestFilm, runStudioCommand, serveStudio, videoStage, videosDir, type RenderVideoInput, type StudioState } from "../src";
import { trackRequired } from "../src/video/studio";
import type { StageContext } from "../src/types";
import { FRAMES_SHEET, readReviewIndex, writeReviewMaterial, writeSheet } from "../src/video/review";
import { listOpportunities, eq, getSettings, repoRoot, schema, setSetting, type DB } from "./helpers";
import { pipeline, quickRenderVideo } from "./helpers";

/**
 * A film is made in one agent session with the film studio: the agent runs `./film …` whenever it wants (generated
 * images, sounds and music within the film's budget, renders with frames of the real MP4, stills), and decides when the
 * film is done. The studio runs in the worker; `./film` only passes requests and answers through files.
 */

const DEPTH = path.join(repoRoot(), "fixtures", "video", "capo-sheet-depth");
const INK = path.join(repoRoot(), "fixtures", "video", "capo-sheet");
const plan = (): FilmPlan => FilmPlanSchema.parse(JSON.parse(readFileSync(path.join(DEPTH, "treatment.json"), "utf8")));
const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).orderBy(schema.runs.id).all();
const eventsOf = (db: DB, jobId: number) => db.select().from(schema.events).where(eq(schema.events.jobId, jobId)).all().map((e) => e.text);
const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

let videos: string;
let recDir: string;
beforeEach(() => {
  videos = mkdtempSync(path.join(os.tmpdir(), "oe-studio-"));
  recDir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
  process.env.OE_VIDEOS_DIR = videos;
  cpSync(recordingsDir(), recDir, { recursive: true });
});
afterEach(() => {
  delete process.env.OE_VIDEOS_DIR;
  rmSync(videos, { recursive: true, force: true });
  rmSync(recDir, { recursive: true, force: true });
});

/** What a director would run in the studio to make the depth film: its images, sounds and music, then a render. */
function studioCommands(p: FilmPlan = plan()): string[] {
  const cmds = ["./film status"];
  for (const img of p.images) cmds.push(`./film image ${img.name} --json ${q(JSON.stringify(img))}`);
  for (const s of p.sounds) cmds.push(`./film sound ${s.name} --prompt ${q(s.prompt)} --sec ${s.duration_sec}`);
  cmds.push(`./film music --json ${q(JSON.stringify({ ...p.music, duration_sec: p.duration_sec, tempo_bpm: p.tempo_bpm }))}`);
  cmds.push("./film render --at 3");
  return cmds;
}

function recording(name: string, opts: { commands?: string[]; output?: unknown; siteDir?: string | null }): void {
  const base = JSON.parse(readFileSync(path.join(recDir, "demo-video.json"), "utf8"));
  const rec = {
    ...base,
    outputsByKey: undefined,
    siteDirByKey: undefined,
    commandsByKey: undefined,
    output: opts.output ?? JSON.parse(readFileSync(path.join(DEPTH, "output.json"), "utf8")),
    siteDir: opts.siteDir === null ? undefined : (opts.siteDir ?? "../video/capo-sheet-depth/video"),
    siteTarget: "video",
    commands: opts.commands ?? studioCommands(),
  };
  writeFileSync(path.join(recDir, `${name}.json`), JSON.stringify(rec));
}

async function filmPipeline(recordings: { fake: string | string[]; "fake-b": string | string[] }, render?: (input: RenderVideoInput) => ReturnType<typeof quickRenderVideo>) {
  const map = (video: string | string[]) => ({ scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", video, test_connection: "demo-test-connection", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit" });
  const p = await pipeline({ recordingsDir: recDir, recordings: { fake: map(recordings.fake), "fake-b": map(recordings["fake-b"]) } });
  setSetting(p.db, "videoMusic", { ...getSettings(p.db).videoMusic, provider: "fake" });
  setSetting(p.db, "videoMedia", { ...getSettings(p.db).videoMedia, provider: "fake" });
  setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
  requestScout(p.db);
  await p.scheduler.runUntilIdle({ timeoutMs: 30_000 });
  const seen: RenderVideoInput[] = [];
  const scheduler = new Scheduler({ db: p.db, runners: p.runners, runsDir: p.runsDir, workerId: "t", heartbeatMs: 50, renderVideo: async (input) => (seen.push(input), (render ?? quickRenderVideo)(input)) });
  await scheduler.detectAll();
  const pitch = listOpportunities(p.db).find((o) => o.state === "VERIFIED")!;
  return { ...p, scheduler, seen, pitch };
}

/** The quick stand-in renderer, plus a file in the videos dir when the film is clean (as the real one writes). */
async function renderWithFile(input: RenderVideoInput) {
  const r = await quickRenderVideo(input);
  if (r.file) writeFileSync(path.join(videosDir(), r.file), "mp4");
  return r;
}

describe("a film made in one session with the studio", () => {
  it("finds, commissions, renders and finishes the film itself, with every file in front of it", async () => {
    recording("film", {});
    const { db, scheduler, seen, pitch } = await filmPipeline({ fake: "film", "fake-b": "film" });
    const { job } = requestFilm(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 60_000 });
    const done = getJob(db, job.id)!;
    expect(done.status).toBe("done");

    // One agent run: no treatment, no production, no review rounds.
    const runs = runsOf(db, job.id);
    expect(runs.map((r) => [r.isRepair, r.promptVersion.split("@")[0]])).toEqual([[false, "video"]]);
    expect(runs[0]!.policy).toMatchObject({ web: "none", network: "none", shell: true, allowedCommands: ["./film"] });
    expect((runs[0]!.policy as { writePaths: string[] }).writePaths).toEqual(expect.arrayContaining(["video/**", "plan/**"]));

    // What the studio made is in the workdir, read-only, and kept on the job.
    const wd = runs[0]!.workdir;
    for (const f of ["assets/stand.jpg", "assets/stand.depth.png", "assets/capo.jpg", "assets/capo.cutout.png", "review/music.png"]) {
      expect(existsSync(path.join(wd, f)), f).toBe(true);
      expect(statSync(path.join(wd, f)).mode & 0o222, f).toBe(0);
    }
    expect(statSync(path.join(wd, "film")).mode & 0o222).toBe(0);
    const cues = JSON.parse(readFileSync(path.join(wd, "review", "music.json"), "utf8"));
    expect(cues.sections.map((s: { name: string }) => s.name)).toEqual(["hook", "pressure", "drop", "end"]);
    expect(cues.spectrum).toBeUndefined();
    const state = (done.payload as { studio: StudioState }).studio;
    expect(state.images.map((i) => i.name)).toEqual(["stand", "capo"]);
    expect(state.images[1]!.cutout).toBeTruthy();
    expect(state.sounds.map((s) => s.name)).toEqual(["page-turn", "clamp", "boom"]);
    expect(state.music).toMatchObject({ provider: "fake", durationSec: 20, tempoBpm: 96 });
    expect(state.renders).toBe(1);

    // The agent heard back from every call; the job's log has them.
    const events = eventsOf(db, job.id);
    expect(events.filter((e) => e.startsWith("Studio: ./film"))).toHaveLength(studioCommands().length);
    expect(events.find((e) => e.startsWith("Studio: ./film image capo"))).toMatch(/Made assets\/capo\.jpg, assets\/capo\.cutout\.png/);
    expect(events.find((e) => e.startsWith("Studio: ./film render"))).toMatch(/Render 1 of 10: clean/);
    expect(events.find((e) => e.startsWith("Studio: ./film music"))).toMatch(/→ Composed a fake track: 20 s at 9\d(\.\d)? BPM/);
    const tools = db.select().from(schema.events).where(eq(schema.events.jobId, job.id)).all().filter((e) => e.type === "tool").map((e) => e.text);
    expect(tools.find((t) => t.startsWith("shell: ./film status"))).toMatch(/→ exit 0: Budget: /);

    // The studio's render and the final check got the track, the images and the sounds.
    expect(seen).toHaveLength(2); // the stand-in writes no MP4, so the final check renders again
    for (const input of seen) {
      expect(input.music).toMatchObject({ provider: "fake" });
      expect(Object.keys(input.media!.files).sort()).toEqual(["capo.cutout.png", "capo.jpg", "stand.depth.png", "stand.jpg"]);
      expect(Object.keys(input.media!.sounds)).toEqual(["page-turn", "clamp", "boom"]);
    }
    const video = db.select().from(schema.videos).where(eq(schema.videos.jobId, job.id)).get()!;
    expect((video.report as { media: { images: string[] } }).media.images).toEqual(["stand", "capo"]);
  }, 120_000);

  it("reuses the studio's last clean render when the film didn't change after it: no second render", async () => {
    recording("film", { commands: ["./film render"], output: JSON.parse(readFileSync(path.join(INK, "output.json"), "utf8")), siteDir: "../video/capo-sheet/video" });
    const { db, scheduler, seen, pitch } = await filmPipeline({ fake: "film", "fake-b": "film" }, renderWithFile);
    // The ink film is scored with the kit: no music model, so no track is required of it.
    setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "off" });
    const { job } = requestFilm(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 60_000 });
    expect(getJob(db, job.id)!.status).toBe("done");
    expect(seen).toHaveLength(1);
    expect(eventsOf(db, job.id)).toContain("Final check: the studio's last clean render is this film exactly as it is now: reused (no second render).");
    expect(db.select().from(schema.videos).where(eq(schema.videos.jobId, job.id)).get()!.file).toBe(`job-${job.id}.mp4`);
  }, 60_000);

  it("keeps what the studio made across a failover: the next harness finds it in its workdir, nothing is made twice", async () => {
    recording("film-broken", { output: { title: "no" } });
    recording("film-after", { commands: ["./film status"] });
    const { db, scheduler, pitch } = await filmPipeline({ fake: "film-broken", "fake-b": "film-after" });
    const { job } = requestFilm(db, pitch.id);
    const ledgers = () => (existsSync(mediaDir()) ? readdirSync(mediaDir()).filter((f) => f.endsWith(".json")).length : 0);
    await scheduler.runUntilIdle({ timeoutMs: 90_000 });
    const done = getJob(db, job.id)!;
    expect(done.status).toBe("done");
    const runs = runsOf(db, job.id);
    expect(runs.map((r) => `${r.harnessId}${r.isRepair ? ":repair" : ""}`)).toEqual(["fake", "fake:repair", "fake-b"]);
    expect(runs[2]!.workdir).not.toBe(runs[0]!.workdir);
    for (const f of ["assets/stand.jpg", "assets/capo.cutout.png", "review/music.json"]) expect(existsSync(path.join(runs[2]!.workdir, f)), f).toBe(true);
    const events = eventsOf(db, job.id);
    expect(events).toContain("Studio: 2 image(s), 3 sound(s) and a music track already made for this film are in the new workdir.");
    // The repair run asked for the same media again: all from the cache.
    expect(ledgers()).toBe(2 + 1 + 1 + 3); // two images, a cutout, a depth map, three sounds: each made once
    expect((done.payload as { studio: StudioState }).studio.images).toHaveLength(2);
    expect((done.payload as { failedOn: string[] }).failedOn).toEqual(["fake"]);
  }, 120_000);
});

describe("the studio's commands", () => {
  async function setup(opts: { media?: "fake" | "off"; music?: "fake" | "off" | "elevenlabs" } = {}) {
    const p = await pipeline();
    setSetting(p.db, "videoMusic", { ...getSettings(p.db).videoMusic, provider: opts.music ?? "fake" });
    setSetting(p.db, "videoMedia", { ...getSettings(p.db).videoMedia, provider: opts.media ?? "fake" });
    setSetting(p.db, "autoChain", { ...getSettings(p.db).autoChain, video: false });
    requestScout(p.db);
    await p.scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = listOpportunities(p.db).find((o) => o.state === "VERIFIED")!;
    const { job } = requestFilm(p.db, pitch.id);
    const workdir = mkdtempSync(path.join(os.tmpdir(), "oe-studio-wd-"));
    const ctx = { db: p.db, job: getJob(p.db, job.id)!, settings: getSettings(p.db), now: new Date(), today: "2026-10-10", renderVideo: quickRenderVideo } as StageContext;
    const run = (...argv: string[]) => runStudioCommand(ctx, workdir, argv, () => undefined);
    return { ...p, ctx, workdir, run, jobId: job.id };
  }

  it("refuses what would take the film over its budget before any call, and says what is left", async () => {
    const key = process.env.ELEVENLABS_API_KEY;
    process.env.ELEVENLABS_API_KEY = "test-key-not-used";
    try {
      const { run, jobId } = await setup({ music: "elevenlabs" });
      // $0.18 of the film's $0.20 already spent.
      mkdirSync(mediaDir(), { recursive: true });
      writeFileSync(path.join(mediaDir(), "spent.json"), JSON.stringify({ hash: "spent", provider: "fal", paid: true, endpoint: "x", usd: 0.18, files: [], urls: [], createdAt: new Date().toISOString(), jobId }));
      const brief = { ...plan().music, duration_sec: 20, tempo_bpm: 96 };
      const r = await run("music", "--json", JSON.stringify(brief));
      expect(r.exit).toBe(1);
      expect(r.text).toMatch(/Not made: the track costs \$0\.050 and \$0\.18 of the film's \$0\.20 is spent/);
      expect((await run("status")).text).toMatch(/Budget: \$0\.18 spent of \$0\.20 for this film \(\$0\.020 left\)/);
    } finally {
      if (key === undefined) delete process.env.ELEVENLABS_API_KEY;
      else process.env.ELEVENLABS_API_KEY = key;
    }
  }, 60_000);

  it("makes every film have a music track while one can be made, and lets go when it can't", async () => {
    const { run, ctx, db, jobId } = await setup();
    const empty: StudioState = { music: null, images: [], sounds: [], renders: 0, lastRender: null, down: {} };
    expect(trackRequired(ctx, empty, 18)).toMatch(/no music track: every film is cut to one/);
    expect((await run("music", "off")).text).toMatch(/Every film has a music track/);
    const brief = { ...plan().music, duration_sec: 20, tempo_bpm: 96 };
    expect((await run("music", "--json", JSON.stringify(brief))).exit).toBe(0);
    expect(trackRequired(ctx, currentStudio(db, jobId), 20)).toBeNull();
    // The music service failed for this film: the kit scores it.
    expect(trackRequired(ctx, { ...empty, down: { music: "402 payment required" } }, 18)).toBeNull();
    // Music off in Settings.
    expect(trackRequired({ ...ctx, settings: { ...ctx.settings, videoMusic: { ...ctx.settings.videoMusic, provider: "off" } } }, empty, 18)).toBeNull();
  }, 60_000);

  it("doesn't ask for a track the film's budget can't pay for", async () => {
    const key = process.env.ELEVENLABS_API_KEY;
    process.env.ELEVENLABS_API_KEY = "test-key-not-used";
    try {
      const { ctx, jobId } = await setup({ music: "elevenlabs" });
      const empty: StudioState = { music: null, images: [], sounds: [], renders: 0, lastRender: null, down: {} };
      expect(trackRequired(ctx, empty, 20)).toMatch(/no music track/);
      mkdirSync(mediaDir(), { recursive: true });
      writeFileSync(path.join(mediaDir(), "spent.json"), JSON.stringify({ hash: "spent", provider: "fal", paid: true, endpoint: "x", usd: 0.18, files: [], urls: [], createdAt: new Date().toISOString(), jobId }));
      expect(trackRequired(ctx, empty, 20)).toBeNull();
    } finally {
      if (key === undefined) delete process.env.ELEVENLABS_API_KEY;
      else process.env.ELEVENLABS_API_KEY = key;
    }
  }, 60_000);

  it("keeps music on: a refused brief is rewritten, a failed service hands over to the other one", async () => {
    const keys = { e: process.env.ELEVENLABS_API_KEY, f: process.env.FAL_KEY };
    process.env.ELEVENLABS_API_KEY = "test-key-not-used";
    process.env.FAL_KEY = "test-key-not-used";
    const replies: Array<[string, number, string]> = [
      ["elevenlabs", 400, '{"detail":{"message":"Your composition plan appears to have violated our Terms of Service."}}'],
      ["elevenlabs", 402, '{"detail":"payment required"}'],
      ["fal", 401, '{"detail":"bad key"}'],
    ];
    const hosts: string[] = [];
    vi.stubGlobal("fetch", async (url: string | URL) => {
      const host = String(url).includes("elevenlabs") ? "elevenlabs" : "fal";
      hosts.push(host);
      const [want, status, body] = replies.shift()!;
      expect(host).toBe(want);
      return new Response(body, { status });
    });
    try {
      const { run, ctx, db, jobId } = await setup({ music: "elevenlabs" });
      const brief = { ...plan().music, duration_sec: 20, tempo_bpm: 96 };
      const refused = await run("music", "--json", JSON.stringify(brief));
      expect(refused.text).toMatch(/refused this brief[\s\S]*Nothing was spent\. Write it again/);
      expect(currentStudio(db, jobId).down).toEqual({ musicRefusals: 1 });
      expect(trackRequired(ctx, currentStudio(db, jobId), 20)).toMatch(/no music track/);
      // ElevenLabs is out of credits: fal is tried at once, in the same call; it refuses its key too, so music is off.
      const failed = await run("music", "--json", JSON.stringify(brief));
      expect(hosts).toEqual(["elevenlabs", "elevenlabs", "fal"]);
      expect(failed.text).toMatch(/not available for this film: fal refused the key/);
      expect(currentStudio(db, jobId).down.musicFailed).toEqual(["elevenlabs", "fal"]);
      expect(trackRequired(ctx, currentStudio(db, jobId), 20)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      for (const [name, v] of [["ELEVENLABS_API_KEY", keys.e], ["FAL_KEY", keys.f]] as const) {
        if (v === undefined) delete process.env[name];
        else process.env[name] = v;
      }
    }
  }, 60_000);

  it("says what in output.json won't pass before the agent finishes, not the fields it hasn't written yet", async () => {
    const { run, workdir } = await setup();
    writeFileSync(path.join(workdir, "output.json"), JSON.stringify({ duration_sec: 18, fonts: [], hook: "x".repeat(400) }));
    const status = await run("status");
    expect(status.text).toMatch(/output\.json won't pass as it is[\s\S]*- hook: Too big/);
    expect(status.text).not.toMatch(/received undefined/);
  }, 60_000);

  it("makes an image from earlier ones with the edit model, so a subject is placed in its scene rather than pasted", async () => {
    const { run, ctx, workdir } = await setup();
    expect((await run("image", "hall", "--prompt", "An empty home hallway at night with a small rug, high corner camera angle", "--model", "krea-2-large")).exit).toBe(0);
    expect((await run("image", "dog", "--prompt", "A short-haired dog standing in profile on a plain grey background, soft light")).exit).toBe(0);
    const r = await run("image", "dog-in-hall", "--edit", "hall,dog", "--prompt", "The dog from image 2 lying on the rug in image 1, lit by the hallway's light, same lens and grain", "--depth");
    expect(r.exit).toBe(0);
    expect(r.text).toMatch(/Made assets\/dog-in-hall\.jpg, assets\/dog-in-hall\.depth\.png/);
    expect(existsSync(path.join(workdir, "assets", "dog-in-hall.jpg"))).toBe(true);
    const made = currentStudio(ctx.db, ctx.job.id).images;
    expect(made.find((i) => i.name === "dog-in-hall")!.model).toBe("flux-3-edit");
    // The request names the two earlier images, in order, by their cached results (no new generation of them).
    const ledger = readdirSync(mediaDir()).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(mediaDir(), f), "utf8")));
    const edit = ledger.find((l) => l.endpoint === "blackforestlabs/flux-3/edit-image");
    const hashes = ["hall", "dog"].map((n) => made.find((i) => i.name === n)!.hash);
    expect(edit.request).toMatchObject({ image_urls: hashes.map((h) => `ref:${h}`), aspect_ratio: "9:16", resolution: "1k" });
    expect(edit.request.prompt).toMatch(/No text, no lettering/);
    // What doesn't fit together is explained.
    expect((await run("image", "x", "--edit", "cat", "--prompt", "The cat from image 1 on the rug, same light and grain")).text).toMatch(/--edit cat: there is no image of that name yet \(hall, dog, dog-in-hall\)/);
    expect((await run("image", "x", "--edit", "hall", "--model", "krea-2", "--prompt", "The same hallway with the lights off, moonlight only")).text).toMatch(/edit_of needs an edit model \(flux-3-edit\), not krea-2/);
    expect((await run("image", "x", "--model", "flux-3-edit", "--prompt", "The same hallway with the lights off, moonlight only")).text).toMatch(/give edit_of/);
    expect((await run("image", "x", "--edit", "hall", "--style-of", "dog", "--prompt", "The same hallway with the lights off, moonlight only")).text).toMatch(/an edit takes no style_of/);
    expect((await run("help")).text).toContain("--edit <image>[,<image>…]");
  }, 60_000);

  it("checks what it is asked for and explains what's wrong", async () => {
    const { run } = await setup();
    expect((await run("image", "hero", "--prompt", "short")).text).toMatch(/The image isn't right yet:[\s\S]*prompt/);
    expect((await run("image", "hero", "--prompt", "A Garmin watch on a wrist, close-up, studio light, plain background")).text).toMatch(/"garmin" is a third-party name/i);
    expect((await run("image", "two", "--prompt", "A paper boat on a dark pond, top view, soft light", "--style-of", "one")).text).toMatch(/there is no image of that name yet/);
    const brief = { ...plan().music, duration_sec: 20, tempo_bpm: 96 };
    brief.sections![0]!.duration_sec = 6;
    expect((await run("music", "--json", JSON.stringify(brief))).text).toMatch(/the sections add up to 21\.6 s but duration_sec is 20/);
    expect((await run("music", "--json", JSON.stringify({ ...brief, duration_sec: 30 }))).text).toMatch(/duration_sec/);
    expect((await run("render")).text).toMatch(/output\.json: output\.json does not exist\. A render needs at least duration_sec and fonts/);
    expect((await run("dance")).text).toMatch(/Unknown command "dance"/);
    expect((await run("help")).text).toContain("./film image <name>");
  }, 60_000);

  it("says plainly when the film can't have images, sounds or music, so the agent works in code and with the kit", async () => {
    const { run } = await setup({ media: "off", music: "off" });
    expect((await run("image", "hero", "--prompt", "A paper boat on a dark pond, top view, soft light")).text).toMatch(/Images can't be generated for this film \(generated media is off in Settings\)/);
    expect((await run("music", "plan/music.json")).text).toMatch(/No music track can be made for this film \(music is off in Settings\)/);
    expect((await run("help")).text).not.toContain("./film image");
  }, 60_000);

  it("never shows ./film a half-written heartbeat (an empty read looked like a stopped studio)", async () => {
    const { ctx, workdir } = await setup();
    const studio = serveStudio(ctx, { workdir, runId: 0 });
    // Another process, like ./film: reads the heartbeat as fast as it can while the studio keeps beating.
    const reader = `const fs = require("fs"); let bad = 0, n = 0; const end = Date.now() + 3000;
      while (Date.now() < end) { n++; try { const at = Number(fs.readFileSync(process.argv[1], "utf8")); if (!(at > 0)) bad++; } catch { bad++; } }
      console.log(JSON.stringify({ n, bad }));`;
    try {
      const out = await new Promise<string>((resolve, reject) =>
        execFile(process.execPath, ["-e", reader, path.join(workdir, ".studio", "alive")], (err, stdout) => (err ? reject(err) : resolve(stdout))),
      );
      const { n, bad } = JSON.parse(out) as { n: number; bad: number };
      expect(n).toBeGreaterThan(1000);
      expect(bad).toBe(0);
    } finally {
      await studio.close();
    }
  }, 60_000);

  it("talks to ./film through files: answers, a request still working, and a studio that isn't running", async () => {
    const { ctx, workdir, db } = await setup();
    cpSync(path.join(INK, "video"), path.join(workdir, "video"), { recursive: true });
    cpSync(path.join(INK, "output.json"), path.join(workdir, "output.json"));
    writeFileSync(path.join(workdir, "film"), readStudioCommand());
    chmodSync(path.join(workdir, "film"), 0o555);
    // A slow render: longer than one call waits.
    const slow = { ...ctx, renderVideo: async (input: RenderVideoInput) => (await new Promise((r) => setTimeout(r, 7_000)), quickRenderVideo(input)) };
    const studio = serveStudio(slow, { workdir, runId: 0 });
    const film = (...args: string[]) =>
      new Promise<{ code: number; out: string }>((resolve) =>
        execFile("./film", args, { cwd: workdir, env: { PATH: process.env.PATH ?? "", FILM_WAIT_SEC: "5" } }, (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` })),
      );
    try {
      const status = await film("status");
      expect(status.code).toBe(0);
      expect(status.out).toMatch(/^Budget: /);
      const first = await film("render");
      expect(first.code).toBe(75);
      const id = /Run `\.\/film wait ([a-z0-9-]+)`/.exec(first.out)?.[1];
      expect(id).toBeDefined();
      const after = await film("wait", id!);
      expect(after.code).toBe(0);
      expect(after.out).toMatch(/Render 1 of 10: clean/);
    } finally {
      await studio.close();
    }
    const gone = await film("status");
    expect(gone.code).toBe(2);
    expect(gone.out).toMatch(/The studio is not running/);
    expect(eventsOf(db, ctx.job.id).filter((e) => e.startsWith("Studio: ./film"))).toHaveLength(2);
    // The repair run serves the same workdir: requests the first run already answered are not run again.
    const repair = serveStudio(ctx, { workdir, runId: 0 });
    await new Promise((r) => setTimeout(r, 600));
    await repair.close();
    expect(eventsOf(db, ctx.job.id).filter((e) => e.startsWith("Studio: ./film"))).toHaveLength(2);
    rmSync(workdir, { recursive: true, force: true });
  }, 60_000);

  it("gives the agent the goal, the studio and the rules, with nothing left unfilled, whatever it can generate", async () => {
    for (const means of ["fake", "off"] as const) {
      const { ctx } = await setup({ media: means, music: means });
      const vars = videoStage.promptVars(ctx);
      const prompt = renderPrompt(readFileSync(path.join(repoRoot(), "prompts", "video.md"), "utf8"), { ...vars, output_path: "output.json", output_schema: "{}" });
      expect(prompt).not.toMatch(/\{(today|product_name|opportunity_json|product_card|digest_json|notice|min_sec|max_sec|trademarks|film_forms|dealt_forms|wild_cards|recent_films|means|already_made|studio_help|max_renders|image_craft|figures|sound_section|video_contract|fonts|direction)\}/);
      expect(prompt).toContain("the piece that opens your showreel");
      expect(prompt).toContain("And it must sell, with a story.");
      expect(prompt).toContain("./film render [--at 2.5,9]");
      expect(prompt).toContain("You have 10 full renders for this film");
      expect(prompt).toContain("No testimonials");
      if (means === "fake") {
        expect(prompt).toContain("./film image <name>");
        expect(prompt).toContain("Figures come from the image model, never from code.");
        expect(prompt).toContain("**A music track** is composed for this film");
        expect(prompt).toContain("Never words, letters, logos, screens with");
      } else {
        expect(prompt).not.toContain("./film image");
        expect(prompt).toContain("**No images or sound effects** can be generated for this film (generated media is off in Settings)");
        expect(prompt).toContain("no images can be generated for this film, so make one that needs no figures");
      }
    }
  }, 90_000);
});

describe("the studio on a real render", () => {
  it("renders the film, leaves frames and cut strips of the MP4 to look at, and the final check reuses that render", async () => {
    const map = { scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", video: "film-real", test_connection: "demo-test-connection", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit" };
    recording("film-real", { commands: ["./film render --at 3"], output: JSON.parse(readFileSync(path.join(INK, "output.json"), "utf8")), siteDir: "../video/capo-sheet/video" });
    const { db, scheduler } = await pipeline({ realVideo: true, recordingsDir: recDir, recordings: { fake: map, "fake-b": map } });
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "off" });
    setSetting(db, "videoMedia", { ...getSettings(db).videoMedia, provider: "off" });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = listOpportunities(db).find((o) => o.state === "VERIFIED")!;
    const { job } = requestFilm(db, pitch.id);
    await scheduler.runUntilIdle({ timeoutMs: 400_000 });
    expect(getJob(db, job.id)!.status).toBe("done");
    const wd = runsOf(db, job.id)[0]!.workdir;
    const index = readReviewIndex(wd)!;
    expect(index.duration_sec).toBe(24);
    expect(index.frames.some((f) => f.t === 3 && f.why === "you asked to look closer")).toBe(true);
    expect(index.cuts.length).toBeGreaterThanOrEqual(3);
    for (const f of [...index.frames, ...index.cuts]) expect(existsSync(path.join(wd, f.file)), f.file).toBe(true);
    expect(index.loudness_per_sec).toHaveLength(24);
    expect(existsSync(path.join(videos, `job-${job.id}.mp4`))).toBe(true);
    expect(eventsOf(db, job.id)).toContain("Final check: the studio's last clean render is this film exactly as it is now: reused (no second render).");
  }, 450_000);
});

describe("review material", () => {
  it("takes stills and cut strips from the rendered MP4", async () => {
    const workdir = mkdtempSync(path.join(os.tmpdir(), "oe-review-wd-"));
    const mp4 = path.join(videos, "job-7.mp4");
    const made = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30", "-t", "8", "-pix_fmt", "yuv420p", mp4]);
    expect(made.status).toBe(0);
    const index = await writeReviewMaterial(workdir, mp4, { durationSec: 8, scenes: [0, 3, 6], closer: [4.25], loudness: [-20, -18] });
    expect(index.frames.map((f) => f.t)).toEqual([0, 1, 4, 4.25, 7, 7.95]);
    expect(index.cuts.map((c) => [c.t, c.from, c.to])).toEqual([
      [3, 2.7, 3.6],
      [6, 5.7, 6.6],
    ]);
    for (const f of [...index.frames, ...index.cuts]) expect(existsSync(path.join(workdir, f.file)), f.file).toBe(true);
    expect(readReviewIndex(workdir)?.loudness_per_sec).toEqual([-20, -18]);
    // All the frames on one sheet: rows of five 360 px cells (in a 4 px frame), the last row filled out.
    expect(readReviewIndex(workdir)?.sheet).toBe(FRAMES_SHEET);
    const probe = spawnSync(ffmpegPath(), ["-hide_banner", "-i", path.join(workdir, FRAMES_SHEET)], { encoding: "utf8" });
    expect(probe.stderr).toMatch(/1840x1296/);
    expect(await writeSheet([path.join(workdir, index.frames[0]!.file)], path.join(workdir, "one.jpg"))).toBe(true);
    rmSync(workdir, { recursive: true, force: true });
  }, 60_000);
});
