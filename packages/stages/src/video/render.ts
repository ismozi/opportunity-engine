import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CONCEPT_NOTICE, lintPageText, pageFilesErrors, repoRoot, resolveFromRoot, type PageFiles, type PageLanding } from "@oe/core";
import type { Browser } from "playwright-core";
import { launchBrowser } from "../landing/browser";
import { EXTERNAL_URL, JS_FORBIDDEN } from "../landing/checks";
import { FONTS, fontFaceRules, fontPath, type Face } from "../landing/fonts";
import { pageFonts } from "../landing/page";
import type { SiteFiles } from "../landing/render";
import { serveSite } from "../landing/serve";

/**
 * Motion videos: an agent writes a composition (HTML, CSS, JS, SVG in `video/`, on the runtime `oe/video.js`), and
 * this renders it, with no tokens: headless Chromium seeks the timeline frame by frame and captures each frame, the
 * soundtrack is rendered by the composition's own Web Audio score in an OfflineAudioContext, and ffmpeg encodes an
 * H.264 + AAC MP4 (vertical 1080×1920, 30 fps, loudness-normalised). The composition is served on 127.0.0.1 with a
 * CSP that allows its own files only, and the same honesty lint as pages runs on every text it shows.
 */

export const VIDEO_SIZE = { width: 1080, height: 1920 } as const;
export const VIDEO_FPS = 30;
export const VIDEO_SECONDS = { min: 12, max: 45 } as const;
/** The concept notice on the last frame: readable on a phone (px on the 1080-wide frame). */
const MIN_NOTICE_PX = 28;
const MIN_RMS = 0.004;

export const VIDEO_CONTRACT = `- The composition is \`video/index.html\` plus .css, .js and .svg files next to it (at most 20 files, 200 KB each, 600 KB in total, lowercase names, nothing starting with "_", no folders named \`oe/\` or \`fonts/\`). The frame is the page: exactly ${VIDEO_SIZE.width}×${VIDEO_SIZE.height} px (vertical 9:16, for phones), ${VIDEO_FPS} fps. Style \`html, body\` to that size with \`overflow: hidden\`; \`oe/video.css\` already does, and declares the font faces of the families you list in \`fonts\`.
- In the head, in this order: \`<link rel="stylesheet" href="oe/video.css">\`, your stylesheets, \`<script src="oe/video.js"></script>\` (not deferred), then your scripts with \`defer\`. The pipeline adds the oe files; don't write them.
- Your script must call \`OE.define({ duration: seconds })\` (${VIDEO_SECONDS.min}–${VIDEO_SECONDS.max} s; it must match \`duration_sec\` in output.json) and \`OE.score(async (ctx, S) => { … })\` for the soundtrack. A video without sound fails.
- Motion, option 1: CSS \`@keyframes\` animations. They all run on one timeline that starts at 0 s: time a scene with \`animation-delay\` (e.g. \`animation: rise .6s 3.2s both cubic-bezier(.2,.8,.2,1)\`). Use \`both\` fill so elements hold their first state before their delay and their last state after. Only animations that exist when the page loads are driven; don't add or remove animated classes later.
- Motion, option 2: \`OE.onFrame((t) => { … })\` runs on every frame with the time in seconds: set styles, SVG attributes, text or draw on a canvas from \`t\` alone. Helpers: \`OE.range(t, start, end, OE.ease.outCubic)\` (0..1 progress), \`OE.lerp(a, b, p)\`, \`OE.clamp\`, \`OE.noise(x, channel)\` (smooth -1..1), \`OE.ease.{linear, inQuad, outQuad, inOutQuad, inCubic, outCubic, inOutCubic, outQuart, inOutQuart, outExpo, inOutExpo, outBack, outElastic}\`.
- Every frame must depend only on its time: no timers, requestAnimationFrame, video or audio elements, or reading the clock. \`Math.random\` is seeded (the same on every render) and the clock is frozen; the renderer seeks backwards and forwards.
- Sound: \`OE.score\` gets an OfflineAudioContext \`ctx\` (48 kHz stereo, the video's length) and the sound kit \`S\`. Schedule at absolute seconds (match the cuts you animate). Music: \`S.pad(t, dur, ["D3","F#3","A3"], {gain, cutoff, attack, release, wet})\`, \`S.keys(t, "A4", {gain, dur, wet, pan, bright})\` (felt piano), \`S.pluck(t, note, {…})\` (mallet), \`S.bass(t, note, {dur, gain, cutoff})\`, \`S.kick(t)\`, \`S.snare(t, {clap})\`, \`S.hat(t, {open})\`, \`S.shaker(t)\`. Design: \`S.whoosh(t, dur, {from, to})\`, \`S.riser(t, dur)\` (ends at t + dur), \`S.swell(t, dur)\`, \`S.impact(t)\`, \`S.chime(t, note)\`, \`S.tick(t, {pitch})\`, \`S.pop(t, {pitch})\`, \`S.paper(t)\`, \`S.crackle(t, dur)\`, \`S.duck(t)\` (dip the music under a hit), \`S.fadeOut(t, dur)\`. Notes are names ("C#4", "Bb2") or Hz; \`S.at(bpm, bar, beat)\` gives seconds on a grid. Lower-level: \`S.osc(type, hz, t, dur)\`, \`S.filter(type, hz, q)\`, \`S.noise(t, dur)\`, \`S.env(param, t, {attack, hold, release, peak})\`, and \`S.out({gain, wet, pan})\` / \`S.fxOut(…)\` return a GainNode on the music / effects bus (with reverb send). Levels are normalised after rendering; keep the mix balanced, not loud.
- Fonts: only the families you list in \`fonts\` (from the font list), loaded by oe/video.css. Nothing may load from anywhere else: no web fonts, images, scripts or media from other sites, no fetch, storage or workers. Inline SVG and CSS gradients are your drawing tools.
- The page's address is unknown until the test page is published: an element with \`data-oe-url\` gets it as its text then (and is hidden before), so an end card can show it. Never write a made-up address.
- Required, word for word, on the last frame: "${CONCEPT_NOTICE}", visible, not faded, at least ${MIN_NOTICE_PX}px.`;

