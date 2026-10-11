import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  PageLandingSchema,
  eq,
  getJob,
  getOpportunity,
  getPitch,
  schema,
  trademarkTermsFor,
  type DB,
  type Job,
  type MusicBrief,
  type PageFiles,
  type PageLanding,
  type Pitch,
} from "@oe/core";
import type { StageContext } from "../types";
import { filmAssetFiles, soundPcm, spentForJob, type FilmImageFile, type FilmSoundFile } from "./media";
import { MusicServiceError, trackByHash, trackPcm, type MusicCues } from "./music";
import { renderVideo, type FilmMediaInput, type RenderVideoInput, type VideoReport } from "./render";

/**
 * A film job's shared pieces: the studio's state (what was generated for the film, kept in the job's payload so a
 * failover or a repair never pays for it twice), what the renderer needs from it, and the one render-and-check both the
 * studio (`./film render`, while the agent works) and the stage's final validation use.
 */

export const ASSETS_DIR = "assets";
/** Where the studio leaves what the agent looks at (frames, cut strips, the contact sheet, the music's cues). */
export const CONTACT_SHEET = "review/contact-sheet.png";
export const MUSIC_CUES_FILE = "review/music.json";
export const MUSIC_PICTURE = "review/music.png";

export function pitchFor(ctx: StageContext): Pitch {
  const id = Number(ctx.job.payload?.pitchId);
  const pitch = Number.isInteger(id) ? getPitch(ctx.db, id) : undefined;
  if (!pitch) throw new Error(`video job #${ctx.job.id} has no pitch`);
  return pitch;
}

export const landingOf = (pitch: Pitch): PageLanding => PageLandingSchema.parse(pitch.landing);

/** The render's base name in the videos dir: one per job, so a retry overwrites its own file only. */
export const videoName = (jobId: number) => `job-${jobId}`;

export interface StudioImage extends FilmImageFile {
  /** The base image's cache hash (a later image's style reference). */
  hash: string;
  prompt: string;
}

export interface StudioSound extends FilmSoundFile {
  prompt: string;
}

export interface StudioMusic {
  hash: string;
  provider: string;
  usd: number;
  spectrogram: string | null;
  durationSec: number;
  tempoBpm: number;
  brief: MusicBrief;
}

/** What the studio made for a film and how far along it is. Kept in the job's payload (`studio`). */
export interface StudioState {
  music: StudioMusic | null;
  images: StudioImage[];
  sounds: StudioSound[];
  /** Full renders asked for (`./film render`), against `settings.videoStudio.maxRenders`. */
  renders: number;
  /** The last clean render: the final validation reuses it when nothing changed since. */
  lastRender: { key: string; report: VideoReport } | null;
  /** A service that failed during this job (a key or balance problem): later calls answer at once. */
  /**
   * What closed for this film. `musicFailed`: paid music services that failed for it (the other one stands in);
   * `music` is set only when none is left. `musicRefusals` counts refused briefs (they never close music).
   */
  down: { music?: string; media?: string; musicFailed?: string[]; musicRefusals?: number };
}

const emptyState = (): StudioState => ({ music: null, images: [], sounds: [], renders: 0, lastRender: null, down: {} });

/**
 * The studio's state for a job, from its current payload. A job started before the studio (made with a treatment run)
 * keeps what its treatment generated.
 */
export function studioState(job: Job): StudioState {
  const s = job.payload?.studio as Partial<StudioState> | undefined;
  if (s && typeof s === "object") return { ...emptyState(), ...s, down: { ...(s.down ?? {}) } };
  const old = (job.payload?.prelude as { produced?: { music?: { hash: string; provider: string; usd: number; spectrogram: string | null }; media?: { images?: FilmImageFile[]; sounds?: FilmSoundFile[] } }; output?: { duration_sec?: number; tempo_bpm?: number; music?: MusicBrief; images?: Array<{ name: string; prompt: string }>; sounds?: Array<{ name: string; prompt: string }> } } | undefined) ?? undefined;
  if (!old?.produced) return emptyState();
  const prompts = new Map([...(old.output?.images ?? []), ...(old.output?.sounds ?? [])].map((i) => [i.name, i.prompt]));
  const music = old.produced.music && old.output?.music && old.output.duration_sec && old.output.tempo_bpm ? { ...old.produced.music, durationSec: old.output.duration_sec, tempoBpm: old.output.tempo_bpm, brief: old.output.music } : null;
  return {
    ...emptyState(),
    music,
    images: (old.produced.media?.images ?? []).map((i) => ({ ...i, hash: "", prompt: prompts.get(i.name) ?? "" })),
    sounds: (old.produced.media?.sounds ?? []).map((s) => ({ ...s, prompt: prompts.get(s.name) ?? "" })),
  };
}

/** The job's current state (the payload in the DB, not the copy the run started with). */
export function currentStudio(db: DB, jobId: number): StudioState {
  const job = getJob(db, jobId);
  return job ? studioState(job) : emptyState();
}

/** Saves the studio's state on the job, keeping the rest of the payload (the engine's failover notes) as it is now. */
export function saveStudio(db: DB, jobId: number, state: StudioState): void {
  const payload = { ...(getJob(db, jobId)?.payload ?? {}), studio: state };
  db.update(schema.jobs).set({ payload }).where(eq(schema.jobs.id, jobId)).run();
}

