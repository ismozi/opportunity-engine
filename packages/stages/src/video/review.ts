import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ffmpegAsync } from "./render";

/**
 * What the agent looks at after a clean `./film render`: frames of the film as it really rendered, taken from the MP4
 * (motion blur, post, encoding and all), so it judges what a viewer sees, not what its code meant. Full-size-ish stills
 * at each scene once it has settled, the first and last frames and any moment it asked for (`--at`), plus a strip of
 * frames across every cut, to judge the motion through it. Written into the run's workdir.
 */

export const REVIEW_FRAMES_DIR = "review/frames";
export const REVIEW_CUTS_DIR = "review/cuts";
export const REVIEW_INDEX = "review/film.json";
/** Every frame of a review on one image, left to right, top to bottom: one look instead of one per still. */
export const FRAMES_SHEET = `${REVIEW_FRAMES_DIR}/sheet.jpg`;

/** A still's width: half the frame, plenty to judge a drawing or a line of type. */
const STILL_WIDTH = 540;
/** A cut strip: 9 frames, 0.1 s apart, from 0.3 s before the cut. */
const STRIP = { before: 0.3, frames: 9, step: 0.1, width: 200 };

/** A sheet's cell width: a third of the frame, enough to read the film's type (20 px and up) and judge a layout. */
const SHEET_CELL = 360;
const SHEET_COLUMNS = 5;

/**
 * Puts stills (same size, in reading order) on one sheet: rows of up to five, black gutters. Each image an agent looks
 * at stays in its context for the rest of the session, so one sheet costs a fraction of ten stills. Returns false
 * when ffmpeg couldn't make it (the single stills are still there).
 */
export async function writeSheet(stills: readonly string[], out: string): Promise<boolean> {
  if (!stills.length) return false;
  const cols = Math.min(SHEET_COLUMNS, stills.length);
  const rows = Math.ceil(stills.length / cols);
  const total = cols * rows;
  const inputs = stills.flatMap((f) => ["-i", f]);
  // Every still is a 9:16 frame: a cell is the still at SHEET_CELL wide in a 4 px black frame.
  const [w, h] = [SHEET_CELL + 8, Math.round((SHEET_CELL * 16) / 9) + 8];
  const cells = stills.map((_, i) => `[${i}:v]scale=${SHEET_CELL}:${h - 8},pad=${w}:${h}:4:4:black[c${i}]`);
  // Black cells fill the last row, so xstack gets a full grid.
  const blanks = Array.from({ length: total - stills.length }, (_, k) => `color=c=black:s=${w}x${h}:d=1[b${k}]`);
  const labels = [...stills.map((_, i) => `[c${i}]`), ...blanks.map((_, k) => `[b${k}]`)];
  const layout = labels.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join("|");
  const graph = total === 1 ? `${cells[0]};[c0]null[out]` : [...cells, ...blanks, `${labels.join("")}xstack=inputs=${total}:layout=${layout}[out]`].join(";");
  return (await ffmpegAsync(["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", graph, "-map", "[out]", "-frames:v", "1", "-q:v", "4", out])).ok;
}

export interface ReviewIndex {
  duration_sec: number;
  /** All of `frames` on one image (FRAMES_SHEET), when it could be made. */
  sheet?: string;
  frames: Array<{ file: string; t: number; why: string }>;
  cuts: Array<{ file: string; t: number; from: number; to: number }>;
  /** The soundtrack's loudness per second (RMS, dBFS), as rendered. */
  loudness_per_sec: number[];
}

const label = (t: number) => t.toFixed(1).padStart(4, "0");

async function ffmpeg(args: string[]): Promise<boolean> {
  return (await ffmpegAsync(["-hide_banner", "-loglevel", "error", "-y", ...args])).ok;
}

/** Writes the stills, the cut strips and `review/film.json` for a rendered film. Returns the index, or throws. */
export async function writeReviewMaterial(
  workdir: string,
  mp4: string,
  film: { durationSec: number; scenes: readonly number[]; closer?: readonly number[]; loudness?: readonly number[] },
): Promise<ReviewIndex> {
  if (!existsSync(mp4)) throw new Error(`no rendered film at ${mp4}`);
  const dur = film.durationSec;
  const end = Math.max(0, dur - 0.05);
  const clamp = (t: number) => Math.max(0, Math.min(end, t));
  for (const dir of [REVIEW_FRAMES_DIR, REVIEW_CUTS_DIR]) {
    rmSync(path.join(workdir, dir), { recursive: true, force: true });
    mkdirSync(path.join(workdir, dir), { recursive: true });
  }
  const wanted = new Map<string, { t: number; why: string }>();
  const want = (t: number, why: string) => {
    const at = clamp(t);
    const key = label(at);
    if (!wanted.has(key)) wanted.set(key, { t: at, why });
  };
  want(0, "the first frame");
  const scenes = [...new Set(film.scenes.map((t) => Math.round(t * 100) / 100))].filter((t) => t >= 0 && t < dur).sort((a, b) => a - b);
  for (const [i, t] of scenes.entries()) {
    // Once the scene has landed: halfway to the next one, at most a second in.
    const next = scenes[i + 1] ?? dur;
    want(t + Math.min(1, (next - t) / 2), `scene at ${t} s, once it has landed`);
  }
  for (const t of film.closer ?? []) want(t, "you asked to look closer");
  want(end, "the last frame");

  const frames: ReviewIndex["frames"] = [];
  for (const [key, { t, why }] of [...wanted.entries()].sort((a, b) => a[1].t - b[1].t)) {
    const file = `${REVIEW_FRAMES_DIR}/t${key}s.jpg`;
    if (await ffmpeg(["-ss", t.toFixed(3), "-i", mp4, "-frames:v", "1", "-vf", `scale=${STILL_WIDTH}:-2`, "-q:v", "3", path.join(workdir, file)])) frames.push({ file, t, why });
  }
  const cuts: ReviewIndex["cuts"] = [];
  for (const t of scenes.filter((t) => t > 0)) {
    const from = Math.max(0, t - STRIP.before);
    const to = Math.min(dur, from + STRIP.frames * STRIP.step);
    const file = `${REVIEW_CUTS_DIR}/cut-${label(t)}s.jpg`;
    const ok = await ffmpeg([
      "-ss", from.toFixed(3), "-t", (to - from).toFixed(3), "-i", mp4,
      "-vf", `fps=${1 / STRIP.step},scale=${STRIP.width}:-2,tile=${STRIP.frames}x1:padding=4:color=black`,
      "-frames:v", "1", "-q:v", "4", path.join(workdir, file),
    ]);
    if (ok) cuts.push({ file, t, from: Number(from.toFixed(2)), to: Number(to.toFixed(2)) });
  }
  if (!frames.length) throw new Error("ffmpeg could not take any frame from the rendered film");
  const sheet = (await writeSheet(frames.map((f) => path.join(workdir, f.file)), path.join(workdir, FRAMES_SHEET))) ? FRAMES_SHEET : undefined;
  const index: ReviewIndex = { duration_sec: dur, ...(sheet ? { sheet } : {}), frames, cuts, loudness_per_sec: [...(film.loudness ?? [])] };
  writeFileSync(path.join(workdir, REVIEW_INDEX), JSON.stringify(index, null, 2));
  return index;
}

export function readReviewIndex(workdir: string): ReviewIndex | null {
  try {
    return JSON.parse(readFileSync(path.join(workdir, REVIEW_INDEX), "utf8")) as ReviewIndex;
  } catch {
    return null;
  }
}