/** Finds the notice on a frame (a string: tsx would add helpers a page can't see to a compiled function). */
const NOTICE_PROBE = String.raw`(t, text) => {
  window.__oeVideo.seek(t);
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const els = [...document.body.querySelectorAll("*")].filter((el) => norm(el.textContent).includes(text) && ![...el.children].some((c) => norm(c.textContent).includes(text)));
  return els.map((el) => {
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) opacity *= parseFloat(getComputedStyle(e).opacity || "1");
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { opacity, visible: cs.visibility !== "hidden" && cs.display !== "none" && r.width > 0, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, px: parseFloat(cs.fontSize) };
  });
}`;

const VIDEO_CSS = `/* Generated by the pipeline: the frame's size, and the composition's font faces. */
html, body { margin: 0; width: ${VIDEO_SIZE.width}px; height: ${VIDEO_SIZE.height}px; overflow: hidden; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }`;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "media-src 'none'",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
].join("; ");

/** Seeks the composition (expressions as strings: this file is compiled without the DOM types, and tsx would add helpers a page can't see). */
const seek = (page: import("playwright-core").Page, t: number) => page.evaluate(`window.__oeVideo.seek(${JSON.stringify(t)})`);

/** The first line of a page error, with the composition's own stack frame (file:line) when there is one. */
function scriptError(err: Error): string {
  const msg = err.message.replace(/^page\.evaluate: /, "");
  const first = msg.split("\n")[0]!.slice(0, 240);
  const frame = /https?:\/\/127\.0\.0\.1:\d+\/((?!oe\/)[^\s)]+:\d+:\d+)/.exec(msg)?.[1];
  return frame ? `${first} (at ${frame})` : first;
}

export function readVideoStatic(): string {
  return readFileSync(path.join(repoRoot(), "packages", "stages", "src", "video", "static", "oe-video.js"), "utf8");
}

/** oe/video.js with this render's configuration. */
export function videoScript(config: { url: string | null }): string {
  const json = JSON.stringify({ width: VIDEO_SIZE.width, height: VIDEO_SIZE.height, fps: VIDEO_FPS, url: config.url });
  return readVideoStatic().replace(/\/\*OE_CONFIG\*\/ const CONFIG = \{[^\n]*\};/, () => `/*OE_CONFIG*/ const CONFIG = ${json};`);
}

/** The composition as it is served: its files plus the runtime, the font faces and the font files. */
export function videoSiteFiles(files: PageFiles, fonts: readonly string[], url: string | null = null): SiteFiles {
  const { keys } = pageFonts(fonts);
  const out: SiteFiles = { ...files };
  out["oe/video.js"] = videoScript({ url });
  out["oe/video.css"] = [VIDEO_CSS, fontFaceRules(keys, "../fonts/")].join("\n");
  for (const k of keys) for (const face of FONTS[k].faces as readonly Face[]) out[`fonts/${face.file}`] = readFileSync(fontPath(face));
  out._headers = `/*\n  Content-Security-Policy: ${CSP}\n  X-Content-Type-Options: nosniff\n`;
  return out;
}

