import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CONCEPT_NOTICE, VIDEO_DURATION, VIDEO_DURATION_ACCEPTED, lintPageText, pageFilesErrors, repoRoot, resolveFromRoot, type PageFiles, type PageLanding } from "@oe/core";
import type { Browser } from "playwright-core";
import { launchBrowser } from "../landing/browser";
import { EXTERNAL_URL, JS_FORBIDDEN } from "../landing/checks";
import { FONTS, fontFaceRules, fontPath, type Face } from "../landing/fonts";
import { pageFonts } from "../landing/page";
import type { SiteFiles } from "../landing/render";
import { serveSite } from "../landing/serve";
import type { MusicCues } from "./music";
import { END_HOLD_SEC, LAYOUT_PROBE, MAX_STILL_SEC, MIN_TEXT_PX, OPENING_SEC, SAMPLE_STEP, craftErrors, type Sample, type TextBox } from "./craft";

/**
 * Motion videos: an agent writes a composition (HTML, CSS, JS, SVG in `video/`, on the runtime `oe/video.js`), and
 * this renders it, with no tokens: headless Chromium seeks the timeline frame by frame and captures each frame, the
 * soundtrack is rendered by the composition's own Web Audio score in an OfflineAudioContext, and ffmpeg encodes an
 * H.264 + AAC MP4 (vertical 1080×1920, 30 fps, loudness-normalised). The composition is served on 127.0.0.1 with a
 * CSP that allows its own files only, and the same honesty lint as pages runs on every text it shows.
 */

export const VIDEO_SIZE = { width: 1080, height: 1920 } as const;
export const VIDEO_FPS = 30;
/** What the renderer accepts (older and sample films run to 45 s); new films are held to VIDEO_DURATION by the stage. */
export const VIDEO_SECONDS = VIDEO_DURATION_ACCEPTED;
/** The concept notice on the last frame: readable on a phone (px on the 1080-wide frame). */
const MIN_NOTICE_PX = 28;
const MIN_RMS = 0.004;

const KIT_SCORE_LINE = "and `OE.score(async (ctx, S) => { … })` for the soundtrack. A video without sound fails.";
const MUSIC_SCORE_LINE = "and, for the sound effects on top of the music track, `OE.score(async (ctx, S) => { … })`.";
const MUSIC_SOUND_NOTE =
  " The music track already plays on the music bus (`S.track` is its gain node): the mix moves below (duck, pump, muffle, fadeOut) move it too. On top go the picture's sounds, not more music: the film's own generated sounds first, the kit's effects (a whoosh on a push, an impact on a cut) for the small things, and no notes or chords of your own.";

