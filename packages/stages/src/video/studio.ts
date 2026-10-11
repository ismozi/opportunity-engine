import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  FILM_EDIT_MODELS,
  FilmImageSchema,
  filmImageProblem,
  FilmSoundSchema,
  MusicBriefSchema,
  VIDEO_DURATION,
  VideoOutputSchema,
  formatZodError,
  getOpportunity,
  redact,
  systemEvent,
  trademarkTermsFor,
  type FilmImage,
  type FilmSound,
} from "@oe/core";
import { z } from "zod";
import { readSiteDir } from "../landing/site-dir";
import type { StageContext } from "../types";
import {
  ASSETS_DIR,
  CONTACT_SHEET,
  MUSIC_CUES_FILE,
  MUSIC_PICTURE,
  currentStudio,
  placeStudioFiles,
  mediaInput,
  pitchFor,
  renderFilm,
  saveStudio,
  trackCues,
  type StudioState,
} from "./film";
import {
  CUTOUT,
  DEPTH,
  IMAGE_MODELS,
  MediaServiceError,
  SFX,
  cachedMedia,
  imagePriceText,
  mediaBackendFor,
  produceImage,
  produceSound,
  spentForJob,
  spentToday,
  usd,
  writeSpectrogram,
} from "./media";
import { MusicBriefRefusedError, MusicServiceError, ensureMusic, musicBriefErrors, musicPriceText, musicProviderFor, musicTrackUsd } from "./music";
import { ffmpegAsync, videoStills, videosDir } from "./render";
import { REVIEW_INDEX, writeReviewMaterial, writeSheet, type ReviewIndex } from "./review";

/**
 * The film studio: the tools a video agent calls while it makes its film, so it works like a director with a crew
 * instead of filling in one form after another. The agent runs `./film <command>` in its working directory; the
 * command (static/film.cjs) only writes the request into `.studio/requests/` and waits for the answer the studio writes
 * into `.studio/answers/`. The studio runs in the worker for exactly as long as the agent's run, so it works in any
 * harness's sandbox (no network, no shell beyond that one command) and the agent never holds a key: generation, prices,
 * the budget and the renderer all stay on this side.
 *
 * - `render`: the real render and checks (the same as the stage's final validation), then frames of the MP4, a strip
 *   across every cut and the loudness per second, to look at.
 * - `stills`: a quick look at a few moments, no sound, no checks.
 * - `image`, `sound`, `music`: generated media, each priced and checked against the film's budget before it is made
 *   (spend read from the ledgers), cached by request, kept in the job's payload so a failover never pays twice.
 * - `status`: the budget, what was made and the renders used.
 */

export const STUDIO_DIR = ".studio";
export const STUDIO_COMMAND = "film";
export const PLAN_DIR = "plan";
const STILLS_DIR = "review/stills";
const POLL_MS = 150;
const SPEC_MAX_BYTES = 64 * 1024;

export function readStudioCommand(): string {
  return readFileSync(path.join(import.meta.dirname, "static", "film.cjs"), "utf8");
}

interface Answer {
  text: string;
  exit: number;
}

const ok = (text: string): Answer => ({ text, exit: 0 });
const no = (text: string): Answer => ({ text, exit: 1 });

// ---------------------------------------------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------------------------------------------

const BOOLEAN_FLAGS = new Set(["cutout", "depth", "loop"]);

/** `--key value`, `--key=value` and boolean `--flag`s, the rest positional. */
export function parseArgs(argv: readonly string[]): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const m = /^--([a-z][a-z0-9-]*)(?:=([\s\S]*))?$/.exec(a);
    if (!m) {
      positional.push(a);
      continue;
    }
    const key = m[1]!;
    if (m[2] !== undefined) flags[key] = m[2];
    else if (BOOLEAN_FLAGS.has(key) || i + 1 >= argv.length || argv[i + 1]!.startsWith("--")) flags[key] = true;
    else flags[key] = argv[++i]!;
  }
  return { positional, flags };
}

const times = (spec: string | true | undefined): number[] | string => {
  if (spec === undefined) return [];
  if (spec === true) return "a list of seconds, e.g. 0,1.5,8";
  const out = spec.split(/[\s,]+/).filter(Boolean).map(Number);
  if (out.some((t) => !Number.isFinite(t) || t < 0)) return `"${spec}" is not a list of seconds (e.g. 0,1.5,8)`;
  return out.slice(0, 24);
};

// ---------------------------------------------------------------------------------------------------------------
// The help text (also what the prompt shows)
// ---------------------------------------------------------------------------------------------------------------

