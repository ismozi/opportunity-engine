import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { DEFAULT_SETTINGS, FilmPlanSchema, type FilmPlan } from "@oe/core";
import {
  IMAGE_MODELS,
  MediaItemError,
  MediaServiceError,
  ensureMedia,
  estimateFilm,
  fakeMediaBackend,
  falBackend,
  falFiles,
  mediaBackendFor,
  mediaCatalogText,
  produceFilmMedia,
  soundPcm,
  spentForJob,
  spentToday,
  turboSize,
  type MediaBackend,
} from "../src";

/**
 * Generated media for pitch films: prices, the fal client (a stubbed fetch, no call), the cache and ledger, and the
 * per-film budget that a film never goes over.
 */

let videos: string;
beforeAll(() => {
  videos = mkdtempSync(path.join(os.tmpdir(), "oe-media-"));
  process.env.OE_VIDEOS_DIR = videos;
});
afterAll(() => {
  delete process.env.OE_VIDEOS_DIR;
  rmSync(videos, { recursive: true, force: true });
});

const plan = (over: Partial<FilmPlan> = {}): FilmPlan =>
  FilmPlanSchema.parse({
    ...JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "fixtures", "video", "capo-sheet-depth", "treatment.json"), "utf8")),
    ...over,
  });

/** The fake backend, but counted as paid (for budget tests): a spy on its calls. */
function paidFake(): MediaBackend & { calls: string[] } {
  const fake = fakeMediaBackend();
  const calls: string[] = [];
  return { id: "paid-fake", paid: true, calls, run: (endpoint, input) => (calls.push(endpoint), fake.run(endpoint, input)) };
}