const MEDIA_LINES = (music: boolean) => `- **Generated media.** The film's images are served under \`assets/\`: \`assets/<name>.jpg\`, and \`assets/<name>.cutout.png\` (the subject on transparency) and \`assets/<name>.depth.png\` (depth map, white = near) when they were made. \`OE.assets\` lists them (name → { width, height, cutout, depth }). Use them in HTML (\`<img src="assets/hero.jpg">\`, CSS backgrounds, masks, clip-paths, blend modes, SVG filters), on a 2D canvas (\`const img = OE.image("assets/hero.jpg")\`, loaded before the first frame), or in WebGL (below). They are raw material, not slides: cut them out, push the camera into their depth, break them into particles, re-light, re-colour, dither, collage. They carry no words: every word on screen is HTML text.
- **WebGL and 3D: \`oe/fx.js\`** (an ES module on three.js; import it from a \`<script type="module" src="film.js">\`): \`import { THREE, stage, texture, imagePlane, particles, spectrumTerrain, shader, post, look, frameAt } from "./oe/fx.js";\`
  - \`const st = stage({ fov: 40, background: "#08060a", z: 0 })\` → { renderer, scene, camera, canvas, render(t) }: a full-frame canvas behind your HTML (keep text layers above it with a higher z-index). Call \`st.render(t)\` last in \`OE.onFrame\`.
  - \`texture("assets/hero.jpg")\` (\`{ color: false }\` for a depth map) → THREE.Texture, waited for before the first frame.
  - \`imagePlane(tex, { depth: depthTex, amount: 0.4, width: 3 })\` → a mesh displaced by the depth map: move or orbit the camera and the picture becomes a 3D diorama. Uniforms you drive from t: \`uAmount\`, \`uRipple\` / \`uRippleFreq\` / \`uRippleCenter\`, \`uNoise\`, \`uTime\`, \`uOpacity\`, \`uBrightness\`, \`uTint\`, \`uReveal\` (0..1, near parts first).
  - \`particles(tex, { depth, columns: 260, width: 3, size: 0.012 })\` → the picture as points (a cutout's transparent pixels have none). \`uDisperse\` 0..1 scatters it (\`uSpread\`, \`uDir\`, \`uSwirl\`, \`uStagger\` + \`uOrigin\` for a wave from a point, \`uTime\` for drift) and back to 0 re-forms it.
  - \`spectrumTerrain({ width: 8, length: 14, height: 1.4, seconds: 4, canyon: false, colors: [ground, mid, peaks] })\` → the track's spectrogram as a landscape rolling toward the camera; \`mesh.update(t)\` each frame.${music ? "" : " Only with a music track."}
  - \`const fx = post(st, { bloom: 0.6, chroma: 2, grain: 0.3, vignette: 0.4 })\` → one finishing pass; \`fx.set({ … })\` per frame: \`bloom\`, \`bloomThreshold\`, \`bloomRadius\`, \`chroma\` (px), \`grain\`, \`vignette\`, \`scanlines\`, \`dither\` (levels, 2–16) + \`ditherScale\`, \`pixelate\` (px), \`halftone\` (dot px), \`glitch\` (0..1), \`contrast\`, \`saturation\`, \`exposure\`, \`invert\`, \`tint\`, \`duotone\` + \`shadow\` / \`light\`.
  - \`const sh = shader(glsl, { channels: ["assets/hero.jpg", st], uniforms: { uHit: (t) => OE.music.pulse(t) } })\` → a stage whose whole picture is one fragment shader, Shadertoy-style (\`void mainImage(out vec4 fragColor, in vec2 fragCoord)\`, with \`iResolution\`, \`iTime\`, \`iFrame\`, \`iMusic\` = vec4(bass, mid, high, beat pulse), \`iChannel0..3\` and helpers \`oeNoise3\`, \`oeFbm\`, \`oeRot\`, \`oeLuma\`). A channel is an image, a texture, a 2D canvas you draw, or another stage (render it first each frame): film a flat world through your own lens (perspective, depth of field, refraction, chromatic split, an LED grid), turn a material into another (fur into fire, paper into water), raymarch one object, run a fluid. \`post(sh, …)\` finishes it like any stage.
  - Plain three.js works too (geometry, lights, \`THREE.ShaderMaterial\` with your own GLSL). Every uniform comes from t; no clocks, no accumulating state. Keep it to one WebGL canvas, about 300k points or 1M triangles at most: the frames render one by one.
- **Generated sound effects**: \`S.sample(t, "name", { gain, rate, pan, wet, dur, offset, reverse, fadeIn, fadeOut })\` in \`OE.score\` plays one of the film's sounds (\`OE.sounds\` lists them with their length; \`rate\` 0.5 is an octave down; a loop sound repeats for \`dur\`). Real foley beats a synth effect: use them on the picture's hits, and the kit's effects for the rest.`;

const KIT_INSTRUMENTS = `  - Instruments: \`S.pad(t, dur, ["D3","F#3","A3"], {gain, cutoff, attack, release, wet})\`, \`S.strings(t, dur, notes, {vibrato})\`, \`S.choir(t, dur, notes, {vowel: "a"|"o"|"u"})\`, \`S.organ(t, dur, notes)\`, \`S.keys(t, "A4", {gain, dur, wet, pan, bright})\` (felt piano), \`S.pluck(t, note)\` (mallet), \`S.musicBox(t, note)\`, \`S.chip(t, note, {wave: "square"|"pulse"|"triangle", dur, slide, vibrato})\` (8-bit), \`S.stab(t, notes, {dur, cutoff})\` (brass/synth stab), \`S.bass(t, note, {dur})\`, \`S.bass808(t, note, {dur, glide})\`, \`S.arp(t, dur, notes, {bpm, rate, instrument: "pluck"|"chip"|"keys"|"musicBox", order: "up"|"down"|"updown", octaves})\`.
  - Drums: \`S.kick(t)\`, \`S.snare(t, {clap})\`, \`S.hat(t, {open})\`, \`S.shaker(t)\`, and the sequencer \`S.pattern(t0, bpm, "x...x...x.x.x...", (t, velocity) => S.kick(t), { bars })\` (one character per 16th: X accent, x hit, o ghost, . rest).`;