export function studioHelp(opts: { images: boolean; music: boolean }): string {
  const lines = [
    "./film render [--at 2.5,9]      Render the film as it is (video/ + output.json) and run every check. A clean render",
    "                                 leaves frames of the MP4 in review/frames/, a strip of frames across every cut in",
    "                                 review/cuts/, the contact sheet and the loudness per second (review/film.json);",
    "                                 --at adds frames at those seconds. Problems come back as a list.",
    "./film stills 0,4.2,11          Quick stills at those seconds (review/stills/), no sound, no checks.",
  ];
  if (opts.images)
    lines.push(
      './film image <name> --prompt "…" [--model krea-2|krea-2-large|krea-2-turbo] [--aspect 9:16] [--creativity medium]',
      "             [--style-of <earlier image>] [--cutout] [--depth] [--role \"what it does in the film\"]",
      '             or --edit <image>[,<image>…] --prompt "…" [--model flux-3-edit]: a new image made from earlier ones',
      "             (image 1 is the first name; say in the prompt what to change or how to combine them).",
      "                                 Generate an image into assets/<name>.jpg (+ .cutout.png, .depth.png). Or put the",
      `                                 same fields in a JSON file and run ./film image <name> --spec ${PLAN_DIR}/<file>.json`,
      "                                 (or inline: --json '{…}').",
      './film sound <name> --prompt "…" --sec 1.5 [--loop]',
      "                                 Generate a sound effect, played with S.sample(t, name).",
    );
  if (opts.music)
    lines.push(
      `./film music ${PLAN_DIR}/music.json      Compose the film's music track from a brief (a file, or inline with --json '{…}'): {"duration_sec", "tempo_bpm", "styles",`,
      '                                 "avoid", "sections": [{"name", "duration_sec", "styles", "avoid"}]}. Its cues land',
      `                                 in ${MUSIC_CUES_FILE}, its spectrogram in ${MUSIC_PICTURE}. Every film has one;`,
      "                                 another brief replaces it.",
    );
  lines.push(
    "./film status                    The budget, what has been made, the renders used.",
    "./film wait <id>                 Keep waiting for a request that is still working.",
  );
  return lines.join("\n");
}

