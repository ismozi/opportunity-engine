import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FilmPlanSchema, PageLandingSchema, VideoOutputSchema, repoRoot } from "@oe/core";
import {
  ensureMusic,
  fakeMediaBackend,
  fakeMusicProvider,
  ffmpegPath,
  filmAssetFiles,
  launchBrowser,
  produceFilmMedia,
  readSiteDir,
  renderVideo,
  soundPcm,
  staticVideoErrors,
  trackPcm,
  videoSiteFiles,
  videoStills,
  type FilmMediaInput,
  type RenderVideoInput,
} from "../src";

/**
 * The video renderer on real compositions: the Told sample passes every check; broken films fail on what is wrong
 * with them; a short film encodes to an H.264 + AAC MP4 with a poster. Needs the headless Chromium and ffmpeg.
 */

const dir = path.join(repoRoot(), "fixtures", "video", "told");
const told = readSiteDir(path.join(dir, "video")).files;
const toldOut = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(dir, "output.json"), "utf8")));
const landing = PageLandingSchema.parse(JSON.parse(readFileSync(path.join(dir, "landing.json"), "utf8")));

/** Keeps a test film's frame alive (the craft checks fail a film where nothing changes for seconds). */
const DRIFT = `OE.onFrame((t) => { document.getElementById("h").style.transform = "translateY(" + -t * 4 + "px)"; });`;

/** A minimal 12-second film: one line of type, the notice, a two-chord score. */
function tiny(over: { script?: string; html?: string } = {}): Record<string, string> {
  return {
    "index.html": over.html ?? `<!doctype html><html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="oe/video.css"><link rel="stylesheet" href="s.css"><script src="oe/video.js"></script><script src="f.js" defer></script></head><body><h1 id="h">Never lose a recipe again</h1><p class="n">In development. Coming soon.</p></body></html>`,
    "s.css": "body{background:#123;color:#fff;font-family:Archivo,sans-serif} h1{font-size:120px;margin:300px 80px 0} .n{font-size:40px;margin:900px 80px 0}",
    "f.js":
      over.script ??
      `OE.define({ duration: 12 });
OE.onFrame((t) => { document.getElementById("h").style.transform = "translateY(" + ((1 - OE.range(t, 0, 1, OE.ease.outCubic)) * 200 - t * 4) + "px)"; });
OE.score(async (ctx, S) => { S.pad(0, 6, ["C3","E3","G3"]); S.pad(6, 6, ["F3","A3","C4"]); S.kick(0); S.chime(1, "E6"); });`,
  };
}

let browser: Browser;
let videos: string;
beforeAll(async () => {
  browser = await launchBrowser();
  videos = mkdtempSync(path.join(os.tmpdir(), "oe-videos-"));
  process.env.OE_VIDEOS_DIR = videos;
}, 60_000);
afterAll(async () => {
  await browser?.close();
  delete process.env.OE_VIDEOS_DIR;
  rmSync(videos, { recursive: true, force: true });
});

const check = (files: Record<string, string>, durationSec = 12) => renderVideo({ files, fonts: ["Archivo"], landing, trademarks: ["Apple"], durationSec, browser });

/** A generated track from the fake provider, as the Video stage hands it to the renderer. */
async function fakeMusic(brief: NonNullable<ReturnType<typeof VideoOutputSchema.parse>["music"]>, bpm: number, durationSec: number): Promise<RenderVideoInput["music"]> {
  const t = await ensureMusic(fakeMusicProvider(), { brief, bpm, durationSec });
  return { cues: t.cues, track: trackPcm(t.file, durationSec), provider: t.provider, hash: t.hash, generated: t.generated };
}

/** A two-run sample's media, as the Video stage hands it to the renderer: fake images, sounds and track from its treatment. */
async function treatmentMedia(folder: string): Promise<{ music?: RenderVideoInput["music"]; media?: FilmMediaInput }> {
  const file = path.join(folder, "treatment.json");
  if (!existsSync(file)) return {};
  const plan = FilmPlanSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const made = await produceFilmMedia(fakeMediaBackend(), plan, { jobId: 1, budgetUsd: 0.2 });
  const media: FilmMediaInput = {
    files: filmAssetFiles(made),
    assets: Object.fromEntries(made.images.map((i) => [i.name, { width: i.width, height: i.height, cutout: !!i.cutout, depth: !!i.depth }])),
    sounds: soundPcm(made.sounds),
  };
  return { media, music: plan.music ? await fakeMusic(plan.music, plan.tempo_bpm, plan.duration_sec) : undefined };
}

