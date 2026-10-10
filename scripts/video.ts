/**
 * Renders a video composition folder (video/ + output.json, like fixtures/video/<name>/) without the pipeline.
 *   pnpm video:render fixtures/video/told                 → data/videos/told.mp4 (+ .jpg poster)
 *   pnpm video:render fixtures/video/told --stills 1,5,9  → PNG stills in data/videos/stills/
 *   pnpm video:render fixtures/video/told --check         → the checks only (no encode)
 *   pnpm video:render fixtures/video/told --pitch 52      → render it as that pitch's current video (in OE_DB_PATH),
 *                                                           recorded as a finished Video job by hand (no agent run)
 * A composition whose output.json has a `music` brief plays a generated track (cached in data/videos/music/):
 *   --music fal (Lyria 3 Pro, the default when FAL_KEY is set; a paid call), --music elevenlabs (needs
 *   ELEVENLABS_API_KEY and a paid plan), --music fake (a synthetic track),
 *   or --music <audio file> (a track you already have, analysed against the brief's sections).
 * A folder with a treatment.json (the images, sounds and music brief of a film on generated media) takes its music
 * brief from it, and its images and sounds:
 *   --media fal (the default when FAL_KEY is set; paid calls within the treatment's budget, cached in
 *   data/videos/media/) or --media fake (local stand-ins, no call).
 * The lint runs against the pitch page metadata in landing.json next to output.json when present.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { FilmPlanSchema, PageLandingSchema, VideoOutputSchema, createVideo, dbPath, getPitch, loadRootEnv, nowIso, openDb, resolveFromRoot, schema, systemEvent, eq, type PageLanding, type VideoOutput } from "@oe/core";
import { readSiteDir } from "../packages/stages/src/landing/site-dir";
import { FAL_MUSIC, MUSIC_KEY_ENV, elevenLabsProvider, falMusicProvider, ensureMusic, fakeMusicProvider, fileMusicProvider, musicBriefErrors, trackPcm, type MusicProvider } from "../packages/stages/src/video/music";
import { renderVideo, videoStills, videosDir, type FilmMediaInput, type RenderVideoInput } from "../packages/stages/src/video/render";
import { FAL_KEY_ENV, estimateFilm, falBackend, fakeMediaBackend, filmAssetFiles, produceFilmMedia, soundPcm, usd } from "../packages/stages/src/video/media";
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
const dir = resolveFromRoot(args.find((a) => !a.startsWith("--")) ?? "fixtures/video/told");
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : (args[i + 1] ?? "");
};
const output = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(dir, "output.json"), "utf8")));
const treatmentFile = path.join(dir, "treatment.json");
const treatment = existsSync(treatmentFile) ? FilmPlanSchema.parse(JSON.parse(readFileSync(treatmentFile, "utf8"))) : null;
// A film on generated media: the track comes from the treatment's brief.
if (treatment?.music && !output.music) output.music = treatment.music;
const site = readSiteDir(path.join(dir, "video"));
if (site.errors.length) throw new Error(site.errors.join("\n"));
const name = flag("name") ?? path.basename(dir);
const stills = flag("stills");
loadRootEnv();

/** The film's music track, when output.json has a brief. */
async function musicFor(out: VideoOutput): Promise<RenderVideoInput["music"]> {
  if (!out.music) return undefined;
  const choice = flag("music") ?? (process.env[FAL_MUSIC.keyEnv] ? "fal" : process.env[MUSIC_KEY_ENV] ? "elevenlabs" : "");
  if (!choice) throw new Error(`output.json has a music brief: pass --music fal (needs ${FAL_MUSIC.keyEnv} in .env), --music elevenlabs (needs ${MUSIC_KEY_ENV}), --music fake or --music <audio file>`);
  const errors = musicBriefErrors(out.music, out.duration_sec);
  if (errors.length) throw new Error(errors.join("\n"));
  let provider: MusicProvider;
  let trackUsd = 0;
  if (choice === "fake") provider = fakeMusicProvider();
  else if (choice === "fal") {
    const key = process.env[FAL_MUSIC.keyEnv];
    if (!key) throw new Error(`--music fal needs ${FAL_MUSIC.keyEnv} in .env`);
    provider = falMusicProvider({ apiKey: key });
    trackUsd = FAL_MUSIC.usdPerTrack;
  } else if (choice === "elevenlabs") {
    const key = process.env[MUSIC_KEY_ENV];
    if (!key) throw new Error(`--music elevenlabs needs ${MUSIC_KEY_ENV} in .env`);
    provider = elevenLabsProvider({ apiKey: key, model: flag("music-model") ?? "music_v2_5" });
    trackUsd = Math.round((out.duration_sec / 60) * 0.15 * 10000) / 10000;
  } else provider = fileMusicProvider(path.resolve(choice));
  const track = await ensureMusic(provider, { brief: out.music, bpm: out.tempo_bpm, durationSec: out.duration_sec }, { jobId: scriptJobId, usd: trackUsd });
  musicSpentUsd = track.generated ? trackUsd : 0;
  const c = track.cues;
  console.log(`music: ${track.generated ? "new" : "cached"} ${track.provider} track ${track.hash} · ${c.bpm} BPM · ${c.sections.map((s) => `${s.name}@${s.start}`).join(" ")} · hits ${c.hits.map((h) => h.t).join(" ")}`);
  return { cues: c, track: trackPcm(track.file, out.duration_sec), provider: track.provider, hash: track.hash, generated: track.generated };
}
let musicSpentUsd = 0;
/** Spend from this script is ledgered under a stable pseudo job per folder (negative: never a real job). */
const scriptJobId = -(Number.parseInt(createHash("sha256").update(path.relative(resolveFromRoot("."), dir)).digest("hex").slice(0, 7), 16) % 1_000_000) - 1;
const music = await musicFor(output);

