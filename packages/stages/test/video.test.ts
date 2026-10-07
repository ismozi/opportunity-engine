import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageLandingSchema, VideoOutputSchema, repoRoot } from "@oe/core";
import { ffmpegPath, launchBrowser, readSiteDir, renderVideo, staticVideoErrors, videoSiteFiles } from "../src";

/**
 * The video renderer on real compositions: the Told sample passes every check; broken films fail on what is wrong
 * with them; a short film encodes to an H.264 + AAC MP4 with a poster. Needs the headless Chromium and ffmpeg.
 */

const dir = path.join(repoRoot(), "fixtures", "video", "told");
const told = readSiteDir(path.join(dir, "video")).files;
const toldOut = VideoOutputSchema.parse(JSON.parse(readFileSync(path.join(dir, "output.json"), "utf8")));
const landing = PageLandingSchema.parse(JSON.parse(readFileSync(path.join(dir, "landing.json"), "utf8")));

/** A minimal 12-second film: one line of type, the notice, a two-chord score. */
function tiny(over: { script?: string; html?: string } = {}): Record<string, string> {
  return {
    "index.html": over.html ?? `<!doctype html><html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="oe/video.css"><link rel="stylesheet" href="s.css"><script src="oe/video.js"></script><script src="f.js" defer></script></head><body><h1 id="h">Never lose a recipe again</h1><p class="n">In development. Coming soon.</p></body></html>`,
    "s.css": "body{background:#123;color:#fff;font-family:Archivo,sans-serif} h1{font-size:120px;margin:300px 80px 0} .n{font-size:40px;margin:900px 80px 0}",
    "f.js":
      over.script ??
      `OE.define({ duration: 12 });
OE.onFrame((t) => { document.getElementById("h").style.transform = "translateY(" + (1 - OE.range(t, 0, 1, OE.ease.outCubic)) * 200 + "px)"; });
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
    expect(all).toMatch(/oe\/ and fonts\/ are added by the pipeline/);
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
    const swapped = await check(tiny({ script: `OE.define({ duration: 12 }); OE.score(async (ctx, S) => { S.pad(["C3","E3","G3"], 0, 6); S.keys("C4", 1); S.kick(0); });` }));
    expect(swapped.errors).toEqual([]);
    const nan = await check(tiny({ script: `OE.define({ duration: 12 }); OE.score(async (ctx, S) => { S.kick(0); S.pad(undefined * 2, 6, ["C3"]); });` }));
    expect(nan.errors.join("\n")).toMatch(/the soundtrack failed: .*S\.pad: t must be a finite number of seconds, got null\. Use S\.pad\(t, dur, notes, opts\) \(at f\.js:1:\d+\)/);
    const frame = await check(tiny({ script: `${tiny()["f.js"]}\nOE.onFrame((t) => { if (t > 3) null.x; });` }));
    expect(frame.errors.join("\n")).toMatch(/OE\.onFrame failed at 3\.5 s/);
  }, 60_000);

  it("blocks requests to other sites and reports script errors", async () => {
    const r = await check(tiny({ script: `${tiny()["f.js"]}\nthrow new Error("boom");` }));
    expect(r.errors.join("\n")).toMatch(/script error: .*boom/);
    const site = videoSiteFiles(tiny(), ["Archivo"]);
    expect(String(site._headers)).toMatch(/connect-src 'none'/);
    expect(Object.keys(site).some((k) => k.startsWith("fonts/"))).toBe(true);
  }, 60_000);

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