const MUSIC_NO_INSTRUMENTS =
  "  - No instruments: the track is the music. The kit's notes, chords and drums (`S.pad`, `S.keys`, `S.pluck`, `S.arp`, `S.chime`, `S.glass`, `S.bass808`…) are for films without a track, and a render fails if the score plays its instruments over one.";

/**
 * The kit's notes and chords played over a generated track clash with its key and sound cheap next to it (the user
 * heard the same basic pads, plucks and chimes on film after film). The track is the music; the film's own sounds go on top.
 */
export function pitchedOverTrack(played: Record<string, number> | undefined): string | null {
  const used = Object.entries(played ?? {}).filter(([, n]) => n > 0);
  if (!used.length) return null;
  return `the score plays the kit's instruments over the music track (${used.map(([k, n]) => `S.${k} ×${n}`).join(", ")}): the track is the film's music, and synth notes and chords on top clash with it and sound cheap. Remove them. A pitched moment (a ring, a resonance, a chord at the turn) is a sound made for this film (\`./film sound\`) or part of the music brief.`;
}

/** The runtime contract the prompt shows; with `music`, the film has a generated track and \`OE.music\` cues; with `media`, generated images and sounds. */
export function videoContract({ music = false, media = false }: { music?: boolean; media?: boolean } = {}): string {
  return `- The composition is \`video/index.html\` plus .css, .js and .svg files next to it (at most 20 files, 200 KB each, 600 KB in total, lowercase names, nothing starting with "_", no folders named \`oe/\` or \`fonts/\`). The frame is the page: exactly ${VIDEO_SIZE.width}×${VIDEO_SIZE.height} px (vertical 9:16, for phones), ${VIDEO_FPS} fps. Style \`html, body\` to that size with \`overflow: hidden\`; \`oe/video.css\` already does, and declares the font faces of the families you list in \`fonts\`.
- In the head, in this order: \`<link rel="stylesheet" href="oe/video.css">\`, your stylesheets, \`<script src="oe/video.js"></script>\` (not deferred), then your scripts with \`defer\`, or \`type="module"\` (needed to import \`./oe/fx.js\`). The pipeline adds the oe files; don't write them.
- Your script must call \`OE.define({ duration: seconds })\` (${VIDEO_DURATION.min}–${VIDEO_DURATION.max} s; it must match \`duration_sec\` in output.json) ${music ? MUSIC_SCORE_LINE : KIT_SCORE_LINE} \`OE.define({ duration, motionBlur: true })\` (or 2–4) blends sub-frames into each frame like a camera shutter: worth it for fast camera moves and whip pans, but the render takes that many times longer.
- Motion, option 1: CSS \`@keyframes\` animations. They all run on one timeline that starts at 0 s: time a scene with \`animation-delay\` (e.g. \`animation: rise .6s 3.2s both cubic-bezier(.2,.8,.2,1)\`). Use \`both\` fill so elements hold their first state before their delay and their last state after. Only animations that exist when the page loads are driven; don't add or remove animated classes later.
- Motion, option 2 (more control): \`OE.onFrame((t) => { … })\` runs on every frame with the time in seconds: set styles, SVG attributes, text, or draw on a canvas from \`t\` alone. Helpers, all pure functions of t:
  - \`OE.range(t, start, end, OE.ease.outCubic)\` (0..1 progress), \`OE.lerp(a, b, p)\`, \`OE.clamp\`, \`OE.ease.{linear, inQuad, outQuad, inOutQuad, inCubic, outCubic, inOutCubic, outQuart, inOutQuart, outExpo, inOutExpo, outBack, outElastic}\`, \`OE.noise(x, channel)\` (smooth -1..1).
  - Springs: \`OE.spring(t, at, from, to, { freq: 2.2, damping: 0.72 })\` (released at \`at\`; damping 1 = no overshoot, 0.4 = bouncy) and \`OE.springs(t, [[t0, v0], [t1, v1], …], opts)\` (a value that springs to each new target, keeping its momentum). Keyframes: \`OE.tween(t, [[t0, v0], [t1, v1, OE.ease.outExpo], …])\`.
  - Rhythm: \`const g = OE.grid(bpm, { offset })\` → \`g.beat\`, \`g.bar\` (seconds), \`g.at(bar, beat)\`, \`g.index(t)\`, \`g.phase(t)\`, \`g.pulse(t, { decay, every })\` (1 on each beat, falling off: make things breathe with the music). \`OE.stagger(t, start, i, { step, dur, fn })\`, \`OE.scene(t, from, to)\` → \`{ on, p, local }\`.
  - Texture: \`OE.steps(t, 12)\` (time on twos, for stop-motion), \`OE.boil(t, channel, amp, fps)\` (hand-drawn line jitter), \`OE.shake(t, at, { amp, dur })\` → \`{ x, y, r }\`, \`OE.mix(colorA, colorB, p)\`, \`OE.seeded(n)\` (an independent seeded random generator).
  - Type and lines: \`OE.split(el, "chars" | "words")\` once at load returns spans to animate one by one (the text still reads as words); \`OE.draw(svgPath, p)\` draws a stroke on from 0 to 1.
- A canvas (2D, or WebGL through \`oe/fx.js\` below) is fine for particles, pixel art, halftones, fields and 3D; draw it from \`t\` in \`OE.onFrame\`. A WebGL context of your own needs \`{ preserveDrawingBuffer: true }\`.
- With a music track, \`OE.music\` also has the spectrum, for pictures that react to the sound: \`OE.music.spectrum(t)\` (24 bands, lows first, each 0..1), \`OE.music.band(t, "sub" | "bass" | "low" | "mid" | "high" | "air")\` or \`band(t, from, to)\`, \`OE.music.bass(t)\`, \`mid(t)\`, \`high(t)\`, and \`OE.music.spectrogram\` ({ step, bands, values }). React with intent (a pupil that dilates on the kick, a terrain that is the song), not everything wobbling.
- \`OE.freeze(t, moments, hold)\` → { t, frozen, p, at }: bullet time. The subject stops for \`hold\` s at each moment (beats, hits) while you keep moving the camera with the real t.
- Every frame must depend only on its time: no timers, requestAnimationFrame, video or audio elements, or reading the clock. \`Math.random\` is seeded (the same on every render) and the clock is frozen; the renderer seeks backwards and forwards, so nothing may accumulate from one frame to the next (compute positions from t, never step a simulation).
- Sound: \`OE.score\` gets an OfflineAudioContext \`ctx\` (48 kHz stereo, the video's length) and the sound kit \`S\`.${music ? MUSIC_SOUND_NOTE : ""} Schedule at absolute seconds (use the same grid as the picture). The time always comes first.
${music ? MUSIC_NO_INSTRUMENTS : KIT_INSTRUMENTS}
  - Design: \`S.whoosh(t, dur, {from, to})\`, \`S.riser(t, dur)\` (ends at t + dur), \`S.swell(t, dur)\`, \`S.impact(t)\`, ${music ? "" : "`S.chime(t, note)`, `S.glass(t, note)`, "}\`S.tick(t, {pitch})\`, \`S.pop(t, {pitch})\`, \`S.paper(t)\`, \`S.scribble(t, dur)\`, \`S.typewriter(t, {bell})\`, \`S.thud(t)\`, \`S.boing(t)\`, \`S.snap(t)\`, \`S.shutter(t)\`, \`S.heartbeat(t)\`, \`S.glitch(t, dur)\`, \`S.zap(t)\`, \`S.coin(t)\`, \`S.crackle(t, dur)\`.
  - Mix moves: \`S.duck(t)\` (dip the music under a hit), \`S.pump(from, to, bpm)\` (sidechain pulse on every beat), \`S.muffle(t, cutoff)\` / \`S.unmuffle(t)\` (the music heard through a wall until the drop; call them in time order), \`S.fadeOut(t, dur)\`.
  - Notes are names ("C#4", "Bb2") or Hz; \`S.at(bpm, bar, beat)\` gives seconds on a grid. Lower-level: \`S.osc(type, hz, t, dur)\`, \`S.filter(type, hz, q)\`, \`S.noise(t, dur)\`, \`S.env(param, t, {attack, hold, release, peak})\`, and \`S.out({gain, wet, pan})\` / \`S.fxOut(…)\` return a GainNode on the music / effects bus (with reverb send). Levels are normalised after rendering; keep the mix balanced, not loud.
- Fonts: only the families you list in \`fonts\` (from the font list), loaded by oe/video.css. Nothing may load from anywhere else: no web fonts, images, scripts or media from other sites, no fetch, storage or workers. Inline SVG, CSS, SVG filters (feTurbulence grain, displacement), canvas and WebGL are your drawing tools${media ? ", with the generated images as material" : ""}.
${media ? MEDIA_LINES(music) : "- `oe/fx.js` (three.js: `stage`, `imagePlane`, `particles`, `spectrumTerrain`, `shader`, `post`) is there for 3D, particles and post-processing on shapes you build in code. `shader(glsl, { channels, uniforms })` makes the whole picture one Shadertoy-style fragment shader (`mainImage`, `iResolution`, `iTime`, `iMusic` = vec4(bass, mid, high, beat pulse), `iChannel0..3` from a 2D canvas you draw or another stage, helpers `oeNoise3`, `oeFbm`, `oeRot`, `oeLuma`): raymarched objects, fluids, refraction, a lens you film your own flat world through. This film has no generated images."}
- The page's address is unknown until the test page is published: an element with \`data-oe-url\` gets it as its text then (and is hidden before), so an end card can show it. Never write a made-up address.
- Required, word for word, on the last frame: "${CONCEPT_NOTICE}", visible, not faded, at least ${MIN_NOTICE_PX}px.
- The renderer also checks the craft, every ${SAMPLE_STEP} s: a sentence held still while running off the frame, two texts of similar size held on top of each other, words held smaller than ${MIN_TEXT_PX}px, more than ${MAX_STILL_SEC} s where nothing on screen changes (the last ${END_HOLD_SEC} s may hold), and an opening that doesn't move in its first ${OPENING_SEC} s.`;
}

