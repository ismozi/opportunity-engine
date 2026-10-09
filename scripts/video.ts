/**
 * Renders a video composition folder (video/ + output.json, like fixtures/video/<name>/) without the pipeline.
 *   pnpm video:render fixtures/video/told                 → data/videos/told.mp4 (+ .jpg poster)
 *   pnpm video:render fixtures/video/told --stills 1,5,9  → PNG stills in data/videos/stills/
 *   pnpm video:render fixtures/video/told --check         → the checks only (no encode)
 *   pnpm video:render fixtures/video/told --pitch 52      → render it as that pitch's current video (in OE_DB_PATH),
 *                                                           recorded as a finished Video job by hand (no agent run)
 * A composition whose output.json has a `music` brief plays a generated track (cached in data/videos/music/):
 *   --music elevenlabs (the default when ELEVENLABS_API_KEY is set; a paid call), --music fake (a synthetic track),
 *   or --music <audio file> (a track you already have, analysed against the brief's sections).
 * The lint runs against the pitch page metadata in landing.json next to output.json when present.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { PageLandingSchema, VideoOutputSchema, createVideo, dbPath, getPitch, loadRootEnv, nowIso, openDb, resolveFromRoot, schema, systemEvent, eq, type PageLanding, type VideoOutput } from "@oe/core";
import { readSiteDir } from "../packages/stages/src/landing/site-dir";
import { MUSIC_KEY_ENV, elevenLabsProvider, ensureMusic, fakeMusicProvider, fileMusicProvider, musicBriefErrors, trackPcm, type MusicProvider } from "../packages/stages/src/video/music";
import { renderVideo, videoStills, videosDir, type RenderVideoInput } from "../packages/stages/src/video/render";

const args = process.argv.slice(2);
const dir = resolveFromRoot(args.find((a) => !a.startsWith("--")) ?? "fixtures/video/told");
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : (args[i + 1] ?? "");
};
const output = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(dir, "output.json"), "utf8")));
const site = readSiteDir(path.join(dir, "video"));
if (site.errors.length) throw new Error(site.errors.join("\n"));
const name = flag("name") ?? path.basename(dir);
const stills = flag("stills");
loadRootEnv();

/** The film's music track, when output.json has a brief. */
async function musicFor(out: VideoOutput): Promise<RenderVideoInput["music"]> {
  if (!out.music) return undefined;
  const choice = flag("music") ?? (process.env[MUSIC_KEY_ENV] ? "elevenlabs" : "");
  if (!choice) throw new Error(`output.json has a music brief: pass --music elevenlabs (needs ${MUSIC_KEY_ENV} in .env), --music fake or --music <audio file>`);
  const errors = musicBriefErrors(out.music, out.duration_sec);
  if (errors.length) throw new Error(errors.join("\n"));
  let provider: MusicProvider;
  if (choice === "fake") provider = fakeMusicProvider();
  else if (choice === "elevenlabs") {
    const key = process.env[MUSIC_KEY_ENV];
    if (!key) throw new Error(`--music elevenlabs needs ${MUSIC_KEY_ENV} in .env`);
    provider = elevenLabsProvider({ apiKey: key, model: flag("music-model") ?? "music_v2_5" });
  } else provider = fileMusicProvider(path.resolve(choice));
  const track = await ensureMusic(provider, { brief: out.music, bpm: out.tempo_bpm, durationSec: out.duration_sec });
  const c = track.cues;
  console.log(`music: ${track.generated ? "new" : "cached"} ${track.provider} track ${track.hash} · ${c.bpm} BPM · ${c.sections.map((s) => `${s.name}@${s.start}`).join(" ")} · hits ${c.hits.map((h) => h.t).join(" ")}`);
  return { cues: c, track: trackPcm(track.file, out.duration_sec), provider: track.provider, hash: track.hash, generated: track.generated };
}
const music = await musicFor(output);

if (stills !== undefined) {
  const times = stills.split(",").map(Number);
  const shots = await videoStills(site.files, output.fonts, times, { music: music?.cues ?? null });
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
  const report = await renderVideo({ files: site.files, fonts: output.fonts, landing, trademarks: [], durationSec: output.duration_sec, name: `job-${job.id}`, music });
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
