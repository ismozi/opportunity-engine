import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, MusicBriefSchema, type MusicBrief } from "@oe/core";
import {
  MusicServiceError,
  analyzeMusic,
  elevenLabsProvider,
  ensureMusic,
  falMusicProvider,
  musicTrackUsd,
  fakeMusicProvider,
  fileMusicProvider,
  musicBriefErrors,
  musicDir,
  musicProviderFor,
  paidTracksToday,
  sectionMs,
  type MusicProvider,
  type MusicRequest,
} from "../src";

/**
 * Music for pitch films: the brief → a provider request, the cache and the daily cap, and the analysis the picture
 * syncs to (checked on a synthetic track whose beats, bars, drop and silence are known). No API call: ElevenLabs is
 * a stubbed fetch.
 */

const brief: MusicBrief = MusicBriefSchema.parse({
  styles: ["worship-pop band", "felt piano", "wordless choir"],
  avoid: ["EDM drop"],
  sections: [
    { name: "hook", duration_sec: 4.8, styles: ["muffled piano chords"] },
    { name: "hush", duration_sec: 4.8, styles: ["near silence, one held note"] },
    { name: "drop", duration_sec: 9.6, styles: ["the full band enters, a whole step up"] },
    { name: "end", duration_sec: 4.8, styles: ["a big final chord, no fade-out"] },
  ],
});
const req: MusicRequest = { brief, bpm: 100, durationSec: 24 };
const sections = (r: MusicRequest) => r.brief.sections.map((s, i) => ({ name: s.name, ms: sectionMs(r)[i]! }));

let videos: string;
beforeAll(() => {
  videos = mkdtempSync(path.join(os.tmpdir(), "oe-music-"));
  process.env.OE_VIDEOS_DIR = videos;
});
afterAll(() => {
  delete process.env.OE_VIDEOS_DIR;
  rmSync(videos, { recursive: true, force: true });
});