describe("film media: prices and the budget", () => {
  it("prices a treatment line by line, music at the plan's rate per minute", () => {
    const est = estimateFilm(plan(), { music: true, musicUsdPerMinute: 0.17 });
    expect(est.lines.map((l) => l.item)).toEqual([
      "music (20 s)",
      "image stand (Krea 2 Medium)",
      "stand depth map",
      "image capo (Krea 2 Medium)",
      "capo cutout",
      "sound page-turn (1 s)",
      "sound clamp (1 s)",
      "sound boom (3 s)",
    ]);
    expect(est.lines[0]!.usd).toBeCloseTo(0.0567, 4);
    expect(est.lines.find((l) => l.item.startsWith("image capo"))!.usd).toBe(0.035); // style_of costs a little more
    expect(est.total).toBeCloseTo(0.1357, 4);
    expect(est.total).toBeLessThanOrEqual(DEFAULT_SETTINGS.videoMedia.budgetUsd);
  });

  it("sizes Krea 2 Turbo images at 1920 on the long side and prices them per megapixel", () => {
    expect(turboSize("9:16")).toEqual({ width: 1088, height: 1920 });
    expect(turboSize("16:9")).toEqual({ width: 1920, height: 1088 });
    expect(turboSize("1:1")).toEqual({ width: 1920, height: 1920 });
    expect(IMAGE_MODELS["krea-2-turbo"].usd({ aspect: "9:16" } as never)).toBe(0.017);
  });

  it("never lets the per-film budget above 20 cents", () => {
    expect(() => FilmPlanSchema.parse({})).toThrow();
    const settings = DEFAULT_SETTINGS;
    expect(settings.videoMedia.budgetUsd).toBe(0.2);
    expect(mediaCatalogText({ images: true, music: true, musicUsdPerMinute: 0.17, budgetUsd: 0.2, durationHint: 25 })).toMatch(/The film's budget for all of it: \$0\.20, a hard cap/);
  });

  it("uses fal only with a key, under the day's cap; fake and off need none", () => {
    const s = DEFAULT_SETTINGS;
    expect(mediaBackendFor(s, {}).why).toBe("no FAL_KEY in .env");
    expect(mediaBackendFor(s, { FAL_KEY: "k" }).backend?.id).toBe("fal");
    expect(mediaBackendFor({ ...s, videoMedia: { ...s.videoMedia, provider: "fake" } }, {}).backend?.id).toBe("fake");
    expect(mediaBackendFor({ ...s, videoMedia: { ...s.videoMedia, provider: "off" } }, { FAL_KEY: "k" }).backend).toBeNull();
    expect(mediaBackendFor({ ...s, videoMedia: { ...s.videoMedia, maxUsdPerDay: 0 } }, { FAL_KEY: "k" }).why).toMatch(/today's \$0\.000 for generated media is spent/);
  });
});

describe("the fal client", () => {
  /** A fetch that answers fal's run endpoint with the given statuses in turn, and serves the result files. */
  function stubFal(statuses: number[], json: unknown = { images: [{ url: "https://v3.fal.media/files/x/a.png", content_type: "image/png" }], seed: 1 }) {
    const calls: Array<{ url: string; headers?: Record<string, string>; body?: Record<string, unknown> }> = [];
    let runs = 0;
    const png = PNG.sync.write(new PNG({ width: 4, height: 4 }));
    const fn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.startsWith("https://v3.fal.media/")) return new Response(png, { status: 200 });
      const status = statuses[Math.min(runs++, statuses.length - 1)]!;
      return status === 200 ? Response.json(json) : new Response(JSON.stringify({ detail: "nope" }), { status });
    }) as unknown as typeof fetch;
    return { fn, calls };
  }

  it("posts the input with the key, downloads every file of the response", async () => {
    const { fn, calls } = stubFal([200]);
    const files = await falBackend({ apiKey: "secret", fetch: fn }).run("krea/v2/medium/text-to-image", { prompt: "a capo" });
    expect(calls[0]).toMatchObject({ url: "https://fal.run/krea/v2/medium/text-to-image", headers: { authorization: "Key secret" }, body: { prompt: "a capo" } });
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ ext: "png", url: "https://v3.fal.media/files/x/a.png" });
  });

  it("finds files under images, image and audio", () => {
    expect(falFiles({ images: [{ url: "https://a/1.png" }, { url: "https://a/2.png" }] }).map((f) => f.url)).toEqual(["https://a/1.png", "https://a/2.png"]);
    expect(falFiles({ image: { url: "https://a/x.png" }, mask_image: { url: "https://a/m.png" } }).map((f) => f.url)).toEqual(["https://a/x.png"]);
    expect(falFiles({ audio: { url: "https://a/s.mp3", content_type: "audio/mpeg" } })[0]).toEqual({ url: "https://a/s.mp3", contentType: "audio/mpeg" });
  });

  it("retries a busy service, stops at once on a key or balance problem, skips a refused item", async () => {
    const busy = stubFal([503, 429, 200]);
    await falBackend({ apiKey: "k", fetch: busy.fn, retryDelayMs: 1 }).run("e", {});
    expect(busy.calls.filter((c) => c.url.startsWith("https://fal.run/"))).toHaveLength(3);
    await expect(falBackend({ apiKey: "k", fetch: stubFal([401]).fn, retryDelayMs: 1 }).run("e", {})).rejects.toThrow(MediaServiceError);
    await expect(falBackend({ apiKey: "k", fetch: stubFal([402]).fn, retryDelayMs: 1 }).run("e", {})).rejects.toThrow(/out of balance/);
    await expect(falBackend({ apiKey: "k", fetch: stubFal([422]).fn, retryDelayMs: 1 }).run("e", {})).rejects.toThrow(MediaItemError);
    await expect(falBackend({ apiKey: "k", fetch: stubFal([500]).fn, retryDelayMs: 1 }).run("e", {})).rejects.toThrow(MediaServiceError);
    const blanked = stubFal([200], { images: [{ url: "https://v3.fal.media/files/x/a.png" }], has_nsfw_concepts: [true] });
    await expect(falBackend({ apiKey: "k", fetch: blanked.fn }).run("e", {})).rejects.toThrow(/safety checker/);
  });
});