/** The treatment's images and sounds, generated or from the cache. */
async function mediaFor(): Promise<FilmMediaInput | undefined> {
  if (!treatment || (!treatment.images.length && !treatment.sounds.length)) return undefined;
  const choice = flag("media") ?? (process.env[FAL_KEY_ENV] ? "fal" : "");
  if (!choice) throw new Error(`treatment.json lists images and sounds: pass --media fal (needs ${FAL_KEY_ENV} in .env) or --media fake`);
  const backend = choice === "fake" ? fakeMediaBackend() : falBackend({ apiKey: process.env[FAL_KEY_ENV] ?? "" });
  if (choice !== "fake" && !process.env[FAL_KEY_ENV]) throw new Error(`--media fal needs ${FAL_KEY_ENV} in .env`);
  const est = estimateFilm(treatment, { musicUsd: musicSpentUsd || null });
  console.log(`media: estimated ${usd(est.total)} · ${est.lines.map((l) => `${l.item} ${usd(l.usd)}`).join(" · ")}`);
  const made = await produceFilmMedia(backend, treatment, { jobId: scriptJobId, budgetUsd: Number(flag("budget") ?? 0.2), onProgress: (n) => console.log(`media: ${n}`) });
  console.log(`media: ${made.images.length} image(s), ${made.sounds.length} sound(s), spent now ${usd(made.spentUsd)}${made.skipped.length ? ` · skipped: ${made.skipped.join("; ")}` : ""}`);
  for (const i of made.images) console.log(`  ${i.name}: ${i.width}×${i.height} ${i.palette.join(" ")} → ${i.file}`);
  return {
    files: filmAssetFiles(made),
    assets: Object.fromEntries(made.images.map((i) => [i.name, { width: i.width, height: i.height, cutout: !!i.cutout, depth: !!i.depth }])),
    sounds: soundPcm(made.sounds),
  };
}
const media = await mediaFor();