export const VIDEO_CONTRACT = videoContract();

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

/** Waits for OE.ready promises (textures, images): an error message when they fail or never settle. */
async function waitReady(page: import("playwright-core").Page, timeoutMs = 60_000): Promise<string | null> {
  const ready = page.evaluate("window.__oeVideo && window.__oeVideo.ready ? window.__oeVideo.ready() : null").then(
    () => null,
    (err: Error) => `loading failed before the first frame: ${scriptError(err)}`,
  );
  const timeout = new Promise<string>((ok) => setTimeout(() => ok(`OE.ready: something the film waits for never finished loading (${timeoutMs / 1000} s)`), timeoutMs).unref());
  return Promise.race([ready, timeout]);
}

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

/** oe/fx.js, the WebGL kit (an ES module on oe/three.module.js). */
export function readFxStatic(): string {
  return readFileSync(path.join(repoRoot(), "packages", "stages", "src", "video", "static", "oe-fx.js"), "utf8");
}

const threeBuild = (file: string) => path.join(path.dirname(createRequire(import.meta.url).resolve("three")), file);

/** three.js as the composition imports it: oe/three.module.js (and the core it imports, oe/three.core.js). */
export function threeFiles(): Record<string, string> {
  const mod = readFileSync(threeBuild("three.module.min.js"), "utf8").replace(/(["'])\.\/three\.core\.min\.js\1/g, '"./three.core.js"');
  return { "oe/three.module.js": mod, "oe/three.core.js": readFileSync(threeBuild("three.core.min.js"), "utf8") };
}

/** A generated image as the runtime describes it (OE.assets). */
export interface AssetInfo {
  width: number;
  height: number;
  cutout: boolean;
  depth: boolean;
}

/** oe/video.js with this render's configuration. */
export function videoScript(config: { url: string | null; music?: MusicCues | null; sounds?: Record<string, { duration: number; loop: boolean }>; assets?: Record<string, AssetInfo> }): string {
  const json = JSON.stringify({ width: VIDEO_SIZE.width, height: VIDEO_SIZE.height, fps: VIDEO_FPS, url: config.url, music: config.music ?? null, sounds: config.sounds ?? {}, assets: config.assets ?? {} });
  return readVideoStatic().replace(/\/\*OE_CONFIG\*\/ const CONFIG = \{[^\n]*\};/, () => `/*OE_CONFIG*/ const CONFIG = ${json};`);
}

/** The generated media a composition gets: files served under assets/, and what the runtime says about them. */
export interface FilmMediaInput {
  /** Published name under assets/ → absolute path of the file. */
  files: Record<string, string>;
  assets: Record<string, AssetInfo>;
  /** Decoded sound effects for S.sample. */
  sounds: Record<string, { sampleRate: number; channels: number; base64: string; loop: boolean }>;
}

const soundInfo = (media?: FilmMediaInput) =>
  Object.fromEntries(Object.entries(media?.sounds ?? {}).map(([n, s]) => [n, { duration: Math.round((s.base64.length * 0.75) / 2 / s.channels / s.sampleRate * 1000) / 1000, loop: s.loop }]));

/** The composition as it is served: its files plus the runtime, the WebGL kit, the font faces, fonts and media. */
export function videoSiteFiles(files: PageFiles, fonts: readonly string[], url: string | null = null, music: MusicCues | null = null, media?: FilmMediaInput): SiteFiles {
  const { keys } = pageFonts(fonts);
  const out: SiteFiles = { ...files };
  out["oe/video.js"] = videoScript({ url, music, sounds: soundInfo(media), assets: media?.assets });
  out["oe/fx.js"] = readFxStatic();
  Object.assign(out, threeFiles());
  for (const [name, file] of Object.entries(media?.files ?? {})) out[`assets/${name}`] = readFileSync(file);
  out["oe/video.css"] = [VIDEO_CSS, fontFaceRules(keys, "../fonts/")].join("\n");
  for (const k of keys) for (const face of FONTS[k].faces as readonly Face[]) out[`fonts/${face.file}`] = readFileSync(fontPath(face));
  out._headers = `/*\n  Content-Security-Policy: ${CSP}\n  X-Content-Type-Options: nosniff\n`;
  return out;
}

/** Problems with the files themselves (format, network, code evaluation), before anything runs. */
export function staticVideoErrors(files: PageFiles, fonts: readonly string[]): string[] {
  const errors = pageFilesErrors(files).map((e) => e.replace(/\bsite\//g, "video/"));
  for (const p of Object.keys(files)) if (/^(oe|fonts|assets)\//.test(p)) errors.push(`video/${p}: oe/, fonts/ and assets/ are added by the pipeline`);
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

/**
 * ffmpeg without blocking the worker's event loop (spawnSync would stall every other job's heartbeat and the film
 * studio's, which the agent's ./film reads as "not running"). Resolves with the exit status and output.
 */
export function ffmpegAsync(args: readonly string[], input?: Buffer): Promise<{ ok: boolean; stdout: Buffer; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(ffmpegPath(), args, { stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    child.stdout!.on("data", (d: Buffer) => out.push(d));
    child.stderr!.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", (e) => resolve({ ok: false, stdout: Buffer.alloc(0), stderr: String(e) }));
    child.on("close", (code) => resolve({ ok: code === 0, stdout: Buffer.concat(out), stderr: err }));
    if (input) child.stdin!.end(input);
  });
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
  /** The generated music track the film plays (absent: scored with the kit only). */
  music?: { provider: string; hash: string; generated: boolean; bpm: number; sections: MusicCues["sections"] };
  /** Sub-frames blended per frame (OE.define({ motionBlur })); 1 = none. */
  motionBlur?: number;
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
  landing: Parameters<typeof lintPageText>[1];
  trademarks: readonly string[];
  /** Declared length (output.json); must match OE.define. */
  durationSec?: number;
  /** Output base name inside the videos dir (`<name>.mp4`, `<name>.jpg`). Without it, only the checks run. */
  name?: string;
  url?: string | null;
  /** A generated music track: its cues (OE.music) and its samples (played on the kit's music bus). */
  music?: { cues: MusicCues; track: { sampleRate: number; channels: number; base64: string }; provider: string; hash: string; generated: boolean };
  /** Generated images (served under assets/) and sound effects (S.sample). */
  media?: FilmMediaInput;
  browser?: Browser;
  /** Render every nth frame only (quick looks while writing a composition). */
  frameStep?: number;
  /** Write a contact sheet (one still per second, PNG) here, for the repair run to look at. */
  contactSheet?: string;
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

  const site = await serveSite(videoSiteFiles(input.files, input.fonts, input.url ?? null, input.music?.cues ?? null, input.media));
  const browser = input.browser ?? (await launchBrowser({ gpu: true }));
  const tmp = input.name ? path.join(videosDir(), `.${input.name}.tmp`) : null;
  let ctx: import("playwright-core").BrowserContext | undefined;
  try {
    ctx = await browser.newContext({ viewport: VIDEO_SIZE, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "no-preference" });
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
    page.on("response", (r) => {
      if (r.status() === 404) report.errors.push(`video/${new URL(r.url()).pathname.replace(/^\//, "")} was requested but doesn't exist${/\/assets\//.test(r.url()) ? ` (the film's assets are: ${Object.keys(input.media?.files ?? {}).join(", ") || "none"})` : ""}`);
    });
    await page.goto(`${site.url}index.html?render`, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready.then(() => undefined)");
    const notReady = await waitReady(page);
    if (notReady) report.errors.push(notReady);
    const info = (await page.evaluate("window.__oeVideo ? window.__oeVideo.info() : null")) as { duration: number | null; hasScore: boolean; motionBlur?: number } | null;
    if (!info) {
      report.errors.push("oe/video.js did not load: include <script src=\"oe/video.js\"></script> before your scripts");
      return done();
    }
    const duration = info.duration;
    if (typeof duration !== "number" || !Number.isFinite(duration)) report.errors.push("OE.define({ duration }) was never called");
    else if (duration < VIDEO_SECONDS.min || duration > VIDEO_SECONDS.max) report.errors.push(`duration ${duration} s: keep it between ${VIDEO_SECONDS.min} and ${VIDEO_SECONDS.max} s`);
    else if (input.durationSec !== undefined && Math.abs(input.durationSec - duration) > 0.5) report.errors.push(`OE.define says ${duration} s but duration_sec is ${input.durationSec}`);
    if (!info.hasScore && !input.music) report.errors.push("no soundtrack: call OE.score(async (ctx, S) => { … })");
    if (input.music) {
      const m = input.music;
      report.music = { provider: m.provider, hash: m.hash, generated: m.generated, bpm: m.cues.bpm, sections: m.cues.sections };
      await page.evaluate(`window.__oeVideo.setTrack(${JSON.stringify(m.track.base64)}, ${m.track.sampleRate}, ${m.track.channels})`);
    }
    if (input.media && Object.keys(input.media.sounds).length) await page.evaluate(`window.__oeVideo.setSamples(${JSON.stringify(input.media.sounds)})`);
    if (report.errors.length) {
      // A script that threw while loading is usually why: say so.
      report.errors.push(...[...new Set(pageErrors)].slice(0, 5).map((e) => `script error: ${e.slice(0, 200)}`));
      return done();
    }
    report.durationSec = duration;

    // Walk the timeline every SAMPLE_STEP s: the text it shows (opacity aside: the lint reads everything visible in
    // layout), the text blocks as the viewer sees them, and a small screenshot (dead time, the contact sheet).
    const cdp = await ctx.newCDPSession(page);
    const texts = new Set<string>();
    const samples: Sample[] = [];
    const sheet: Array<{ t: number; png: string }> = [];
    const steps = Math.floor(duration! / SAMPLE_STEP + 1e-6);
    for (let k = 0; k <= steps; k++) {
      const t = Math.min(k * SAMPLE_STEP, duration! - 1 / VIDEO_FPS);
      const failed = await seek(page, t).then(() => null, (err: Error) => scriptError(err));
      if (failed) {
        report.errors.push(`OE.onFrame failed at ${Number(t.toFixed(2))} s: ${failed}`);
        return done();
      }
      for (const line of ((await page.evaluate("document.body.innerText")) as string).split("\n")) if (line.trim()) texts.add(line.trim());
      const boxes = (await page.evaluate(LAYOUT_PROBE)) as TextBox[];
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, clip: { x: 0, y: 0, width: VIDEO_SIZE.width, height: VIDEO_SIZE.height, scale: 0.2 } });
      samples.push({ t, texts: boxes, hash: createHash("sha1").update(shot.data).digest("hex") });
      if (k % Math.round(1 / SAMPLE_STEP) === 0) sheet.push({ t, png: shot.data });
    }
    report.visibleText = [...texts].join("\n");
    const lint = lintPageText(report.visibleText, input.landing, input.trademarks);
    report.errors.push(...lint.errors.filter((e) => e.startsWith("page:")).map((e) => e.replace(/^page:/, "video:")));
    report.errors.push(...craftErrors(samples, duration!, VIDEO_SIZE));
    if (input.contactSheet) await writeContactSheet(ctx, sheet, input.contactSheet).catch((err: Error) => report.warnings.push(`contact sheet not written: ${err.message}`));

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
    })) as { peak: number; rms: number; perSec: number[]; played?: Record<string, number>; base64: string; sampleRate: number } | null;
    if (!audio) {
      if (!report.errors.some((e) => e.startsWith("the soundtrack failed"))) report.errors.push("no soundtrack");
    }
    else {
      report.audio = { peak: audio.peak, rms: audio.rms, perSec: audio.perSec };
      if (!(audio.rms > MIN_RMS)) report.errors.push(`the soundtrack is (nearly) silent (RMS ${audio.rms.toFixed(5)})`);
      const pitched = input.music ? pitchedOverTrack(audio.played) : null;
      if (pitched) report.errors.push(pitched);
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
    // Motion blur: n sub-frames spread over half a frame (a 180° shutter), averaged by ffmpeg, the last of each group kept.
    const blur = Math.max(1, Math.min(4, Math.floor(info.motionBlur ?? 1)));
    report.motionBlur = blur;
    const blurFilter = blur > 1 ? ["-vf", `tmix=frames=${blur},select='eq(mod(n\\,${blur})\\,${blur - 1})',setpts=N/(${fps}*TB)`] : [];
    const audioFilter = await loudnormFilter(wav);
    const ff = spawn(
      ffmpegPath(),
      ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(fps * blur), "-c:v", "mjpeg", "-i", "-", "-i", wav,
        "-map", "0:v", "-map", "1:a", ...blurFilter, "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-maxrate", "10M", "-bufsize", "20M", "-pix_fmt", "yuv420p", "-r", String(VIDEO_FPS),
        "-af", audioFilter, "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", "-shortest", mp4],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    let ffErr = "";
    ff.stderr.on("data", (d) => (ffErr += String(d)));
    const ffDone = new Promise<number>((ok) => ff.on("close", (code) => ok(code ?? 1)));
    let poster: Buffer | undefined;
    const posterAt = Math.round(Math.max(0, duration! - 1.2) * VIDEO_FPS);
    const last = duration! - 1e-3;
    for (let i = 0; i < total; i += step) {
      for (let k = 0; k < blur; k++) {
        const offset = blur > 1 ? ((k + 0.5) / blur - 0.5) * 0.5 : 0;
        await seek(page, Math.max(0, Math.min(last, (i + offset) / VIDEO_FPS)));
        const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 94, optimizeForSpeed: true });
        const buf = Buffer.from(shot.data, "base64");
        if (i >= posterAt && !poster && k === blur - 1) poster = buf;
        if (!ff.stdin.write(buf)) await new Promise((ok) => ff.stdin.once("drain", ok));
      }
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
    return done();
  } finally {
    // Every exit closes its context: early returns (a failed check) used to leave pages open in a shared browser.
    await ctx?.close().catch(() => undefined);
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
async function loudnormFilter(wav: string): Promise<string> {
  const r = await ffmpegAsync(["-hide_banner", "-i", wav, "-af", "loudnorm=I=-14:TP=-1.5:print_format=json", "-f", "null", "-"]);
  const json = /\{[^{}]*"input_i"[^{}]*\}/.exec(r.stderr)?.[0];
  const measured = json ? Number((JSON.parse(json) as Record<string, string>).input_i) : NaN;
  if (!Number.isFinite(measured)) return "loudnorm=I=-14:TP=-1.5";
  const gain = Math.max(-20, Math.min(20, -14 - measured));
  return `volume=${gain.toFixed(2)}dB,alimiter=limit=0.84:attack=3:release=60:level=false`;
}

/** One still per second on a grid, labelled with its time: how a director checks a cut at a glance. */
async function writeContactSheet(ctx: import("playwright-core").BrowserContext, shots: ReadonlyArray<{ t: number; png: string }>, file: string): Promise<void> {
  if (!shots.length) return;
  const cols = Math.min(8, shots.length);
  const cells = shots.map((s) => `<figure><img src="data:image/png;base64,${s.png}"><figcaption>${s.t.toFixed(0)} s</figcaption></figure>`).join("");
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: cols * 226 + 10, height: 400 });
    await page.setContent(
      `<!doctype html><style>body{margin:0;padding:5px;background:#111;display:grid;grid-template-columns:repeat(${cols},216px);gap:10px;font:600 14px system-ui,sans-serif;color:#ddd}figure{margin:0}img{display:block;width:216px;height:384px}figcaption{padding:3px 0 0}</style>${cells}`,
    );
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, await page.screenshot({ type: "png", fullPage: true }));
  } finally {
    await page.close();
  }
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
export async function videoStills(files: PageFiles, fonts: readonly string[], times: readonly number[], opts: { url?: string | null; browser?: Browser; music?: MusicCues | null; media?: FilmMediaInput } = {}): Promise<Buffer[]> {
  const site = await serveSite(videoSiteFiles(files, fonts, opts.url ?? null, opts.music ?? null, opts.media));
  const browser = opts.browser ?? (await launchBrowser({ gpu: true }));
  try {
    const ctx = await browser.newContext({ viewport: VIDEO_SIZE, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${site.url}index.html?render`, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready.then(() => undefined)");
    const notReady = await waitReady(page);
    if (notReady) errors.push(notReady);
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