/** The generated images and sounds for the renderer (absent: none). */
export function mediaInput(state: StudioState): FilmMediaInput | undefined {
  if (!state.images.length && !state.sounds.length) return undefined;
  return {
    files: filmAssetFiles(state),
    assets: Object.fromEntries(state.images.map((i) => [i.name, { width: i.width, height: i.height, cutout: !!i.cutout, depth: !!i.depth }])),
    sounds: soundPcm(state.sounds),
  };
}

/** The film's track for the renderer (absent: scored with the kit). A track missing from the cache is the machine's problem. */
export function musicInput(state: StudioState): RenderVideoInput["music"] {
  if (!state.music) return undefined;
  const track = trackByHash(state.music.hash);
  if (!track) throw new MusicServiceError(`the film's music track ${state.music.hash} is missing from data/videos/music`);
  return { cues: track.cues, track: trackPcm(track.file, track.cues.duration), provider: track.provider, hash: track.hash, generated: false };
}

export const trackCues = (state: StudioState): MusicCues | null => (state.music ? (trackByHash(state.music.hash)?.cues ?? null) : null);

/** What a render depends on: the files, the fonts, the length and the media. The same key means the same film. */
export function renderKey(files: PageFiles, fonts: readonly string[], durationSec: number, state: StudioState): string {
  const h = createHash("sha256");
  for (const name of Object.keys(files).sort()) h.update(`${name}\0${files[name]}\0`);
  h.update(JSON.stringify({ fonts, durationSec, music: state.music?.hash ?? null, images: state.images.map((i) => [i.name, i.file, i.cutout, i.depth]), sounds: state.sounds.map((s) => [s.name, s.file]) }));
  return h.digest("hex").slice(0, 24);
}

/** The media line of a film's report (what the dashboard shows beside it). */
export function mediaSummary(jobId: number, state: StudioState) {
  return { images: state.images.map((i) => i.name), sounds: state.sounds.map((s) => s.name), spentUsd: spentForJob(jobId) };
}

/**
 * Renders the film in `files` and checks it (render errors, the lint on every text it shows, the notice, the sound,
 * the length, the craft checks), with the media the studio made for it. Errors come back in the report; a missing
 * browser or ffmpeg throws.
 */
export async function renderFilm(
  ctx: StageContext,
  draft: { duration_sec: number; fonts: readonly string[] },
  files: PageFiles,
  opts: { workdir?: string; onProgress?: (done: number, total: number) => void } = {},
): Promise<{ report: VideoReport; key: string }> {
  const pitch = pitchFor(ctx);
  const opp = getOpportunity(ctx.db, pitch.opportunityId);
  const state = currentStudio(ctx.db, ctx.job.id);
  const key = renderKey(files, draft.fonts, draft.duration_sec, state);
  const music = musicInput(state);
  if (music && Math.abs(draft.duration_sec - music.cues.duration) > 0.05) {
    const report: VideoReport = { ranAt: new Date().toISOString(), errors: [`duration_sec is ${draft.duration_sec} but the music track is ${music.cues.duration} s: the film is exactly as long as its track (or brief a new track as long as the film)`], warnings: [], durationSec: null, frames: 0, audio: null, visibleText: "", renderMs: 0 };
    return { report, key };
  }
  const report = await (ctx.renderVideo ?? renderVideo)({
    files,
    music,
    media: mediaInput(state),
    fonts: draft.fonts,
    landing: landingOf(pitch),
    trademarks: trademarkTermsFor(ctx.settings, opp),
    durationSec: draft.duration_sec,
    name: videoName(ctx.job.id),
    contactSheet: opts.workdir ? path.join(opts.workdir, CONTACT_SHEET) : undefined,
    onProgress: opts.onProgress,
  });
  if (state.music || state.images.length || state.sounds.length) (report as VideoReport & { media?: unknown }).media = mediaSummary(ctx.job.id, state);
  return { report, key };
}

/** Copies a file into the workdir, read-only (rewritten when the studio makes it again). */
export function copyReadOnly(from: string, to: string): void {
  mkdirSync(path.dirname(to), { recursive: true });
  if (existsSync(to)) chmodSync(to, 0o644);
  copyFileSync(from, to);
  chmodSync(to, 0o444);
}

/** The music's cues as the agent reads them: the structure, without the per-frame curves. */
export function cuesForAgent(cues: MusicCues): Record<string, unknown> {
  const { level: _level, spectrum: _spectrum, ...rest } = cues;
  return { ...rest, note: "OE.music has these at render time, plus level(t), pulse(t), spectrum(t) and band(t, …)." };
}

/** Puts what the studio made into a workdir (a new one after a failover, or after the studio made something). */
export function placeStudioFiles(workdir: string, state: StudioState): void {
  for (const [name, file] of Object.entries(filmAssetFiles(state))) if (existsSync(file)) copyReadOnly(file, path.join(workdir, ASSETS_DIR, name));
  const cues = trackCues(state);
  if (cues) {
    mkdirSync(path.join(workdir, "review"), { recursive: true });
    writeFileSync(path.join(workdir, MUSIC_CUES_FILE), JSON.stringify(cuesForAgent(cues), null, 2));
  }
  if (state.music?.spectrogram && existsSync(state.music.spectrogram)) copyReadOnly(state.music.spectrogram, path.join(workdir, MUSIC_PICTURE));
}