if (stills !== undefined) {
  const times = stills.split(",").map(Number);
  const shots = await videoStills(site.files, output.fonts, times, { music: music?.cues ?? null, media });
  const out = path.join(videosDir(), "stills");
  mkdirSync(out, { recursive: true });
  shots.forEach((png, i) => writeFileSync(path.join(out, `${name}-${times[i]!.toFixed(2).padStart(5, "0")}.png`), png));
  console.log(`${shots.length} stills in ${out}`);
} else if (flag("pitch") !== undefined) {
  const db = openDb(dbPath());
  const pitch = getPitch(db, Number(flag("pitch")));
  if (!pitch) throw new Error(`pitch ${flag("pitch")} not found in ${dbPath()}`);
  const landing = PageLandingSchema.parse(pitch.landing);
  // A finished job by hand (never queued, so no worker picks it up): the video's file is named after it.
  const at = nowIso();
  const job = db
    .insert(schema.jobs)
    .values({ stage: "video", status: "done", opportunityId: pitch.opportunityId, payload: { pitchId: pitch.id, manual: path.relative(resolveFromRoot("."), dir) }, idempotencyKey: `video:manual:${pitch.id}:${at}`, createdAt: at, updatedAt: at, startedAt: at, finishedAt: at })
    .returning()
    .get();
  const report = await renderVideo({ files: site.files, fonts: output.fonts, landing, trademarks: [], durationSec: output.duration_sec, name: `job-${job.id}`, music, media });
  if (report.errors.length || !report.file) {
    db.update(schema.jobs).set({ status: "failed", lastError: report.errors.join("; ") }).where(eq(schema.jobs.id, job.id)).run();
    throw new Error(report.errors.join("\n"));
  }
  const video = db.transaction((tx) => {
    const v = createVideo(tx, { opportunityId: pitch.opportunityId, pitchId: pitch.id, output, files: site.files, report: report as unknown as Record<string, unknown>, file: report.file!, poster: report.poster ?? null, durationSec: report.durationSec ?? output.duration_sec, jobId: job.id });
    tx.update(schema.jobs).set({ result: { videoId: v.id, pitchId: pitch.id, file: report.file, manual: true } }).where(eq(schema.jobs.id, job.id)).run();
    return v;
  });
  systemEvent(db, job.id, `Video rendered by hand from ${path.relative(resolveFromRoot("."), dir)} (no agent run): ${report.file}.`);
  console.log(`video #${video.id} for pitch #${pitch.id} (opportunity #${pitch.opportunityId}) → ${path.join(videosDir(), report.file)}`);
} else {
  const landingFile = path.join(dir, "landing.json");
  const landing = (existsSync(landingFile) ? JSON.parse(readFileSync(landingFile, "utf8")) : { product_name: output.title, headline: output.title, headline_b: null, meta_description: "", fake_door: { enabled: false, button_label: "" } }) as PageLanding;
  let last = -1;
  const report = await renderVideo({
    files: site.files,
    fonts: output.fonts,
    landing,
    trademarks: [],
    durationSec: output.duration_sec,
    music,
    media,
    name: args.includes("--check") ? undefined : name,
    frameStep: Number(flag("step") ?? 1),
    onProgress: (done, total) => {
      const pct = Math.floor((100 * done) / total);
      if (pct >= last + 10) process.stdout.write(`${(last = pct)}% `);
    },
  });
  console.log(`\n${report.errors.length ? "FAIL" : "OK"} in ${(report.renderMs / 1000).toFixed(1)} s · ${report.frames} frames · audio ${report.audio ? `peak ${report.audio.peak.toFixed(2)} rms ${report.audio.rms.toFixed(3)}` : "none"}`);
  if (report.audio) console.log(`loudness per second (dBFS RMS): ${report.audio.perSec.join(" ")}`);
  for (const e of report.errors) console.log(`  ✗ ${e}`);
  for (const w of report.warnings) console.log(`  ! ${w}`);
  if (report.file) console.log(`→ ${path.join(videosDir(), report.file)} (${Math.round((report.bytes ?? 0) / 1000)} KB)`);
  if (report.errors.length) process.exitCode = 1;
}