/** A fetch that answers with the given statuses in turn (200 = a fake MP3), recording what was sent. */
function stubFetch(statuses: number[]) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const status = statuses[Math.min(calls.length - 1, statuses.length - 1)]!;
    return status === 200 ? new Response(Buffer.alloc(4000, 1), { status, headers: { "content-type": "audio/mpeg" } }) : new Response(JSON.stringify({ detail: { message: "nope" } }), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe("music brief", () => {
  it("must add up to the film and name its sections once", () => {
    expect(musicBriefErrors(brief, 24)).toEqual([]);
    expect(musicBriefErrors(brief, 30)[0]).toMatch(/add up to 24 s but duration_sec is 30/);
    const dup = { ...brief, sections: brief.sections.map((s) => ({ ...s, name: "Verse" })) };
    expect(musicBriefErrors(dup, 24).join()).toMatch(/unique \(verse repeats\)/);
  });

  it("splits the film into whole milliseconds that add up exactly", () => {
    const odd = { ...req, durationSec: 13.333, brief: { ...brief, sections: [brief.sections[0]!, { ...brief.sections[1]!, duration_sec: 8.533 }] } };
    expect(sectionMs(odd).reduce((a, b) => a + b, 0)).toBe(13333);
  });
});

describe("ElevenLabs provider", () => {
  it("sends a composition plan: one chunk per section, the tempo and 'instrumental' up front, no lyrics", () => {
    const p = elevenLabsProvider({ apiKey: "sk-test", model: "music_v2_5" });
    const body = p.request(req) as { model_id: string; seed: number; composition_plan: { chunks: Array<{ text: string; duration_ms: number; positive_styles: string[]; negative_styles: string[] }> } };
    expect(body.model_id).toBe("music_v2_5");
    expect(Number.isInteger(body.seed)).toBe(true);
    expect(body.composition_plan.chunks.map((c) => [c.text, c.duration_ms])).toEqual([["[hook]", 4800], ["[hush]", 4800], ["[drop]", 9600], ["[end]", 4800]]);
    expect(body.composition_plan.chunks[0]!.positive_styles).toEqual(expect.arrayContaining(["worship-pop band", "100 BPM", "instrumental", "muffled piano chords"]));
    expect(body.composition_plan.chunks[0]!.negative_styles).toEqual(expect.arrayContaining(["EDM drop", "lyrics"]));
    expect(body.composition_plan.chunks[2]!.positive_styles).toContain("the full band enters, a whole step up");
    // music_v1 takes the older plan format.
    const v1 = elevenLabsProvider({ apiKey: "k", model: "music_v1" }).request(req) as { composition_plan: { sections: Array<{ section_name: string; duration_ms: number }> }; respect_sections_durations: boolean };
    expect(v1.composition_plan.sections.map((s) => s.duration_ms)).toEqual([4800, 4800, 9600, 4800]);
    expect(v1.respect_sections_durations).toBe(true);
  });

  it("posts with the key in its header, retries an outage and stops at once on a refused key", async () => {
    const ok = stubFetch([503, 200]);
    const p = elevenLabsProvider({ apiKey: "sk-secret-123", model: "music_v2_5", fetch: ok.fn, retryDelayMs: 1 });
    const out = await p.generate(p.request(req), req);
    expect(out.ext).toBe("mp3");
    expect(ok.calls).toHaveLength(2);
    expect(ok.calls[0]!.url).toBe("https://api.elevenlabs.io/v1/music?output_format=mp3_48000_192");
    expect(ok.calls[0]!.headers["xi-api-key"]).toBe("sk-secret-123");

    const refused = stubFetch([401]);
    const q = elevenLabsProvider({ apiKey: "sk-secret-123", model: "music_v2_5", fetch: refused.fn, retryDelayMs: 1 });
    const err = await q.generate(q.request(req), req).catch((e: Error) => e);
    expect(err).toBeInstanceOf(MusicServiceError);
    expect((err as Error).message).toMatch(/refused the key in ELEVENLABS_API_KEY/);
    expect((err as Error).message).not.toContain("sk-secret-123");
    expect(refused.calls).toHaveLength(1);

    const down = stubFetch([500]);
    const r = elevenLabsProvider({ apiKey: "k", model: "music_v2_5", fetch: down.fn, retryDelayMs: 1 });
    await expect(r.generate(r.request(req), req)).rejects.toThrow(/HTTP 500/);
    expect(down.calls).toHaveLength(3);
  });
});

describe("Lyria 3 Pro on fal", () => {
  it("asks for an instrumental of the film's length, the arrangement as timestamped sections in one prompt", () => {
    const body = falMusicProvider({ apiKey: "k" }).request(req) as Record<string, string>;
    expect(Object.keys(body)).toEqual(["prompt"]);
    expect(body.prompt).toMatch(/exactly 24 seconds/);
    expect(body.prompt).toMatch(/100 BPM/);
    expect(body.prompt).toMatch(/Instrumental only, no vocals/);
    expect(body.prompt).toContain("[0:05 - 0:10] hush: near silence, one held note.");
    expect(body.prompt).toContain("Avoid: EDM drop.");
    expect(body.prompt).toMatch(/End cleanly at 0:24/);
    expect(body.prompt.length).toBeLessThanOrEqual(5000);
  });

  it("posts with the key, downloads the track and fits it to the film's length; a refused key stops at once", async () => {
    // The model stopped early: a 10 s track for a 24 s film comes back padded to 24 s.
    const fake = fakeMusicProvider();
    const short = await fake.generate(fake.request({ ...req, durationSec: 10, brief: { ...brief, sections: [{ ...brief.sections[0]!, duration_sec: 10 }] } }), { ...req, durationSec: 10 });
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      if (url.startsWith("https://files.example/")) return new Response(short.data);
      return new Response(JSON.stringify({ audio: { url: "https://files.example/a.mp3" }, lyrics: "Caption: …" }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const p = falMusicProvider({ apiKey: "fal-secret", fetch: fn, retryDelayMs: 1 });
    const out = await p.generate(p.request(req), req);
    expect(out.ext).toBe("wav");
    expect(calls[0]!.url).toBe("https://fal.run/fal-ai/lyria3/pro");
    expect(calls[0]!.headers.authorization).toBe("Key fal-secret");
    // 48 kHz, stereo, 16 bit: 24 s of samples after the 44-byte header (give or take ffmpeg's header size).
    expect(Math.abs(out.data.length - 24 * 48000 * 4)).toBeLessThan(200);

    const refused = stubFetch([401]);
    const q = falMusicProvider({ apiKey: "fal-secret", fetch: refused.fn, retryDelayMs: 1 });
    const err = await q.generate(q.request(req), req).catch((e: Error) => e);
    expect(err).toBeInstanceOf(MusicServiceError);
    expect((err as Error).message).toMatch(/refused the key in FAL_KEY/);
    expect((err as Error).message).not.toContain("fal-secret");
    expect(refused.calls).toHaveLength(1);
  }, 30_000);

  it("places loose sections where the music changes, not where the plan said", async () => {
    const fake = fakeMusicProvider();
    const { data } = await fake.generate(fake.request(req), req);
    const file = path.join(videos, "loose.wav");
    writeFileSync(file, data);
    // The track's hush really starts at 4.8 s and its drop at 9.6 s; the plan said 6.0 and 11.0.
    const plan = [{ name: "hook", ms: 6000 }, { name: "hush", ms: 5000 }, { name: "drop", ms: 8000 }, { name: "end", ms: 5000 }];
    const loose = analyzeMusic(file, { durationSec: 24, bpm: 100, sections: plan, looseSections: true });
    expect(loose.sections.map((s) => Math.round(s.start * 10) / 10)).toEqual([0, 4.8, 9.6, 19.2]);
    const strict = analyzeMusic(file, { durationSec: 24, bpm: 100, sections: plan });
    expect(strict.sections.map((s) => Math.round(s.start * 10) / 10)).toEqual([0, 6, 11, 19]);
  }, 30_000);
});

describe("which provider", () => {
  it("fal uses FAL_KEY and its price per track; ElevenLabs keeps the plan's rate per minute", () => {
    const s = { ...DEFAULT_SETTINGS, videoMusic: { ...DEFAULT_SETTINGS.videoMusic, provider: "fal" as const } };
    expect(musicProviderFor(s, {}).why).toMatch(/no FAL_KEY/);
    expect(musicProviderFor(s, { FAL_KEY: "k" }).provider?.id).toBe("fal-lyria-3-pro");
    expect(musicTrackUsd(s, 20)).toBe(0.08);
    expect(musicTrackUsd(s, 45)).toBe(0.08);
    expect(musicTrackUsd({ ...s, videoMusic: { ...s.videoMusic, provider: "elevenlabs", usdPerMinute: 0.15 } }, 30)).toBe(0.075);
  });

  it("hands over to the other paid service when the chosen one failed for the film, priced at its own rate", () => {
    const s = { ...DEFAULT_SETTINGS, videoMusic: { ...DEFAULT_SETTINGS.videoMusic, provider: "elevenlabs" as const, usdPerMinute: 0.15 } };
    const both = { ELEVENLABS_API_KEY: "k", FAL_KEY: "k" };
    expect(musicProviderFor(s, both)).toMatchObject({ service: "elevenlabs" });
    expect(musicProviderFor(s, both, { failed: ["elevenlabs"] })).toMatchObject({ service: "fal", provider: { id: "fal-lyria-3-pro" } });
    expect(musicProviderFor(s, { ELEVENLABS_API_KEY: "k" }, { failed: ["elevenlabs"] }).provider).toBeNull();
    expect(musicProviderFor(s, both, { failed: ["elevenlabs", "fal"] }).why).toMatch(/elevenlabs failed for this film/);
    expect(musicTrackUsd(s, 20, "fal")).toBe(0.08);
    expect(musicTrackUsd(s, 20)).toBe(0.05);
  });

  it("is off without a key, when switched off or over today's cap, and the fake one needs nothing", async () => {
    const s = { ...DEFAULT_SETTINGS, videoMusic: { ...DEFAULT_SETTINGS.videoMusic, provider: "elevenlabs" as const } };
    expect(musicProviderFor(s, {}).why).toMatch(/no ELEVENLABS_API_KEY/);
    expect(musicProviderFor({ ...s, videoMusic: { ...s.videoMusic, provider: "off" } }, { ELEVENLABS_API_KEY: "k" }).provider).toBeNull();
    expect(musicProviderFor({ ...s, videoMusic: { ...s.videoMusic, provider: "fake" } }, {}).provider?.id).toBe("fake");
    expect(musicProviderFor(s, { ELEVENLABS_API_KEY: "k" }).provider?.id).toBe("elevenlabs");
    // Two paid tracks today: a cap of 2 is reached, the fake ones don't count.
    const paid: MusicProvider = { ...fakeMusicProvider(), id: "paid-stub", paid: true };
    await ensureMusic(paid, req);
    await ensureMusic(paid, { ...req, bpm: 90 });
    await ensureMusic(fakeMusicProvider(), { ...req, bpm: 80 });
    expect(paidTracksToday()).toBe(2);
    expect(musicProviderFor({ ...s, videoMusic: { ...s.videoMusic, maxPerDay: 2 } }, { ELEVENLABS_API_KEY: "k" }).why).toMatch(/today's 2 music tracks are used/);
  });
});

describe("track cache", () => {
  it("generates a brief's track once: the same request comes from the cache with the same cues", async () => {
    let calls = 0;
    const base = fakeMusicProvider();
    const counting: MusicProvider = { ...base, generate: (b, r) => (calls++, base.generate(b, r)) };
    const r2 = { ...req, bpm: 120 };
    const first = await ensureMusic(counting, r2, { jobId: 7 });
    const again = await ensureMusic(counting, r2);
    expect(calls).toBe(1);
    expect([first.generated, again.generated]).toEqual([true, false]);
    expect(again.cues).toEqual(first.cues);
    expect(readdirSync(musicDir()).filter((f) => f.startsWith(first.hash)).sort()).toEqual([`${first.hash}.json`, `${first.hash}.wav`]);
    // Another brief is another track.
    await ensureMusic(counting, { ...r2, brief: { ...brief, styles: ["string quartet", "pizzicato", "warm"] } });
    expect(calls).toBe(2);
  });

  it("takes a file you already have, keyed by its content and the brief", async () => {
    const fake = fakeMusicProvider();
    const { data } = await fake.generate(fake.request(req), req);
    const file = path.join(videos, "mine.wav");
    writeFileSync(file, data);
    const t = await ensureMusic(fileMusicProvider(file), req);
    expect(t.provider).toBe("file");
    expect(existsSync(t.file)).toBe(true);
    expect(t.cues.sections.map((s) => s.name)).toEqual(["hook", "hush", "drop", "end"]);
  });
});

describe("analysis", () => {
  it("finds the tempo, every beat, the bars, the sections, the drop and the silence of a known track", async () => {
    const fake = fakeMusicProvider();
    const { data } = await fake.generate(fake.request(req), req);
    const file = path.join(videos, "known.wav");
    writeFileSync(file, data);
    const c = analyzeMusic(file, { durationSec: 24, bpm: 100, sections: sections(req) });
    expect(Math.abs(c.bpm - 100)).toBeLessThan(1);
    // The kicks are on every 0.6 s, except in the hush (4.8–9.6 s).
    const truth = Array.from({ length: 40 }, (_, i) => i * 0.6).filter((t) => t < 4.8 - 1e-6 || t >= 9.6 - 1e-6);
    for (const t of truth) expect(Math.min(...c.beats.map((b) => Math.abs(b - t))), `beat at ${t}`).toBeLessThan(0.03);
    expect(c.beats.every((b) => b < 4.85 || b > 9.55)).toBe(true);
    // Bars: the accented kick every 2.4 s.
    for (const t of [0, 2.4, 9.6, 12, 19.2]) expect(Math.min(...c.downbeats.map((b) => Math.abs(b - t))), `bar at ${t}`).toBeLessThan(0.03);
    expect(c.downbeats.some((b) => Math.abs(b - 3) < 0.1)).toBe(false);
    expect(c.sections.map((s) => [s.name, Math.round(s.start * 10) / 10])).toEqual([["hook", 0], ["hush", 4.8], ["drop", 9.6], ["end", 19.2]]);
    expect(c.sections.at(-1)!.end).toBe(24);
    // The drop is the strongest hit; the hush is quiet.
    const top = [...c.hits].sort((a, b) => b.strength - a.strength)[0]!;
    expect(Math.abs(top.t - 9.6)).toBeLessThan(0.05);
    expect(c.quiet.some((q) => q.start <= 5 && q.end >= 9.4)).toBe(true);
    expect(c.level.values).toHaveLength(240);
    expect(Math.max(...c.level.values.slice(100, 190))).toBe(1);
    expect(Math.max(...c.level.values.slice(52, 92))).toBeLessThan(0.05);
  }, 30_000);
});