describe("the cache and the film's media", () => {
  it("generates once per request and records what it cost, for the film and for the day", async () => {
    const backend = paidFake();
    const input = { prompt: "a capo on velvet", aspect_ratio: "1:1" };
    const first = await ensureMedia(backend, "krea/v2/medium/text-to-image", input, () => input, { usd: 0.03, jobId: 41 });
    const again = await ensureMedia(backend, "krea/v2/medium/text-to-image", input, () => input, { usd: 0.03, jobId: 41 });
    expect(backend.calls).toHaveLength(1);
    expect(first).toMatchObject({ generated: true, usd: 0.03 });
    expect(again).toMatchObject({ generated: false, usd: 0, hash: first.hash });
    expect(spentForJob(41)).toBe(0.03);
    expect(spentToday()).toBeGreaterThanOrEqual(0.03);
  });

  it("makes a treatment's images, cutouts, depth maps and sounds, measured for the production run", async () => {
    const made = await produceFilmMedia(fakeMediaBackend(), plan(), { jobId: 42, budgetUsd: 0.2 });
    expect(made.skipped).toEqual([]);
    expect(made.images.map((i) => i.name)).toEqual(["stand", "capo"]);
    const [stand, capo] = made.images;
    expect(stand!.file).toMatch(/\.jpg$/);
    expect(stand!.width / stand!.height).toBeCloseTo(9 / 16, 1);
    expect(stand!.palette.length).toBeGreaterThan(1);
    expect(stand!.palette.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
    expect(stand!.depth).toMatch(/\.png$/);
    expect(stand!.cutout).toBeUndefined();
    const cut = PNG.sync.read(readFileSync(capo!.cutout!));
    const alphas = new Set<number>();
    for (let i = 3; i < cut.data.length; i += 4) alphas.add(cut.data[i]!);
    expect(alphas.has(0) && alphas.has(255)).toBe(true); // a subject on transparency
    expect(made.sounds.map((s) => [s.name, s.durationSec])).toEqual([["page-turn", 1], ["clamp", 1], ["boom", 3]]);
    const pcm = soundPcm(made.sounds);
    expect(Buffer.from(pcm.boom!.base64, "base64").length).toBe(3 * 48000 * 4);
    expect(statSync(stand!.file).size).toBeGreaterThan(1000);
    expect(made.spentUsd).toBe(0); // the fake backend costs nothing
  });

  it("skips what would take the film over its budget, and charges a repair nothing", async () => {
    const backend = paidFake();
    // $0.04: the first image and its depth map fit, the styled capo ($0.035) doesn't.
    const made = await produceFilmMedia(backend, plan({ sounds: [] }), { jobId: 43, budgetUsd: 0.04 });
    expect(made.images.map((i) => i.name)).toEqual(["stand"]);
    expect(made.skipped.join("\n")).toMatch(/image capo: over the film's budget \(\$0\.032 spent of \$0\.040, it costs \$0\.035\)/);
    expect(made.jobSpentUsd).toBeCloseTo(0.032, 4);
    const calls = backend.calls.length;
    const again = await produceFilmMedia(backend, plan({ sounds: [], images: plan().images.slice(0, 1) }), { jobId: 43, budgetUsd: 0.04 });
    expect(backend.calls.length).toBe(calls);
    expect(again.spentUsd).toBe(0);
    expect(spentForJob(43)).toBeCloseTo(0.032, 4);
  });

  it("goes on without an item the service refuses", async () => {
    const fake = fakeMediaBackend();
    const picky: MediaBackend = {
      id: "picky",
      paid: false,
      run: (endpoint, input) => (endpoint.includes("sound-effects") && String(input.text).includes("boom") ? Promise.reject(new MediaItemError("refused")) : fake.run(endpoint, input)),
    };
    const made = await produceFilmMedia(picky, plan(), { jobId: 44, budgetUsd: 0.2 });
    expect(made.sounds.map((s) => s.name)).toEqual(["page-turn", "clamp"]);
    expect(made.skipped).toEqual(["sound boom: refused"]);
  });
});