/** What can be bought and for how much, as the prompt and `status` show it. */
export function studioPrices(ctx: StageContext, avail: { images: boolean; music: boolean; paidMusic: boolean }): string {
  const lines: string[] = [];
  if (avail.music) lines.push(avail.paidMusic ? `- A music track: about ${usd(musicTrackUsd(ctx.settings, 20))} for 20 s (${musicPriceText(ctx.settings)}).` : "- A music track (free in this setup).");
  if (avail.images) {
    for (const [id, m] of Object.entries(IMAGE_MODELS)) {
      lines.push(`- \`--model ${id}\` (${m.label}), ${imagePriceText(id as FilmImage["model"], "--style-of")}: ${m.good}.`);
    }
    lines.push(`- \`--cutout\`: the subject on a transparent background, ${usd(CUTOUT.usd)}. \`--depth\`: a depth map (white near), ${usd(DEPTH.usd)}.`);
    lines.push(`- A sound effect: ${usd(SFX.usdPerSec)} a second (rounded up per sound).`);
  }
  lines.push(`- The film's budget for all of it: ${usd(ctx.settings.videoMedia.budgetUsd)}, a hard cap: the studio refuses anything that would go over it. Cached repeats cost nothing.`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------------------------------------------

export interface StudioServer {
  close(): Promise<void>;
}

interface Request {
  id: string;
  argv: string[];
}

const RequestSchema = z.object({ id: z.string().regex(/^[a-z0-9-]{3,40}$/), argv: z.array(z.string().max(4000)).max(40) });

/** Starts the studio for one agent run in `workdir`; `close()` waits for the request in progress, then stops. */
export function serveStudio(ctx: StageContext, run: { workdir: string; runId: number }): StudioServer {
  const dir = path.join(run.workdir, STUDIO_DIR);
  for (const d of ["requests", "answers", "progress"]) mkdirSync(path.join(dir, d), { recursive: true });
  const alive = path.join(dir, "alive");
  // Atomic: a plain write empties the file first, and ./film reading it in that moment saw a dead studio.
  const beat = () => {
    writeFileSync(`${alive}.tmp`, String(Date.now()));
    renameSync(`${alive}.tmp`, alive);
  };
  beat();
  const seen = new Set<string>();
  let chain: Promise<void> = Promise.resolve();
  let closed = false;

  const answer = (id: string, a: Answer) => {
    const file = path.join(dir, "answers", `${id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(a));
    renameSync(`${file}.tmp`, file);
  };

  const handle = async (req: Request) => {
    const progress = path.join(dir, "progress", `${req.id}.txt`);
    const note = (line: string) => {
      try {
        writeFileSync(progress, `${line}\n`, { flag: "a" });
      } catch {
        // the workdir went away: nothing to tell
      }
    };
    let a: Answer;
    try {
      a = await runCommand(ctx, run.workdir, req.argv, note);
    } catch (err) {
      a = no(`The studio failed on this request: ${redact((err as Error).message).slice(0, 600)}`);
    }
    answer(req.id, a);
    const first = a.text.split("\n").find((l) => l.trim()) ?? "";
    systemEvent(ctx.db, ctx.job.id, `Studio: ./film ${req.argv.join(" ").slice(0, 160)} → ${first.slice(0, 240)}`, a.exit === 0 ? "info" : "warn", run.runId);
  };

  const poll = () => {
    if (closed) return;
    beat();
    let names: string[] = [];
    try {
      names = readdirSync(path.join(dir, "requests")).filter((f) => f.endsWith(".json")).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      // Answered by an earlier run in this workdir (the repair run serves the same one): never run it again.
      if (existsSync(path.join(dir, "answers", name))) continue;
      let req: Request;
      try {
        const parsed = RequestSchema.safeParse(JSON.parse(readFileSync(path.join(dir, "requests", name), "utf8")));
        if (!parsed.success || `${parsed.data.id}.json` !== name) continue;
        req = parsed.data;
      } catch {
        seen.delete(name); // half-written: read it next time
        continue;
      }
      chain = chain.then(() => handle(req));
    }
  };
  const timer = setInterval(poll, POLL_MS);
  timer.unref?.();
  return {
    async close() {
      closed = true;
      clearInterval(timer);
      await chain;
      rmSync(alive, { force: true });
      rmSync(`${alive}.tmp`, { force: true });
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------

/** What this job can generate right now, and why not. */
function availability(ctx: StageContext, state: StudioState) {
  const media = state.down.media ? { backend: null, why: state.down.media } : mediaBackendFor(ctx.settings);
  const music = state.down.music ? { provider: null, why: state.down.music } : musicProviderFor(ctx.settings, process.env, { failed: state.down.musicFailed });
  return { media, music, paidMusic: ctx.settings.videoMusic.provider === "elevenlabs" || ctx.settings.videoMusic.provider === "fal" };
}

/**
 * Why this film must still get a music track, or null: every film has one while the music model can make it (not off,
 * not down for this film, under the daily cap) and the film's budget has room for a track as long as the film.
 */
export function trackRequired(ctx: StageContext, state: StudioState, durationSec: number): string | null {
  if (state.music) return null;
  const { music: m, paidMusic } = availability(ctx, state);
  if (!m.provider) return null;
  const cost = paidMusic ? musicTrackUsd(ctx.settings, durationSec, m.service) : 0;
  if (spentForJob(ctx.job.id) + cost > ctx.settings.videoMedia.budgetUsd + 1e-9) return null;
  if (paidMusic && spentToday() + cost > ctx.settings.videoMedia.maxUsdPerDay) return null;
  return `the film has no music track: every film is cut to one. Write a brief and run ./film music ${PLAN_DIR}/music.json, then cut the picture on its cues (OE.music)`;
}

const costNote = (paid: boolean, spent: number) => (spent ? `Cost ${usd(spent)}.` : paid ? "From the cache (no cost)." : "No cost (stand-ins).");

function budgetLine(ctx: StageContext): string {
  const spent = spentForJob(ctx.job.id);
  const budget = ctx.settings.videoMedia.budgetUsd;
  return `Budget: ${usd(spent)} spent of ${usd(budget)} for this film (${usd(Math.max(0, budget - spent))} left).`;
}

export async function runCommand(ctx: StageContext, workdir: string, argv: readonly string[], note: (line: string) => void): Promise<Answer> {
  const [cmd, ...rest] = argv;
  const args = parseArgs(rest);
  switch (cmd) {
    case undefined:
    case "help":
    case "--help": {
      const state = currentStudio(ctx.db, ctx.job.id);
      const a = availability(ctx, state);
      return ok(studioHelp({ images: !!a.media.backend, music: !!a.music.provider }));
    }
    case "status":
    case "budget": {
      const lines = [statusText(ctx)];
      withOutputProblems(lines, workdir);
      return ok(lines.join("\n"));
    }
    case "render":
      return render(ctx, workdir, args, note);
    case "stills":
      return stills(ctx, workdir, args);
    case "image":
      return image(ctx, workdir, args, note);
    case "sound":
      return sound(ctx, workdir, args, note);
    case "music":
      return music(ctx, workdir, args, note);
    default:
      return no(`Unknown command "${cmd}". Run ./film help.`);
  }
}

function statusText(ctx: StageContext): string {
  const state = currentStudio(ctx.db, ctx.job.id);
  const a = availability(ctx, state);
  const lines = [budgetLine(ctx)];
  lines.push(
    state.music
      ? `Music: a ${state.music.provider} track, ${state.music.durationSec} s at ${state.music.tempoBpm} BPM (${state.music.brief.sections.map((s) => s.name).join(", ")}); cues in ${MUSIC_CUES_FILE}.`
      : a.music.provider
        ? "Music: none yet (./film music <brief.json>), or score the film with the kit."
        : `Music: no music model for this film (${a.music.why}): score it with the kit.`,
  );
  if (!a.media.backend && !state.images.length && !state.sounds.length) lines.push(`Images and sounds: can't be generated for this film (${a.media.why}).`);
  else {
    lines.push(state.images.length ? `Images: ${state.images.map((i) => `${ASSETS_DIR}/${i.name}.jpg${i.cutout ? " +cutout" : ""}${i.depth ? " +depth" : ""}`).join(", ")}.` : "Images: none yet.");
    lines.push(state.sounds.length ? `Sounds: ${state.sounds.map((s) => `${s.name} (${s.durationSec} s${s.loop ? ", loop" : ""})`).join(", ")}.` : "Sounds: none yet.");
  }
  lines.push(`Renders: ${state.renders} of ${ctx.settings.videoStudio.maxRenders} used.${state.lastRender ? ` The last clean one: ${state.lastRender.report.durationSec ?? "?"} s.` : ""}`);
  return lines.join("\n");
}

/** A file the agent named, inside its workdir and not a link. */
function readWorkdirFile(workdir: string, rel: string): { text: string } | { error: string } {
  const root = realpathSync(workdir);
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(`${root}${path.sep}`)) return { error: `${rel} is outside your working directory` };
  if (!existsSync(abs)) return { error: `${rel} does not exist` };
  const st = lstatSync(abs);
  if (!st.isFile()) return { error: `${rel} is not a file` };
  if (st.size > SPEC_MAX_BYTES) return { error: `${rel} is too large` };
  return { text: readFileSync(abs, "utf8") };
}

function readJsonSpec(workdir: string, rel: string): { value: unknown } | { error: string } {
  const r = readWorkdirFile(workdir, rel);
  if ("error" in r) return r;
  try {
    return { value: JSON.parse(r.text) };
  } catch (err) {
    return { error: `${rel} is not valid JSON (${(err as Error).message})` };
  }
}

/** A JSON spec given inline (`--json '{…}'`) or as a file in the workdir (`--spec plan/x.json`, or the first positional). */
function jsonArg(workdir: string, args: ReturnType<typeof parseArgs>, positional?: string): { value: unknown } | { error: string } {
  if (typeof args.flags.json === "string") {
    try {
      return { value: JSON.parse(args.flags.json) };
    } catch (err) {
      return { error: `--json is not valid JSON (${(err as Error).message})` };
    }
  }
  const rel = typeof args.flags.spec === "string" ? args.flags.spec : positional;
  if (!rel) return { error: "no spec given" };
  return readJsonSpec(workdir, rel);
}

const DraftSchema = z.object({
  duration_sec: z.number().min(VIDEO_DURATION.min).max(45),
  fonts: z.array(z.string()).max(3).default([]),
  storyboard: z.array(z.unknown()).default([]),
});

/** The film's metadata as the agent has it so far: what a render needs from output.json. */
function readDraft(workdir: string): { duration_sec: number; fonts: string[]; scenes: number[] } | { error: string } {
  const spec = readJsonSpec(workdir, "output.json");
  if ("error" in spec) return { error: `output.json: ${spec.error}. A render needs at least duration_sec and fonts there (the rest can come later).` };
  const d = DraftSchema.safeParse(spec.value);
  if (!d.success) return { error: `output.json: a render needs duration_sec and fonts:\n${formatZodError(d.error)}` };
  const scenes = d.data.storyboard
    .map((s) => (s && typeof s === "object" ? Number((s as Record<string, unknown>).at_sec ?? (s as Record<string, unknown>).time ?? (s as Record<string, unknown>).start) : Number.NaN))
    .filter((t) => Number.isFinite(t) && t >= 0);
  return { duration_sec: d.data.duration_sec, fonts: d.data.fonts, scenes };
}

function readFilmFiles(workdir: string): { files: Record<string, string> } | { error: string } {
  const site = readSiteDir(path.join(workdir, "video"));
  if (site.errors.length) return { error: site.errors.map((e) => `- ${e.replace(/\bsite\//g, "video/")}`).join("\n") };
  return { files: site.files };
}

/**
 * What in output.json would fail the stage's schema when the agent finishes (too long, wrong values), leaving out
 * fields it hasn't written yet. Said on every render and status, so it's fixed in the session instead of a repair run.
 */
function outputProblems(workdir: string): string[] {
  const spec = readJsonSpec(workdir, "output.json");
  if ("error" in spec) return [];
  const r = VideoOutputSchema.safeParse(spec.value);
  if (r.success) return [];
  return formatZodError(r.error)
    .split("\n")
    .filter((l) => l.trim() && !/received undefined/.test(l));
}

function withOutputProblems(lines: string[], workdir: string): void {
  const problems = outputProblems(workdir);
  if (problems.length) lines.push("output.json won't pass as it is (fix it before you finish: shorten, don't drop what matters):", ...problems);
}

function reviewText(index: ReviewIndex): string {
  const lines = [`- ${CONTACT_SHEET}: the whole film at a glance, one still per second.`];
  if (index.sheet) lines.push(`- ${index.sheet}: these frames of the MP4 (what a viewer gets) on one image, left to right, top to bottom; open a single one only to check a detail:`);
  else lines.push("- Frames of the MP4 (what a viewer gets):");
  for (const f of index.frames) lines.push(`  - ${f.file}: ${f.t.toFixed(2)} s, ${f.why}`);
  if (index.cuts.length) {
    lines.push("- Every cut as a strip of 9 frames, 0.1 s apart, left to right:");
    for (const c of index.cuts) lines.push(`  - ${c.file}: ${c.from}–${c.to} s, the cut at ${c.t} s`);
  }
  if (index.loudness_per_sec.length) lines.push(`- Loudness per second (dBFS): ${index.loudness_per_sec.map((v) => v.toFixed(0)).join(", ")}.`);
  lines.push(`- ${REVIEW_INDEX} lists the same.`);
  return lines.join("\n");
}

async function render(ctx: StageContext, workdir: string, args: ReturnType<typeof parseArgs>, note: (l: string) => void): Promise<Answer> {
  const at = times(args.flags.at);
  if (typeof at === "string") return no(`--at: ${at}`);
  const draft = readDraft(workdir);
  if ("error" in draft) return no(draft.error);
  const film = readFilmFiles(workdir);
  if ("error" in film) return no(`video/ isn't ready to render:\n${film.error}`);
  let state = currentStudio(ctx.db, ctx.job.id);
  const max = ctx.settings.videoStudio.maxRenders;
  if (state.renders >= max) return no(`All ${max} renders for this film are used (Settings). Use ./film stills to check a change, then finish: the pipeline renders the film once more when you are done.`);
  state.renders++;
  saveStudio(ctx.db, ctx.job.id, state);
  note("rendering");
  let last = 0;
  const { report, key } = await renderFilm(ctx, draft, film.files, {
    workdir,
    onProgress: (done, total) => {
      if (done - last >= 30 || done === total) {
        last = done;
        note(`frame ${done} of ${total}`);
      }
    },
  });
  state = currentStudio(ctx.db, ctx.job.id);
  const lines: string[] = [];
  if (report.errors.length) {
    lines.push(`Render ${state.renders} of ${max}: ${report.errors.length} problem${report.errors.length > 1 ? "s" : ""} to fix:`, ...report.errors.map((e) => `- ${e}`));
    if (existsSync(path.join(workdir, CONTACT_SHEET))) lines.push(`${CONTACT_SHEET} shows the film as it rendered, one still per second.`);
    if (report.warnings.length) lines.push("Warnings:", ...report.warnings.map((w) => `- ${w}`));
    return no(lines.join("\n"));
  }
  state.lastRender = { key, report };
  saveStudio(ctx.db, ctx.job.id, state);
  lines.push(`Render ${state.renders} of ${max}: clean. ${report.durationSec ?? draft.duration_sec} s, rendered in ${Math.round(report.renderMs / 1000)} s.`);
  if (report.file) {
    try {
      const index = await writeReviewMaterial(workdir, path.join(videosDir(), report.file), { durationSec: report.durationSec ?? draft.duration_sec, scenes: draft.scenes, closer: at, loudness: report.audio?.perSec });
      lines.push("Look at it:", reviewText(index));
    } catch (err) {
      lines.push(`(No frames could be taken from the MP4: ${(err as Error).message.slice(0, 200)}. Judge from ${CONTACT_SHEET}.)`);
    }
  }
  if (report.warnings.length) lines.push("Warnings:", ...report.warnings.map((w) => `- ${w}`));
  withOutputProblems(lines, workdir);
  return ok(lines.join("\n"));
}

async function stills(ctx: StageContext, workdir: string, args: ReturnType<typeof parseArgs>): Promise<Answer> {
  const at = times(args.positional.join(",") || args.flags.at);
  if (typeof at === "string") return no(at);
  if (!at.length) return no("Which moments? e.g. ./film stills 0,4.2,11");
  const draft = readDraft(workdir);
  const fonts = "error" in draft ? [] : draft.fonts;
  const film = readFilmFiles(workdir);
  if ("error" in film) return no(`video/ isn't ready:\n${film.error}`);
  const state = currentStudio(ctx.db, ctx.job.id);
  let pngs: Buffer[];
  try {
    pngs = await videoStills(film.files, fonts, at, { music: trackCues(state), media: mediaInput(state) });
  } catch (err) {
    return no(`The film didn't load: ${redact((err as Error).message).slice(0, 600)}`);
  }
  const out = path.join(workdir, STILLS_DIR);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const written: string[] = [];
  for (const [i, png] of pngs.entries()) {
    const file = `${STILLS_DIR}/t${at[i]!.toFixed(2).padStart(5, "0")}s.jpg`;
    const r = await ffmpegAsync(["-hide_banner", "-loglevel", "error", "-y", "-f", "png_pipe", "-i", "-", "-vf", "scale=540:-2", "-q:v", "3", path.join(workdir, file)], png);
    if (r.ok) written.push(file);
    else {
      const png540 = file.replace(/\.jpg$/, ".png");
      writeFileSync(path.join(workdir, png540), png);
      written.push(png540);
    }
  }
  const list = written.map((f, i) => `- ${f}: ${at[i]} s`).join("\n");
  const sheet = `${STILLS_DIR}/sheet.jpg`;
  if (written.length > 1 && (await writeSheet(written.map((f) => path.join(workdir, f)), path.join(workdir, sheet))))
    return ok(`Stills (no sound, no checks) on one image, ${sheet}: left to right, top to bottom, at ${at.join(", ")} s. Open a single one only to check a detail:\n${list}`);
  return ok(`Stills (no sound, no checks):\n${list}`);
}

/** A third-party name in a generation prompt (no brands, logos or products of others in generated media). */
function trademarkIn(ctx: StageContext, text: string): string | undefined {
  const pitch = pitchFor(ctx);
  const marks = trademarkTermsFor(ctx.settings, getOpportunity(ctx.db, pitch.opportunityId), { leadingWords: false }).map((t) => t.toLowerCase());
  return marks.find((m) => m && new RegExp(`\\b${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text));
}

/** The fields of an image or sound from flags or a `--spec` file. */
function specFields(workdir: string, args: ReturnType<typeof parseArgs>): { fields: Record<string, unknown> } | { error: string } {
  const fields: Record<string, unknown> = {};
  if (typeof args.flags.spec === "string" || typeof args.flags.json === "string") {
    const spec = jsonArg(workdir, args);
    if ("error" in spec) return spec;
    if (!spec.value || typeof spec.value !== "object" || Array.isArray(spec.value)) return { error: "the spec must be one JSON object" };
    Object.assign(fields, spec.value);
  }
  const name = args.positional[0];
  if (name) fields.name = name;
  for (const [k, v] of Object.entries(args.flags)) {
    if (k === "spec" || k === "json") continue;
    const key = k.replace(/-/g, "_");
    fields[key] = key === "sec" || key === "duration_sec" ? Number(v) : v;
  }
  if (fields.sec !== undefined) {
    fields.duration_sec = fields.sec;
    delete fields.sec;
  }
  return { fields };
}

function mediaDown(ctx: StageContext, err: MediaServiceError): Answer {
  const state = currentStudio(ctx.db, ctx.job.id);
  state.down.media = err.message;
  saveStudio(ctx.db, ctx.job.id, state);
  systemEvent(ctx.db, ctx.job.id, `Studio: the media service failed (${redact(err.message).slice(0, 300)}). The film goes on without more generated images and sounds.`, "warn");
  return no(`The image and sound service is not available for the rest of this film: ${redact(err.message).slice(0, 300)}. Work with what you have, in code.`);
}

async function image(ctx: StageContext, workdir: string, args: ReturnType<typeof parseArgs>, note: (l: string) => void): Promise<Answer> {
  const state = currentStudio(ctx.db, ctx.job.id);
  const { media } = availability(ctx, state);
  if (!media.backend) return no(`Images can't be generated for this film (${media.why}). Build the picture in code.`);
  const f = specFields(workdir, args);
  if ("error" in f) return no(f.error);
  const fields: Record<string, unknown> = { role: "(not said)", ...f.fields };
  // --edit hall,dog → edit_of, with the default edit model unless one is named.
  if (fields.edit !== undefined && fields.edit_of === undefined) fields.edit_of = fields.edit;
  delete fields.edit;
  if (typeof fields.edit_of === "string") fields.edit_of = fields.edit_of.split(",").map((n) => n.trim()).filter(Boolean);
  if (fields.edit_of !== undefined && fields.model === undefined) fields.model = FILM_EDIT_MODELS[0];
  const parsed = FilmImageSchema.safeParse(fields);
  if (!parsed.success) return no(`The image isn't right yet:\n${formatZodError(parsed.error)}\nRun ./film help for the fields.`);
  const img: FilmImage = parsed.data;
  const problem = filmImageProblem(img);
  if (problem) return no(`The image isn't right yet: ${problem}.`);
  const mark = trademarkIn(ctx, img.prompt);
  if (mark) return no(`"${mark}" is a third-party name: no brands, logos or products of others in generated media.`);
  let style = null;
  if (img.style_of) {
    const ref = state.images.find((i) => i.name === img.style_of);
    if (!ref) return no(`--style-of ${img.style_of}: there is no image of that name yet (${state.images.map((i) => i.name).join(", ") || "none"}).`);
    if (img.model === "krea-2-turbo") return no("krea-2-turbo takes no style reference: use krea-2, or drop --style-of.");
    style = cachedMedia(ref.hash);
  }
  const edits = [];
  for (const name of img.edit_of ?? []) {
    const ref = state.images.find((i) => i.name === name);
    const cached = ref ? cachedMedia(ref.hash) : null;
    if (!cached) return no(`--edit ${name}: there is no image of that name yet (${state.images.map((i) => i.name).join(", ") || "none"}).`);
    edits.push(cached);
  }
  let r;
  try {
    r = await produceImage(media.backend, img, { jobId: ctx.job.id, budgetUsd: ctx.settings.videoMedia.budgetUsd, style, edits, onProgress: note });
  } catch (err) {
    if (err instanceof MediaServiceError) return mediaDown(ctx, err);
    throw err;
  }
  if (!r.made) return no(`Not made: ${r.skipped.join("; ")}.\n${budgetLine(ctx)}`);
  const next = currentStudio(ctx.db, ctx.job.id);
  next.images = [...next.images.filter((i) => i.name !== img.name), { ...r.made, prompt: img.prompt }];
  saveStudio(ctx.db, ctx.job.id, next);
  placeStudioFiles(workdir, next);
  const made = r.made;
  const files = [`${ASSETS_DIR}/${made.name}.jpg`, made.cutout ? `${ASSETS_DIR}/${made.name}.cutout.png` : "", made.depth ? `${ASSETS_DIR}/${made.name}.depth.png` : ""].filter(Boolean);
  const lines = [
    `Made ${files.join(", ")}: ${made.width}×${made.height}, colours ${made.palette.join(" ")}. ${costNote(media.backend.paid, r.spentUsd)}`,
    `Open it and look at it before you use it: it may differ from what you asked for.`,
  ];
  if (r.skipped.length) lines.push(`Not made: ${r.skipped.join("; ")}.`);
  lines.push(budgetLine(ctx));
  return ok(lines.join("\n"));
}

async function sound(ctx: StageContext, workdir: string, args: ReturnType<typeof parseArgs>, note: (l: string) => void): Promise<Answer> {
  const state = currentStudio(ctx.db, ctx.job.id);
  const { media } = availability(ctx, state);
  if (!media.backend) return no(`Sound effects can't be generated for this film (${media.why}). Use the kit's sounds.`);
  const f = specFields(workdir, args);
  if ("error" in f) return no(f.error);
  const parsed = FilmSoundSchema.safeParse(f.fields);
  if (!parsed.success) return no(`The sound isn't right yet:\n${formatZodError(parsed.error)}\nRun ./film help for the fields.`);
  const s: FilmSound = parsed.data;
  const mark = trademarkIn(ctx, s.prompt);
  if (mark) return no(`"${mark}" is a third-party name: no brands or products of others in generated media.`);
  let r;
  try {
    r = await produceSound(media.backend, s, { jobId: ctx.job.id, budgetUsd: ctx.settings.videoMedia.budgetUsd, onProgress: note });
  } catch (err) {
    if (err instanceof MediaServiceError) return mediaDown(ctx, err);
    throw err;
  }
  if (!r.made) return no(`Not made: ${r.skipped.join("; ")}.\n${budgetLine(ctx)}`);
  const next = currentStudio(ctx.db, ctx.job.id);
  next.sounds = [...next.sounds.filter((x) => x.name !== s.name), { ...r.made, prompt: s.prompt }];
  saveStudio(ctx.db, ctx.job.id, next);
  return ok(`Made the sound "${s.name}": ${r.made.durationSec} s${s.loop ? ", a loop" : ""}. Play it with S.sample(t, "${s.name}"). ${costNote(media.backend.paid, r.spentUsd)}\n${budgetLine(ctx)}`);
}

const MusicRequestSchema = MusicBriefSchema.extend({
  duration_sec: z.number().min(VIDEO_DURATION.min).max(VIDEO_DURATION.max),
  tempo_bpm: z.number().min(40).max(200),
});

async function music(ctx: StageContext, workdir: string, args: ReturnType<typeof parseArgs>, note: (l: string) => void): Promise<Answer> {
  const state = currentStudio(ctx.db, ctx.job.id);
  if (args.positional[0] === "off") {
    if (availability(ctx, state).music.provider) return no("Every film has a music track: if this one doesn't serve the film, brief it again (./film music <brief>).");
    state.music = null;
    saveStudio(ctx.db, ctx.job.id, state);
    rmSync(path.join(workdir, MUSIC_CUES_FILE), { force: true });
    return ok("The film has no music track now: score it with the kit (OE.score). A track already paid for stays in the budget.");
  }
  const { music: first, paidMusic } = availability(ctx, state);
  if (!first.provider) return no(`No music track can be made for this film (${first.why}). Score it with the kit (OE.score).`);
  if (!args.positional[0] && typeof args.flags.json !== "string" && typeof args.flags.spec !== "string")
    return no(`Write the brief to a JSON file (e.g. ${PLAN_DIR}/music.json) and run ./film music ${PLAN_DIR}/music.json. Run ./film help for its fields.`);
  const spec = jsonArg(workdir, args, args.positional[0]);
  if ("error" in spec) return no(spec.error);
  const parsed = MusicRequestSchema.safeParse(spec.value);
  if (!parsed.success) return no(`The brief isn't right yet:\n${formatZodError(parsed.error)}`);
  const { duration_sec, tempo_bpm, ...brief } = parsed.data;
  const errors = musicBriefErrors(brief, duration_sec);
  if (errors.length) return no(errors.join("\n"));
  const spent = spentForJob(ctx.job.id);
  const budget = ctx.settings.videoMedia.budgetUsd;
  let { provider, service } = first;
  let track;
  let cost = 0;
  for (;;) {
    cost = paidMusic ? musicTrackUsd(ctx.settings, duration_sec, service) : 0;
    if (spent + cost > budget + 1e-9) return no(`Not made: the track costs ${usd(cost)} and ${usd(spent)} of the film's ${usd(budget)} is spent. Score the film with the kit instead.`);
    if (paidMusic && spentToday() + cost > ctx.settings.videoMedia.maxUsdPerDay) return no(`Not made: today's ${usd(ctx.settings.videoMedia.maxUsdPerDay)} for generated media would be passed. Score the film with the kit.`);
    note(`composing (${provider.id}, ${duration_sec} s)`);
    try {
      track = await ensureMusic(provider, { brief, bpm: tempo_bpm, durationSec: duration_sec }, { jobId: ctx.job.id, usd: cost });
      break;
    } catch (err) {
      if (!(err instanceof MusicServiceError)) throw err;
      const next = currentStudio(ctx.db, ctx.job.id);
      if (err instanceof MusicBriefRefusedError) {
        // A refused brief is the brief's problem, not the service's: music stays on (every film has a track).
        next.down.musicRefusals = (next.down.musicRefusals ?? 0) + 1;
        saveStudio(ctx.db, ctx.job.id, next);
        return no(`The music service refused this brief: ${redact(err.message).slice(0, 300)}. Nothing was spent. Write it again in plain musical terms (instruments, tempo, mood, dynamics; no artists, songs, brands or people) and run ./film music again.`);
      }
      // The service itself failed (key, plan, outage): the other one stands in when it can.
      if (service) next.down.musicFailed = [...new Set([...(next.down.musicFailed ?? []), service])];
      const other = service ? musicProviderFor(ctx.settings, process.env, { failed: next.down.musicFailed }) : { provider: null, why: "" };
      systemEvent(ctx.db, ctx.job.id, `Studio: the music service failed (${redact(err.message).slice(0, 300)}).${other.provider ? ` Trying ${other.service} instead.` : " The film is scored with the kit."}`, "warn");
      if (!other.provider) next.down.music = err.message;
      saveStudio(ctx.db, ctx.job.id, next);
      if (!other.provider) return no(`The music service is not available for this film: ${redact(err.message).slice(0, 300)}. Score it with the kit (OE.score).`);
      ({ provider, service } = other);
    }
  }
  const spectrogram = track.file.replace(/\.[a-z0-9]+$/i, ".spectrogram.png");
  let picture: string | null = spectrogram;
  if (!existsSync(spectrogram)) {
    try {
      writeSpectrogram(track.file, spectrogram);
    } catch {
      picture = null;
    }
  }
  const next = currentStudio(ctx.db, ctx.job.id);
  next.music = { hash: track.hash, provider: track.provider, usd: track.generated ? cost : 0, spectrogram: picture, durationSec: track.cues.duration, tempoBpm: tempo_bpm, brief };
  saveStudio(ctx.db, ctx.job.id, next);
  placeStudioFiles(workdir, next);
  const c = track.cues;
  const loose = track.provider.startsWith("fal-");
  return ok(
    [
      `Composed a ${track.provider} track: ${c.duration} s at ${c.bpm} BPM. ${track.generated ? (cost ? `Cost ${usd(cost)}.` : "") : "From the cache (no cost)."}`,
      `Sections as they landed: ${c.sections.map((s) => `${s.name} ${s.start}–${s.end} s`).join(", ")}.${loose ? " (This model only takes the total length: the section times are where the music audibly changes near your plan; trust the hits and the spectrogram.)" : ""}`,
      `Strongest hits: ${c.hits.filter((h) => h.strength >= 0.5).map((h) => `${h.t} s`).join(", ") || "none"}. Quiet: ${c.quiet.map((q) => `${q.start}–${q.end} s`).join(", ") || "none"}.`,
      `Cues in ${MUSIC_CUES_FILE}${picture ? `, the spectrogram (time left to right) in ${MUSIC_PICTURE}: look at it` : ""}. The film is now exactly ${c.duration} s long (duration_sec and OE.define).`,
      budgetLine(ctx),
    ].join("\n"),
  );
}