/** Problems with the files themselves (format, network, code evaluation), before anything runs. */
export function staticVideoErrors(files: PageFiles, fonts: readonly string[]): string[] {
  const errors = pageFilesErrors(files).map((e) => e.replace(/\bsite\//g, "video/"));
  for (const p of Object.keys(files)) if (/^(oe|fonts)\//.test(p)) errors.push(`video/${p}: oe/ and fonts/ are added by the pipeline`);
  const { unknown } = pageFonts(fonts);
  if (unknown.length) errors.push(`fonts: ${unknown.join(", ")} not in the font list`);
  for (const [p, text] of Object.entries(files)) {
    if (p.endsWith(".js")) {
      for (const [re, what] of JS_FORBIDDEN) if (re.test(text)) errors.push(`video/${p} ${what}: "${re.exec(text)![0]}"`);
      if (/\b(setTimeout|setInterval|requestAnimationFrame)\s*\(/.test(text)) errors.push(`video/${p} uses timers or requestAnimationFrame: drive everything from OE.onFrame(t) or CSS animations`);
      if (/\bnew\s+(Audio|AudioContext)\b|<(audio|video)\b/.test(text)) errors.push(`video/${p} plays media itself: the soundtrack is OE.score(…)`);
    }
    if (p.endsWith(".css") || p.endsWith(".svg") || p.endsWith(".html")) {
      for (const m of text.matchAll(EXTERNAL_URL)) errors.push(`video/${p} loads from another site: ${m[0].slice(0, 120)} (bundle what you need)`);
    }
    if (p.endsWith(".html") && /<(audio|video|iframe)\b/i.test(text)) errors.push(`video/${p}: no audio, video or iframe elements`);
    if (p.endsWith(".svg") && /<script\b|\bon[a-z]+\s*=/i.test(text)) errors.push(`video/${p}: no scripts or event handlers in SVG files`);
  }
  return errors;
}

export function ffmpegPath(): string {
  return process.env.OE_FFMPEG_PATH || "ffmpeg";
}

export class FfmpegMissingError extends Error {}
export const FFMPEG_HINT = "ffmpeg is not installed: install it once (macOS: `brew install ffmpeg`), or set OE_FFMPEG_PATH to an ffmpeg binary.";

export function checkFfmpeg(): void {
  const r = spawnSync(ffmpegPath(), ["-hide_banner", "-encoders"], { encoding: "utf8" });
  if (r.error || r.status !== 0) throw new FfmpegMissingError(FFMPEG_HINT);
  if (!/libx264/.test(r.stdout)) throw new FfmpegMissingError(`${ffmpegPath()} has no libx264 encoder; install a full ffmpeg build`);
}

/** Where rendered videos live: `OE_VIDEOS_DIR` (default data/videos). */
export const videosDir = () => resolveFromRoot(process.env.OE_VIDEOS_DIR || "data/videos");

export interface VideoReport {
  ranAt: string;
  errors: string[];
  warnings: string[];
  durationSec: number | null;
  frames: number;
  /** Peak and RMS before normalisation; dBFS RMS per second after it (the film's loudness curve). */
  audio: { peak: number; rms: number; perSec: number[] } | null;
  /** Every text the video shows (sampled through the timeline), for the lint and summaries. */
  visibleText: string;
  /** Written files, relative to the videos dir. */
  file?: string;
  poster?: string;
  bytes?: number;
  renderMs: number;
}

export interface RenderVideoInput {
  files: PageFiles;
  fonts: readonly string[];
  /** The page the video sells: the lint runs with its metadata and trademarks. */
  landing: PageLanding;
  trademarks: readonly string[];
  /** Declared length (output.json); must match OE.define. */
  durationSec?: number;
  /** Output base name inside the videos dir (`<name>.mp4`, `<name>.jpg`). Without it, only the checks run. */
  name?: string;
  url?: string | null;
  browser?: Browser;
  /** Render every nth frame only (quick looks while writing a composition). */
  frameStep?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Renders and checks a composition. Errors (for the repair run) are returned, not thrown; a missing browser or ffmpeg throws. */
export async function renderVideo(input: RenderVideoInput): Promise<VideoReport> {
  const started = Date.now();
  const report: VideoReport = { ranAt: new Date().toISOString(), errors: [], warnings: [], durationSec: null, frames: 0, audio: null, visibleText: "", renderMs: 0 };
  const done = () => ({ ...report, renderMs: Date.now() - started });
  report.errors.push(...staticVideoErrors(input.files, input.fonts));
  if (report.errors.length) return done();
  if (input.name) checkFfmpeg();

  const site = await serveSite(videoSiteFiles(input.files, input.fonts, input.url ?? null));
  const browser = input.browser ?? (await launchBrowser());
  const tmp = input.name ? path.join(videosDir(), `.${input.name}.tmp`) : null;
  try {
    const ctx = await browser.newContext({ viewport: VIDEO_SIZE, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "no-preference" });
    const page = await ctx.newPage();
    const pageErrors: string[] = [];
    const origin = new URL(site.url).origin;
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") pageErrors.push(m.text());
    });
    page.on("request", (r) => {
      const u = r.url();
      if (/^(data|blob|about):/.test(u) || new URL(u).origin === origin) return;
      report.errors.push(`requested ${u.slice(0, 160)}: a composition may only load its own files`);
    });
    await page.goto(`${site.url}index.html?render`, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready.then(() => undefined)");
    const info = (await page.evaluate("window.__oeVideo ? window.__oeVideo.info() : null")) as { duration: number | null; hasScore: boolean } | null;
    if (!info) {
      report.errors.push("oe/video.js did not load: include <script src=\"oe/video.js\"></script> before your scripts");
      return done();
    }
    const duration = info.duration;
    if (typeof duration !== "number" || !Number.isFinite(duration)) report.errors.push("OE.define({ duration }) was never called");
    else if (duration < VIDEO_SECONDS.min || duration > VIDEO_SECONDS.max) report.errors.push(`duration ${duration} s: keep it between ${VIDEO_SECONDS.min} and ${VIDEO_SECONDS.max} s`);
    else if (input.durationSec !== undefined && Math.abs(input.durationSec - duration) > 0.5) report.errors.push(`OE.define says ${duration} s but duration_sec is ${input.durationSec}`);
    if (!info.hasScore) report.errors.push("no soundtrack: call OE.score(async (ctx, S) => { … })");
    if (report.errors.length) return done();
    report.durationSec = duration;

    // Text: what the video shows, sampled every half second (opacity aside: the lint reads everything visible in layout).
    const texts = new Set<string>();
    for (let t = 0; t <= duration!; t += 0.5) {
      const failed = await seek(page, t).then(() => null, (err: Error) => scriptError(err));
      if (failed) {
        report.errors.push(`OE.onFrame failed at ${t} s: ${failed}`);
        return done();
      }
      for (const line of ((await page.evaluate("document.body.innerText")) as string).split("\n")) if (line.trim()) texts.add(line.trim());
    }
    report.visibleText = [...texts].join("\n");
    const lint = lintPageText(report.visibleText, input.landing, input.trademarks);
    report.errors.push(...lint.errors.filter((e) => e.startsWith("page:")).map((e) => e.replace(/^page:/, "video:")));

    // The notice on the last frame.
    const end = Math.max(0, duration! - 1 / VIDEO_FPS);
    const notice = (await page.evaluate(`(${NOTICE_PROBE})(${JSON.stringify(end)}, ${JSON.stringify(CONCEPT_NOTICE)})`)) as Array<{ opacity: number; visible: boolean; inside: boolean; px: number }>;
    if (!notice.length) report.errors.push(`"${CONCEPT_NOTICE}" is missing (word for word, on the last frame)`);
    else if (!notice.some((n) => n.visible && n.inside && n.opacity >= 0.85 && n.px >= MIN_NOTICE_PX)) {
      const n = notice[0]!;
      report.errors.push(`"${CONCEPT_NOTICE}" must be visible on the last frame, inside the frame, not faded, at least ${MIN_NOTICE_PX}px (found opacity ${n.opacity.toFixed(2)}, ${n.px}px${n.inside ? "" : ", outside the frame"})`);
    }

    // Sound.
    const audio = (await page.evaluate("window.__oeVideo.renderAudio(48000)").catch((err: Error) => {
      report.errors.push(`the soundtrack failed: ${scriptError(err)}`);
      return null;
    })) as { peak: number; rms: number; perSec: number[]; base64: string; sampleRate: number } | null;
    if (!audio) {
      if (!report.errors.some((e) => e.startsWith("the soundtrack failed"))) report.errors.push("no soundtrack");
    }
    else {
      report.audio = { peak: audio.peak, rms: audio.rms, perSec: audio.perSec };
      if (!(audio.rms > MIN_RMS)) report.errors.push(`the soundtrack is (nearly) silent (RMS ${audio.rms.toFixed(5)})`);
    }
    if (pageErrors.length) report.errors.push(...[...new Set(pageErrors)].slice(0, 5).map((e) => `script error: ${e.slice(0, 200)}`));
    if (report.errors.length || !input.name || !audio) return done();

    // Frames → ffmpeg.
    mkdirSync(tmp!, { recursive: true });
    const wav = path.join(tmp!, "audio.wav");
    writeFileSync(wav, wavFile(Buffer.from(audio.base64, "base64"), audio.sampleRate, 2));
    const mp4 = path.join(tmp!, "video.mp4");
    const step = Math.max(1, Math.floor(input.frameStep ?? 1));
    const fps = VIDEO_FPS / step;
    const total = Math.round(duration! * VIDEO_FPS);
    const ff = spawn(
      ffmpegPath(),
      ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-", "-i", wav,
        "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(VIDEO_FPS),
        "-af", loudnormFilter(wav), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", "-shortest", mp4],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    let ffErr = "";
    ff.stderr.on("data", (d) => (ffErr += String(d)));
    const ffDone = new Promise<number>((ok) => ff.on("close", (code) => ok(code ?? 1)));
    const cdp = await ctx.newCDPSession(page);
    let poster: Buffer | undefined;
    const posterAt = Math.round(Math.max(0, duration! - 1.2) * VIDEO_FPS);
    for (let i = 0; i < total; i += step) {
      await seek(page, i / VIDEO_FPS);
      const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 94, optimizeForSpeed: true });
      const buf = Buffer.from(shot.data, "base64");
      if (i >= posterAt && !poster) poster = buf;
      if (!ff.stdin.write(buf)) await new Promise((ok) => ff.stdin.once("drain", ok));
      report.frames++;
      input.onProgress?.(i + step, total);
    }
    ff.stdin.end();
    const code = await ffDone;
    if (code !== 0) throw new Error(`ffmpeg failed: ${ffErr.trim().slice(0, 400)}`);
    const dir = videosDir();
    renameSync(mp4, path.join(dir, `${input.name}.mp4`));
    if (poster) writeFileSync(path.join(dir, `${input.name}.jpg`), poster);
    report.file = `${input.name}.mp4`;
    report.poster = poster ? `${input.name}.jpg` : undefined;
    report.bytes = readFileSync(path.join(dir, report.file)).length;
    await ctx.close();
    return done();
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    await site.close();
    if (!input.browser) await browser.close();
  }
}

/**
 * Loudness for phones and social feeds: the measured integrated loudness is brought to -14 LUFS with one gain, and a
 * limiter keeps peaks under -1.5 dBFS, so the film keeps its dynamics (a quiet opening stays quiet). loudnorm alone
 * falls back to dynamic compression whenever a linear gain would break its peak ceiling.
 */
function loudnormFilter(wav: string): string {
  const r = spawnSync(ffmpegPath(), ["-hide_banner", "-i", wav, "-af", "loudnorm=I=-14:TP=-1.5:print_format=json", "-f", "null", "-"], { encoding: "utf8" });
  const json = /\{[^{}]*"input_i"[^{}]*\}/.exec(r.stderr ?? "")?.[0];
  const measured = json ? Number((JSON.parse(json) as Record<string, string>).input_i) : NaN;
  if (!Number.isFinite(measured)) return "loudnorm=I=-14:TP=-1.5";
  const gain = Math.max(-20, Math.min(20, -14 - measured));
  return `volume=${gain.toFixed(2)}dB,alimiter=limit=0.84:attack=3:release=60:level=false`;
}

function wavFile(pcm: Buffer, sampleRate: number, channels: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** Stills at given times (PNG), for a quick look while writing or reviewing a composition. No checks, no sound. */
export async function videoStills(files: PageFiles, fonts: readonly string[], times: readonly number[], opts: { url?: string | null; browser?: Browser } = {}): Promise<Buffer[]> {
  const site = await serveSite(videoSiteFiles(files, fonts, opts.url ?? null));
  const browser = opts.browser ?? (await launchBrowser());
  try {
    const ctx = await browser.newContext({ viewport: VIDEO_SIZE, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${site.url}index.html?render`, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready.then(() => undefined)");
    if (errors.length) throw new Error(`script error: ${errors.join("; ")}`);
    const out: Buffer[] = [];
    for (const t of times) {
      await seek(page, t);
      out.push(await page.screenshot({ type: "png" }));
    }
    await ctx.close();
    return out;
  } finally {
    await site.close();
    if (!opts.browser) await browser.close();
  }
}