describe("video renderer", () => {
  it("passes the Told sample film: its text, the notice on the last frame and a real soundtrack", async () => {
    const r = await renderVideo({ files: told, fonts: toldOut.fonts, landing, trademarks: [], durationSec: toldOut.duration_sec, browser });
    expect(r.errors).toEqual([]);
    expect(r.durationSec).toBe(35);
    expect(r.visibleText).toContain("Every family");
    expect(r.visibleText).toContain("In development. Coming soon.");
    expect(r.audio!.rms).toBeGreaterThan(0.01);
    expect(r.audio!.perSec).toHaveLength(35);
  }, 60_000);

  it("passes every sample film, each in a different form, with the checks a real run gets", async () => {
    const root = path.join(repoRoot(), "fixtures", "video");
    const forms = new Set<string>();
    for (const name of readdirSync(root)) {
      const out = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(root, name, "output.json"), "utf8")));
      const page = PageLandingSchema.parse(JSON.parse(readFileSync(path.join(root, name, "landing.json"), "utf8")));
      const made = await treatmentMedia(path.join(root, name));
      const music = out.music ? await fakeMusic(out.music, out.tempo_bpm, out.duration_sec) : made.music;
      const r = await renderVideo({ files: readSiteDir(path.join(root, name, "video")).files, fonts: out.fonts, landing: page, trademarks: [], durationSec: out.duration_sec, browser, music, media: made.media });
      expect(r.errors, name).toEqual([]);
      expect(r.visibleText, name).toContain("In development. Coming soon.");
      // A film on a generated track may re-score a kit film (capo-sheet-music): the kit films each have their own form.
      if (!out.music) forms.add(out.form);
      else expect(r.music, name).toMatchObject({ provider: "fake", sections: out.music.sections.map((s) => expect.objectContaining({ name: s.name })) });
    }
    expect(forms.size).toBe(readdirSync(root).filter((n) => !JSON.parse(readFileSync(path.join(root, n, "output.json"), "utf8")).music).length);
  }, 180_000);

  it("refuses timers, the network, outside files and media elements before running anything", () => {
    const errors = staticVideoErrors(
      {
        ...tiny(),
        "f.js": `setTimeout(() => 1, 10); fetch("https://x.example/a"); requestAnimationFrame(() => 0); new Audio("a.mp3");`,
        "s.css": `@import url(https://fonts.example.com/a.css);`,
        "oe/video.js": "//",
      },
      ["Comic Papyrus"],
    );
    const all = errors.join("\n");
    expect(all).toMatch(/timers or requestAnimationFrame/);
    expect(all).toMatch(/talks to the network/);
    expect(all).toMatch(/loads from another site/);
    expect(all).toMatch(/plays media itself/);
    expect(all).toMatch(/oe\/, fonts\/ and assets\/ are added by the pipeline/);
    expect(all).toMatch(/Comic Papyrus not in the font list/);
  });

  it("fails a film without sound, without the notice, with a dishonest line or the wrong length", async () => {
    const silent = await check(tiny({ script: "OE.define({ duration: 12 }); OE.score(async () => {});" }));
    expect(silent.errors.join("\n")).toMatch(/silent/);
    const noScore = await check(tiny({ script: "OE.define({ duration: 12 });" }));
    expect(noScore.errors.join("\n")).toMatch(/no soundtrack/);

    const noNotice = await check(tiny({ html: tiny()["index.html"]!.replace("In development. Coming soon.", "Soon") }));
    expect(noNotice.errors.join("\n")).toMatch(/In development\. Coming soon\.".*missing/);
    const faded = await check({ ...tiny(), "s.css": `${tiny()["s.css"]} .n{opacity:.3}` });
    expect(faded.errors.join("\n")).toMatch(/not faded/);

    const dishonest = await check(tiny({ html: tiny()["index.html"]!.replace("Never lose a recipe again", "Download now, trusted by 10,000+ users") }));
    expect(dishonest.errors.join("\n")).toMatch(/video: dishonest claim/);

    const long = await check(tiny(), 20);
    expect(long.errors.join("\n")).toMatch(/OE\.define says 12 s but duration_sec is 20/);
    const tooShort = await check(tiny({ script: "OE.define({ duration: 4 }); OE.score(async (c, S) => S.kick(0));" }), 4);
    expect(tooShort.errors.join("\n")).toMatch(/keep it between 12 and 45 s/);
  }, 120_000);

  it("accepts the sound kit with the note first (a real run wrote S.pad(notes, t, dur)) and reports a bad time as a fixable error", async () => {
    const swapped = await check(tiny({ script: `OE.define({ duration: 12 }); ${DRIFT} OE.score(async (ctx, S) => { S.pad(["C3","E3","G3"], 0, 6); S.keys("C4", 1); S.kick(0); });` }));
    expect(swapped.errors).toEqual([]);
    const nan = await check(tiny({ script: `OE.define({ duration: 12 }); OE.score(async (ctx, S) => { S.kick(0); S.pad(undefined * 2, 6, ["C3"]); });` }));
    expect(nan.errors.join("\n")).toMatch(/the soundtrack failed: .*S\.pad: t must be a finite number of seconds, got null\. Use S\.pad\(t, dur, notes, opts\) \(at f\.js:1:\d+\)/);
    const frame = await check(tiny({ script: `${tiny()["f.js"]}\nOE.onFrame((t) => { if (t > 3) null.x; });` }));
    expect(frame.errors.join("\n")).toMatch(/OE\.onFrame failed at 3\.25 s/);
  }, 120_000);

  it("blocks requests to other sites and reports script errors", async () => {
    const r = await check(tiny({ script: `${tiny()["f.js"]}\nthrow new Error("boom");` }));
    expect(r.errors.join("\n")).toMatch(/script error: .*boom/);
    const site = videoSiteFiles(tiny(), ["Archivo"]);
    expect(String(site._headers)).toMatch(/connect-src 'none'/);
    expect(Object.keys(site).some((k) => k.startsWith("fonts/"))).toBe(true);
  }, 60_000);

  it("gives compositions springs, a beat grid, split text, drawn lines and stop-motion time, all pure functions of t", async () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="oe/video.css"><link rel="stylesheet" href="s.css"><script src="oe/video.js"></script><script src="f.js" defer></script></head><body>
<h1 id="h">Change the key</h1><svg width="1080" height="400"><path id="p" d="M100 200 C 400 0, 700 400, 1000 200" stroke="#fff" stroke-width="12" fill="none"/></svg><p id="out"></p><p class="n">In development. Coming soon.</p></body></html>`;
    const script = `OE.define({ duration: 12 });
const g = OE.grid(120, { offset: 0.5 });
const chars = OE.split(document.getElementById("h"), "chars");
const path = document.getElementById("p");
const rnd = OE.seeded(7);
const jitter = Array.from({ length: 5 }, () => rnd());
OE.onFrame((t) => {
  chars.forEach((c, i) => { c.style.transform = "translateY(" + OE.spring(t, 0.2 + i * 0.05, 120, 0, { freq: 2.5, damping: 0.6 }) + "px)"; });
  OE.draw(path, OE.range(t, 1, 3, OE.ease.outCubic));
  const x = OE.springs(t, [[0, 0], [2, 300], [2.3, 100]]) + OE.boil(t, 1, 3) + OE.shake(t, 4).x;
  const y = OE.tween(t, [[0, 0], [5, 200, OE.ease.outExpo], [10, 50]]);
  document.getElementById("out").textContent = [g.index(t), g.phase(t).toFixed(3), g.pulse(t).toFixed(3), OE.steps(t, 12).toFixed(3), Math.round(x), Math.round(y), OE.mix("#000", "#ffffff", 0.5), jitter[0].toFixed(4)].join(" ");
  document.body.style.background = OE.mix("#123456", "#654321", OE.scene(t, 0, 12).p);
});
OE.score(async (ctx, S) => { S.pad(0, 12, ["C3", "E3", "G3"]); });`;
    const files = { "index.html": html, "s.css": `${tiny()["s.css"]} #out{font-size:40px}`, "f.js": script };
    const r = await check(files);
    expect(r.errors).toEqual([]);
    expect(r.visibleText).toContain("Change the key");
    expect(r.visibleText).toMatch(/rgb\(128, 128, 128\)/);
    // Seeking back and forth gives the same frame.
    const [a, , b] = await videoStills(files, ["Archivo"], [5.3, 9.1, 5.3], { browser });
    expect(Buffer.compare(a!, b!)).toBe(0);
  }, 120_000);

  it("plays every instrument, effect and mix move of the sound kit", async () => {
    const score = `OE.score(async (ctx, S) => {
  S.muffle(0, 400); S.unmuffle(4);
  S.strings(0, 3, ["C3", "G3"]); S.choir(1, 3, ["E4"], { vowel: "o" }); S.organ(2, 2, ["C4", "E4"]);
  S.stab(3, ["C4", "E4", "G4"]); S.bass808(3.5, "C2", { glide: "G2" }); S.musicBox(4, "E5"); S.chip(4.5, "C5", { wave: "pulse", slide: 2, vibrato: 20 });
  S.arp(5, 2, ["C4", "E4", "G4"], { bpm: 120, instrument: "chip", order: "updown", octaves: 2 });
  S.pattern(6, 120, "x...x...x.x.X...", (t, v) => S.kick(t, { gain: v }), { bars: 2 });
  S.pump(6, 10, 120);
  S.glitch(7); S.typewriter(7.5, { bell: true }); S.scribble(8, 0.5); S.boing(8.5); S.heartbeat(9); S.glass(9.5, "E6"); S.thud(10); S.zap(10.2); S.coin(10.4); S.snap(10.6); S.shutter(10.8);
  S.strings(["A3"], 11, 1);
});`;
    const r = await check(tiny({ script: `OE.define({ duration: 12 }); ${DRIFT} ${score}` }));
    expect(r.errors).toEqual([]);
    expect(r.audio!.perSec.every((db) => db > -60)).toBe(true);
    const bad = await check(tiny({ script: `OE.define({ duration: 12 }); ${DRIFT} OE.score(async (ctx, S) => { S.pattern(0, "fast", "x...", () => 0); });` }));
    expect(bad.errors.join("\n")).toMatch(/S\.pattern: bpm must be a positive number/);
  }, 120_000);

  it("fails what a viewer sees at once: lines on top of each other, a sentence off the frame, dead time", async () => {
    const page = (body: string, script = DRIFT) => ({
      "index.html": `<!doctype html><html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="oe/video.css"><link rel="stylesheet" href="s.css"><script src="oe/video.js"></script><script src="f.js" defer></script></head><body><h1 id="h">Moving</h1>${body}<p class="n">In development. Coming soon.</p></body></html>`,
      "s.css": `${tiny()["s.css"]} .a,.b{position:absolute;left:80px;top:700px;font-size:90px;margin:0;width:900px} .b{top:720px} .wide{position:absolute;left:300px;top:1000px;font-size:90px;margin:0;white-space:nowrap}`,
      "f.js": `OE.define({ duration: 12 }); ${script} OE.score(async (ctx, S) => { S.pad(0, 12, ["C3", "E3", "G3"]); });`,
    });
    const overlap = await check(page(`<p class="a">Every family has a story</p><p class="b">nobody ever wrote down</p>`));
    expect(overlap.errors.join("\n")).toMatch(/“Every family has a story” and “nobody ever wrote down” sit on top of each other/);
    const off = await check(page(`<p class="wide">Keep every chart in your own key forever</p>`));
    expect(off.errors.join("\n")).toMatch(/“Keep every chart in your own key forever” runs off the frame/);
    const dead = await check(page("", `OE.onFrame((t) => { document.getElementById("h").style.opacity = String(OE.range(t, 0, 0.5)); });`));
    expect(dead.errors.join("\n")).toMatch(/nothing on screen changes from 0\.5 s to 11\.\d+ s/);
  }, 120_000);

  it("blends sub-frames for motion blur and leaves a contact sheet for the repair run", async () => {
    const sheet = path.join(videos, "review", "contact-sheet.png");
    const r = await renderVideo({
      files: tiny({ script: tiny()["f.js"]!.replace("OE.define({ duration: 12 });", "OE.define({ duration: 12, motionBlur: 2 });") }),
      fonts: ["Archivo"],
      landing,
      trademarks: [],
      durationSec: 12,
      name: "job-2",
      browser,
      frameStep: 10,
      contactSheet: sheet,
    });
    expect(r.errors).toEqual([]);
    expect(r.motionBlur).toBe(2);
    const probe = spawnSync(ffmpegPath().replace(/ffmpeg$/, "ffprobe"), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path.join(videos, "job-2.mp4")], { encoding: "utf8" }).stdout;
    expect(Number(probe)).toBeGreaterThan(11.5);
    expect(readFileSync(sheet).subarray(1, 4).toString()).toBe("PNG");
    const bad = await check(tiny({ script: tiny()["f.js"]!.replace("OE.define({ duration: 12 });", "OE.define({ duration: 12, motionBlur: 9 });") }));
    expect(bad.errors.join("\n")).toMatch(/motionBlur is true or 2–4 sub-frames/);
  }, 120_000);

  it("plays a generated track with no score of its own, and gives the picture its cues in OE.music", async () => {
    const brief = { styles: ["a", "b", "c"], avoid: [], sections: [{ name: "intro", duration_sec: 6, styles: ["soft"], avoid: [] }, { name: "drop", duration_sec: 6, styles: ["full band drop"], avoid: [] }] };
    const music = await fakeMusic(brief, 120, 12);
    const script = `OE.define({ duration: 12 });
const drop = OE.music.section("drop").start;
document.getElementById("h").dataset.drop = String(drop);
OE.onFrame((t) => { document.getElementById("h").style.transform = "scale(" + (1 + 0.05 * OE.music.pulse(t)) + ") translateY(" + (t >= drop ? -200 : -t * 4) + "px)"; });`;
    const r = await renderVideo({ files: tiny({ script }), fonts: ["Archivo"], landing, trademarks: [], durationSec: 12, browser, music });
    expect(r.errors).toEqual([]);
    expect(r.audio!.rms).toBeGreaterThan(0.01);
    expect(r.music).toMatchObject({ provider: "fake", bpm: expect.closeTo(120, 0), sections: [{ name: "intro", start: 0 }, { name: "drop", start: expect.closeTo(6, 1) }] });
    // Kit effects mix over it, and the mix moves shape the track: a fade-out from 3 s leaves the rest near silent.
    const faded = await renderVideo({ files: tiny({ script: `${script}\nOE.score(async (ctx, S) => { S.fadeOut(3, 0.2); S.pop(1); });` }), fonts: ["Archivo"], landing, trademarks: [], durationSec: 12, browser, music });
    expect(faded.errors).toEqual([]);
    expect(Math.max(...faded.audio!.perSec.slice(5))).toBeLessThan(Math.max(...r.audio!.perSec.slice(5)) - 30);
    // The kit's notes and chords never play over the track (an arp counts once, not for each of its notes).
    const synths = await renderVideo({ files: tiny({ script: `${script}\nOE.score(async (ctx, S) => { S.pad(6, 4, ["E3", "G#3", "B3"]); S.chime(9, "E6"); S.chime(10, "A5"); S.arp(2, 2, ["A3", "C4"]); });` }), fonts: ["Archivo"], landing, trademarks: [], durationSec: 12, browser, music });
    expect(synths.errors.join("\n")).toMatch(/kit's instruments over the music track \(S\.pad ×1, S\.chime ×2, S\.arp ×1\)/);
    // A section the brief doesn't have is a script error naming the ones it has.
    const wrong = await renderVideo({ files: tiny({ script: script.replace('section("drop")', 'section("chorus")') }), fonts: ["Archivo"], landing, trademarks: [], durationSec: 12, browser, music });
    expect(wrong.errors.join("\n")).toMatch(/OE\.music\.section\("chorus"\): the music brief has "intro", "drop"/);
    // Without a track OE.music is null, and a film still needs its own score.
    const none = await renderVideo({ files: tiny({ script: 'OE.define({ duration: 12 }); if (OE.music !== null) throw new Error("music"); ' + DRIFT }), fonts: ["Archivo"], landing, trademarks: [], durationSec: 12, browser });
    expect(none.errors).toContain("no soundtrack: call OE.score(async (ctx, S) => { … })");
  }, 120_000);

  it("renders a film on generated media: WebGL depth, particles and post, its images under assets/, its sounds in the score", async () => {
    const folder = path.join(repoRoot(), "fixtures", "video", "capo-sheet-depth");
    const out = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(folder, "output.json"), "utf8")));
    const page = PageLandingSchema.parse(JSON.parse(readFileSync(path.join(folder, "landing.json"), "utf8")));
    const { music, media } = await treatmentMedia(folder);
    const files = readSiteDir(path.join(folder, "video")).files;
    const base = { fonts: out.fonts, landing: page, trademarks: [], durationSec: out.duration_sec, browser, music, media };
    const r = await renderVideo({ ...base, files });
    expect(r.errors).toEqual([]);
    expect(r.visibleText).toContain("Capo Sheet");
    expect(r.audio!.rms).toBeGreaterThan(0.01);
    // The WebGL canvas really draws: the opening frame is not the flat background colour.
    const [still] = await videoStills(files, out.fonts, [6], { browser, music: music!.cues, media });
    const { PNG } = await import("pngjs");
    const png = PNG.sync.read(still!);
    const colours = new Set<number>();
    for (let y = 200; y < png.height; y += 97) for (let x = 0; x < png.width; x += 89) colours.add(png.data[(y * png.width + x) * 4]! >> 3);
    expect(colours.size).toBeGreaterThan(8);
    // A missing asset and an unknown sound are errors the repair run can fix, naming what exists.
    const missing = await renderVideo({ ...base, files: { ...files, "film.js": files["film.js"]!.replace("assets/stand.jpg", "assets/church.jpg") } });
    expect(missing.errors.join("\n")).toMatch(/video\/assets\/church\.jpg was requested but doesn't exist \(the film's assets are: stand\.jpg, stand\.depth\.png, capo\.jpg, capo\.cutout\.png\)/);
    const unknown = await renderVideo({ ...base, files: { ...files, "score.js": files["score.js"]!.replace('S.sample(T.clamp, "clamp"', 'S.sample(T.clamp, "door"') } });
    expect(unknown.errors.join("\n")).toMatch(/S\.sample: no sound "door" \(this film has "page-turn", "clamp", "boom"\)/);
  }, 180_000);

  it("gives the picture the track's spectrum, and bullet time on any list of moments", async () => {
    const brief = { styles: ["a", "b", "c"], avoid: [], sections: [{ name: "quiet", duration_sec: 6, styles: ["near silence"], avoid: [] }, { name: "drop", duration_sec: 6, styles: ["full band drop"], avoid: [] }] };
    const music = await fakeMusic(brief, 120, 12);
    const script = `OE.define({ duration: 12 });
const m = OE.music;
const q = m.band(3, "bass"), d = m.band(8, "bass");
if (!(d > q + 0.2)) throw new Error("bass " + q + " " + d);
if (m.spectrum(8).length !== 24 || m.spectrogram.bands !== 24) throw new Error("spectrum");
const f = OE.freeze(1.1, [1, 2], 0.3);
if (!(f.frozen && f.t === 1 && Math.abs(f.p - 1 / 3) < 1e-6)) throw new Error("freeze " + JSON.stringify(f));
const g = OE.freeze(2.5, [1, 2], 0.3);
if (!(g.frozen === false && Math.abs(g.t - 1.9) < 1e-9)) throw new Error("after " + JSON.stringify(g));
${DRIFT}`;
    const r = await renderVideo({ files: tiny({ script }), fonts: ["Archivo"], landing, trademarks: [], durationSec: 12, browser, music });
    expect(r.errors).toEqual([]);
  }, 120_000);

  it("serves three.js and the WebGL kit with every film, and keeps assets/ for the pipeline", () => {
    const site = videoSiteFiles(tiny(), ["Archivo"]);
    expect(Object.keys(site)).toEqual(expect.arrayContaining(["oe/fx.js", "oe/three.module.js", "oe/three.core.js"]));
    expect(String(site["oe/three.module.js"])).toContain('"./three.core.js"');
    expect(String(site["oe/three.module.js"])).not.toContain("three.core.min.js");
    expect(staticVideoErrors({ ...tiny(), "assets/x.svg": "<svg/>" }, ["Archivo"]).join()).toMatch(/oe\/, fonts\/ and assets\/ are added by the pipeline/);
  });

  it("encodes an H.264 + AAC vertical MP4 and a poster", async () => {
    const r = await renderVideo({ files: tiny(), fonts: ["Archivo"], landing, trademarks: [], durationSec: 12, name: "job-1", browser, frameStep: 6 });
    expect(r.errors).toEqual([]);
    expect(r.file).toBe("job-1.mp4");
    const mp4 = path.join(videos, "job-1.mp4");
    expect(statSync(mp4).size).toBeGreaterThan(10_000);
    expect(existsSync(path.join(videos, "job-1.jpg"))).toBe(true);
    const probe = spawnSync(ffmpegPath().replace(/ffmpeg$/, "ffprobe"), ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", mp4], { encoding: "utf8" }).stdout;
    expect(probe).toContain("h264,1080,1920");
    expect(probe).toContain("aac");
  }, 120_000);
});
