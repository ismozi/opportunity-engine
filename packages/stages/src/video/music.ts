import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { localYmd, redact, type MusicBrief, type Settings } from "@oe/core";
import { z } from "zod";
import { ffmpegPath, videosDir } from "./render";

/**
 * Music for pitch films: the agent writes a brief (sections with lengths that add up to the film's), a music model
 * generates the track, and this analyses it (tempo, beats, bars, hits, quiet spans, loudness) into cues the
 * composition reads as `OE.music`, so the picture lands on the music it actually got. Generation is a paid service
 * call, never an agent action: tracks are cached by the hash of their request (a repair run that keeps the brief
 * pays nothing), counted against `settings.videoMusic.maxPerDay`, and analysed locally with ffmpeg and plain math.
 */

export const MUSIC_KEY_ENV = "ELEVENLABS_API_KEY";
/** Google's Lyria 3 Pro on fal.ai: the same key as the films' images and sounds; priced per track, whatever its length. */
export const FAL_MUSIC = { endpoint: "fal-ai/lyria3/pro", keyEnv: "FAL_KEY", usdPerTrack: 0.08 } as const;
const FAL_RUN = "https://fal.run";
const ELEVENLABS_URL = "https://api.elevenlabs.io";
/** Music generations sent per request attempt; a generation is about as long as the film. */
const REQUEST_TIMEOUT_MS = 240_000;
const RETRIES = 2;

/** The music model failed or refused (key, credits, outage): the machine's problem, not the agent's (no repair run). */
export class MusicServiceError extends Error {}
/** The service refused this brief (HTTP 400/422: its content or shape), not the key or the plan: another brief may work. */
export class MusicBriefRefusedError extends MusicServiceError {}

export interface MusicRequest {
  brief: MusicBrief;
  bpm: number;
  durationSec: number;
}

export interface MusicProvider {
  id: string;
  /** Counted against the daily cap (real money). */
  paid: boolean;
  /** False when the model takes only a total length: the sections are then placed where the music changes. */
  holdsSections?: boolean;
  /** Everything that decides the output (the cache key is its hash). */
  request(req: MusicRequest): Record<string, unknown>;
  generate(body: Record<string, unknown>, req: MusicRequest): Promise<{ data: Buffer; ext: "mp3" | "wav" }>;
}

/** The styles of one section, with the whole track's in front (the model weighs the first chunk's most). */
function chunkStyles(req: MusicRequest, i: number): string[] {
  const s = req.brief.sections[i]!;
  const global = i === 0 ? [...req.brief.styles, `${Math.round(req.bpm)} BPM`, "instrumental"] : [...req.brief.styles.slice(0, 3), `${Math.round(req.bpm)} BPM`];
  return [...new Set([...global, ...s.styles])];
}

/** Section lengths in whole milliseconds that add up exactly to the film's length. */
export function sectionMs(req: MusicRequest): number[] {
  const total = Math.round(req.durationSec * 1000);
  const ms = req.brief.sections.map((s) => Math.round(s.duration_sec * 1000));
  ms[ms.length - 1]! += total - ms.reduce((a, b) => a + b, 0);
  return ms;
}

const NO_WORDS = ["lyrics", "spoken word"];

export function elevenLabsProvider(opts: { apiKey: string; model: string; fetch?: typeof fetch; baseUrl?: string; retryDelayMs?: number }): MusicProvider {
  const doFetch = opts.fetch ?? fetch;
  return {
    id: "elevenlabs",
    paid: true,
    request(req) {
      const ms = sectionMs(req);
      const seed = Number.parseInt(createHash("sha256").update(JSON.stringify(req.brief)).digest("hex").slice(0, 7), 16);
      if (opts.model === "music_v1") {
        return {
          model_id: opts.model,
          composition_plan: {
            positive_global_styles: [...req.brief.styles, `${Math.round(req.bpm)} BPM`, "instrumental"],
            negative_global_styles: [...new Set([...req.brief.avoid, ...NO_WORDS])],
            sections: req.brief.sections.map((s, i) => ({ section_name: s.name, positive_local_styles: s.styles, negative_local_styles: s.avoid, duration_ms: ms[i], lines: [] })),
          },
          respect_sections_durations: true,
          seed,
        };
      }
      return {
        model_id: opts.model,
        composition_plan: {
          chunks: req.brief.sections.map((s, i) => ({
            text: `[${s.name}]`,
            duration_ms: ms[i],
            positive_styles: chunkStyles(req, i),
            negative_styles: [...new Set([...(i === 0 ? req.brief.avoid : []), ...s.avoid, ...NO_WORDS])],
          })),
        },
        seed,
      };
    },
    async generate(body) {
      const url = `${opts.baseUrl ?? ELEVENLABS_URL}/v1/music?output_format=mp3_48000_192`;
      let last = "";
      for (let attempt = 0; attempt <= RETRIES; attempt++) {
        if (attempt) await new Promise((ok) => setTimeout(ok, (opts.retryDelayMs ?? 3000) * 2 ** (attempt - 1)));
        let res: Response;
        try {
          res = await doFetch(url, {
            method: "POST",
            headers: { "xi-api-key": opts.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
        } catch (err) {
          last = `ElevenLabs music: ${(err as Error).message}`;
          continue;
        }
        if (res.ok) {
          const data = Buffer.from(await res.arrayBuffer());
          if (data.length < 1000) throw new MusicServiceError(`ElevenLabs music returned ${data.length} bytes, not a track`);
          return { data, ext: "mp3" };
        }
        const detail = redact((await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300));
        last = `ElevenLabs music: HTTP ${res.status} ${detail}`.trim();
        if (res.status === 401 || res.status === 403) throw new MusicServiceError(`ElevenLabs refused the key in ${MUSIC_KEY_ENV} (HTTP ${res.status}): ${detail}`);
        if (res.status === 402) throw new MusicServiceError(`ElevenLabs: out of credits or the plan has no music (HTTP 402): ${detail}`);
        if (res.status === 400 || res.status === 422) throw new MusicBriefRefusedError(`ElevenLabs refused the request (HTTP ${res.status}): ${detail}`);
        // 429 and 5xx: wait and try again.
      }
      throw new MusicServiceError(last || "ElevenLabs music failed");
    },
  };
}

/** `m:ss` for Lyria's timestamps, to the nearest second. */
const clock = (sec: number) => {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Lyria 3 Pro on fal.ai (`fal-ai/lyria3/pro`, $0.08 a track up to 3 minutes): one text prompt. Its documented way to
 * hold a structure is a timestamped arrangement (`[0:00 - 0:08] Intro: …`), so each section of the brief becomes one
 * timestamped line, with the length and "instrumental only, no vocals" stated. It takes no negative prompt, so the
 * brief's avoid lists are written as plain sentences. Timing is followed closely but not to the millisecond: the
 * sections are then placed where the loudness changes near the plan (`holdsSections: false`), and the MP3 it returns
 * is fitted to the film's length (padded with silence when it stopped early, faded out when it ran long).
 */
export function falMusicProvider(opts: { apiKey: string; fetch?: typeof fetch; baseUrl?: string; retryDelayMs?: number }): MusicProvider {
  const doFetch = opts.fetch ?? fetch;
  return {
    id: "fal-lyria-3-pro",
    paid: true,
    holdsSections: false,
    request(req) {
      const ms = sectionMs(req);
      let at = 0;
      const arrangement = req.brief.sections.map((s, i) => {
        const a = at / 1000;
        at += ms[i]!;
        return `[${clock(a)} - ${clock(at / 1000)}] ${s.name}: ${s.styles.join(", ")}.${s.avoid.length ? ` No ${s.avoid.join(", no ")}.` : ""}`;
      });
      const prompt = [
        `An instrumental track of exactly ${Math.round(req.durationSec)} seconds for a short film: ${req.brief.styles.join(", ")}. ${Math.round(req.bpm)} BPM, steady tempo throughout.`,
        `Instrumental only, no vocals: no singing, no humming, no spoken words, no vocal chops.`,
        req.brief.avoid.length ? `Avoid: ${req.brief.avoid.join(", ")}.` : "",
        `Structure, with each change landing exactly on its timestamp:`,
        ...arrangement,
        `End cleanly at ${clock(req.durationSec)}: no fade-out tail.`,
      ]
        .filter(Boolean)
        .join("\n");
      return { prompt };
    },
    async generate(body, req) {
      const url = `${opts.baseUrl ?? FAL_RUN}/${FAL_MUSIC.endpoint}`;
      let last = "";
      for (let attempt = 0; attempt <= RETRIES; attempt++) {
        if (attempt) await new Promise((ok) => setTimeout(ok, (opts.retryDelayMs ?? 3000) * 2 ** (attempt - 1)));
        let res: Response;
        try {
          res = await doFetch(url, {
            method: "POST",
            headers: { authorization: `Key ${opts.apiKey}`, "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
        } catch (err) {
          last = `fal music: ${(err as Error).message}`;
          continue;
        }
        if (res.ok) {
          const out = (await res.json().catch(() => null)) as { audio?: { url?: unknown } } | null;
          const audioUrl = typeof out?.audio?.url === "string" ? out.audio.url : "";
          if (!audioUrl) throw new MusicServiceError("fal music returned no audio file");
          const data = audioUrl.startsWith("data:") ? Buffer.from(audioUrl.slice(audioUrl.indexOf(",") + 1), "base64") : await download(doFetch, audioUrl);
          if (data.length < 1000) throw new MusicServiceError(`fal music returned ${data.length} bytes, not a track`);
          return { data: fitToLength(data, req.durationSec), ext: "wav" };
        }
        const detail = redact((await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300));
        last = `fal music: HTTP ${res.status} ${detail}`.trim();
        if (res.status === 401 || res.status === 403) throw new MusicServiceError(`fal refused the key in ${FAL_MUSIC.keyEnv} (HTTP ${res.status}): ${detail}`);
        if (res.status === 402) throw new MusicServiceError(`fal: out of balance (HTTP 402): ${detail}`);
        if (res.status === 404) throw new MusicServiceError(`fal music refused the request (HTTP 404): ${detail}`);
        if (res.status === 400 || res.status === 422) throw new MusicBriefRefusedError(`fal music refused the request (HTTP ${res.status}): ${detail}`);
        // 429 and 5xx: wait and try again.
      }
      throw new MusicServiceError(last || "fal music failed");
    },
  };
}

async function download(doFetch: typeof fetch, url: string): Promise<Buffer> {
  const res = await doFetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new MusicServiceError(`fal music: downloading the track failed (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/** Any audio file → a 48 kHz stereo WAV exactly `durationSec` long: padded with silence, or faded out over its last 0.4 s. */
export function fitToLength(data: Buffer, durationSec: number): Buffer {
  const r = spawnSync(
    ffmpegPath(),
    ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-af", `apad,atrim=0:${durationSec},afade=t=out:st=${Math.max(0, durationSec - 0.4)}:d=0.4`, "-ac", "2", "-ar", "48000", "-f", "wav", "pipe:1"],
    { input: data, maxBuffer: 1 << 30 },
  );
  if (r.error || r.status !== 0) throw new MusicServiceError(`could not decode the music track: ${String(r.stderr ?? r.error).slice(0, 300)}`);
  return r.stdout as Buffer;
}

/**
 * A synthetic track for tests and the demo (no API call): a kick on every beat, a chord pad per section, each
 * section louder or quieter by its words ("silence", "drop"…), a crash on the first beat of a loud section.
 */
export function fakeMusicProvider(): MusicProvider {
  return {
    id: "fake",
    paid: false,
    request: (req) => ({ fake: 1, brief: req.brief, bpm: req.bpm, ms: sectionMs(req) }),
    async generate(_body, req) {
      const sr = 48000;
      const n = Math.round(req.durationSec * sr);
      const out = new Float32Array(n);
      const beat = 60 / req.bpm;
      const ms = sectionMs(req);
      let start = 0;
      const roots = [220, 196, 247, 165, 262, 175];
      req.brief.sections.forEach((s, i) => {
        const words = `${s.name} ${s.styles.join(" ")}`.toLowerCase();
        const quiet = /silen|quiet|breath|pause|still/.test(words);
        const loud = /drop|full|burst|chorus|band|loud|climax/.test(words);
        const level = quiet ? 0.004 : loud ? 1 : 0.45;
        const a = Math.round((start / 1000) * sr);
        const b = Math.min(n, Math.round(((start + ms[i]!) / 1000) * sr));
        const f = roots[i % roots.length]!;
        for (let k = a; k < b; k++) {
          const t = k / sr;
          out[k]! += level * 0.06 * (Math.sin(2 * Math.PI * f * t) + 0.6 * Math.sin(2 * Math.PI * f * 1.26 * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.5 * t));
        }
        if (!quiet) {
          for (let tb = Math.ceil(start / 1000 / beat - 1e-6) * beat; tb < (start + ms[i]!) / 1000 - 1e-6; tb += beat) {
            const k0 = Math.round(tb * sr);
            const accent = Math.round(tb / beat) % 4 === 0 ? 1 : 0.7;
            for (let k = 0; k < sr * 0.18 && k0 + k < n; k++) {
              const t = k / sr;
              out[k0 + k]! += level * accent * 0.7 * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-t * 30)) * t) * Math.exp(-t * 18);
            }
          }
          if (loud) {
            const k0 = a;
            let x = 0x1234 + i;
            for (let k = 0; k < sr * 0.6 && k0 + k < n; k++) {
              x = (x * 1103515245 + 12345) & 0x7fffffff;
              out[k0 + k]! += 0.35 * ((x / 0x7fffffff) * 2 - 1) * Math.exp(-(k / sr) * 7);
            }
          }
        }
        start += ms[i]!;
      });
      const pcm = Buffer.alloc(n * 4);
      for (let k = 0; k < n; k++) {
        const v = Math.round(Math.max(-1, Math.min(1, out[k]!)) * 32767);
        pcm.writeInt16LE(v, k * 4);
        pcm.writeInt16LE(v, k * 4 + 2);
      }
      return { data: wavFile(pcm, sr, 2), ext: "wav" };
    },
  };
}

/** An audio file you already have, as the track (scripts: `pnpm video:render <dir> --music <file>`). No API call. */
export function fileMusicProvider(file: string): MusicProvider {
  const ext = path.extname(file).toLowerCase() === ".wav" ? "wav" : "mp3";
  return {
    id: "file",
    paid: false,
    // The brief is part of the key: the cues (section names and starts) come from it.
    request: (req) => ({ file: path.basename(file), sha: createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16), brief: req.brief, bpm: req.bpm, ms: sectionMs(req) }),
    generate: async () => ({ data: readFileSync(file), ext }),
  };
}

/** The provider settings and the environment choose, or why there is none (films then use the synth kit). */
/** The paid music services, by their Settings name: when the chosen one fails for a film, the other stands in. */
export type PaidMusicService = "elevenlabs" | "fal";
const PAID_MUSIC: readonly PaidMusicService[] = ["elevenlabs", "fal"];
const isPaidMusic = (p: string): p is PaidMusicService => (PAID_MUSIC as readonly string[]).includes(p);

/**
 * The music model for a film: the one chosen in Settings, or, when it failed for this film (`failed`), the other paid
 * service if its key is in .env (every film has music: a key, plan or outage problem on one service isn't the film's).
 * `service` is the Settings name of the one returned (for its price).
 */
export function musicProviderFor(
  settings: Settings,
  env: NodeJS.ProcessEnv = process.env,
  opts: { failed?: readonly string[] } = {},
): { provider: MusicProvider | null; why: string; service?: PaidMusicService } {
  const m = settings.videoMusic;
  if (m.provider === "off") return { provider: null, why: "music is off in Settings" };
  if (m.provider === "fake") return { provider: fakeMusicProvider(), why: "" };
  if (m.maxPerDay <= 0 || paidTracksToday() >= m.maxPerDay) return { provider: null, why: `today's ${m.maxPerDay} music tracks are used (Settings → Pipeline)` };
  const failed = new Set(opts.failed ?? []);
  const order = isPaidMusic(m.provider) ? [m.provider, ...PAID_MUSIC.filter((p) => p !== m.provider)] : [];
  let why = "";
  for (const service of order) {
    const keyEnv = service === "fal" ? FAL_MUSIC.keyEnv : MUSIC_KEY_ENV;
    if (failed.has(service)) {
      why ||= `${service} failed for this film`;
      continue;
    }
    const key = env[keyEnv]?.trim();
    if (!key) {
      why ||= `no ${keyEnv} in .env`;
      continue;
    }
    return { provider: service === "fal" ? falMusicProvider({ apiKey: key }) : elevenLabsProvider({ apiKey: key, model: m.model }), why: "", service };
  }
  return { provider: null, why: why || "no music service" };
}

/** What one film's track costs: fal's list price per track, or the ElevenLabs plan's rate. `service` defaults to Settings'. */
export function musicTrackUsd(settings: Settings, durationSec: number, service: string = settings.videoMusic.provider): number {
  if (service === "fal") return FAL_MUSIC.usdPerTrack;
  return Math.round((durationSec / 60) * settings.videoMusic.usdPerMinute * 10000) / 10000;
}

/** The price as the treatment prompt states it. */
export function musicPriceText(settings: Settings): string {
  return settings.videoMusic.provider === "fal" ? "a flat price per track" : `$${settings.videoMusic.usdPerMinute.toFixed(2)} a minute`;
}

// ---------------------------------------------------------------------------------------------------------------
// The cache: data/videos/music/<hash>.<mp3|wav> with <hash>.json (what was asked, when, and the cues).
// ---------------------------------------------------------------------------------------------------------------

export const musicDir = () => path.join(videosDir(), "music");

const LedgerSchema = z.object({
  hash: z.string(),
  provider: z.string(),
  paid: z.boolean(),
  file: z.string(),
  createdAt: z.string(),
  jobId: z.number().nullable(),
  cues: z.unknown(),
});

/** Paid tracks generated today (local time), from the cache's ledger. */
export function paidTracksToday(now: Date = new Date()): number {
  const dir = musicDir();
  if (!existsSync(dir)) return 0;
  const today = localYmd(now);
  let n = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const row = LedgerSchema.safeParse(JSON.parse(readFileSync(path.join(dir, f), "utf8")));
    if (row.success && row.data.paid && localYmd(new Date(row.data.createdAt)) === today) n++;
  }
  return n;
}

export interface MusicTrack {
  hash: string;
  provider: string;
  /** Absolute path of the track. */
  file: string;
  cues: MusicCues;
  /** False when it came from the cache. */
  generated: boolean;
}

/** A track already generated, by its hash (the production run reads the treatment's track this way: no call). */
export function trackByHash(hash: string): MusicTrack | null {
  const ledger = path.join(musicDir(), `${hash}.json`);
  if (!existsSync(ledger)) return null;
  const row = LedgerSchema.safeParse(JSON.parse(readFileSync(ledger, "utf8")));
  if (!row.success) return null;
  const file = path.join(musicDir(), row.data.file);
  const cues = MusicCuesSchema.safeParse(row.data.cues);
  return existsSync(file) && cues.success ? { hash, provider: row.data.provider, file, cues: cues.data, generated: false } : null;
}

/** Problems with the brief itself, for the repair run. */
export function musicBriefErrors(brief: MusicBrief, durationSec: number): string[] {
  const errors: string[] = [];
  const total = brief.sections.reduce((a, s) => a + s.duration_sec, 0);
  if (Math.abs(total - durationSec) > 0.05) errors.push(`music: the sections add up to ${Number(total.toFixed(3))} s but duration_sec is ${durationSec}: make them add up exactly`);
  const names = brief.sections.map((s) => s.name.toLowerCase());
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  if (dup.length) errors.push(`music: section names must be unique (${[...new Set(dup)].join(", ")} repeats)`);
  return errors;
}

/** The track for a brief: from the cache, or generated, analysed and cached. Throws MusicServiceError when the service fails. */
export async function ensureMusic(provider: MusicProvider, req: MusicRequest, opts: { jobId?: number; usd?: number } = {}): Promise<MusicTrack> {
  const body = provider.request(req);
  const hash = createHash("sha256").update(JSON.stringify({ provider: provider.id, body })).digest("hex").slice(0, 24);
  const dir = musicDir();
  const ledger = path.join(dir, `${hash}.json`);
  if (existsSync(ledger)) {
    const row = LedgerSchema.safeParse(JSON.parse(readFileSync(ledger, "utf8")));
    const file = row.success ? path.join(dir, row.data.file) : "";
    if (row.success && existsSync(file)) {
      let cues = MusicCuesSchema.parse(row.data.cues);
      // Tracks analysed before the spectrum existed get it now (a local analysis, no call).
      if (!cues.spectrum) {
        cues = analyzeMusic(file, { durationSec: req.durationSec, bpm: req.bpm, sections: req.brief.sections.map((s, i) => ({ name: s.name, ms: sectionMs(req)[i]! })), looseSections: provider.holdsSections === false });
        writeFileSync(ledger, JSON.stringify({ ...JSON.parse(readFileSync(ledger, "utf8")), cues }, null, 2));
      }
      return { hash, provider: provider.id, file, cues, generated: false };
    }
  }
  const { data, ext } = await provider.generate(body, req);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${hash}.${ext}`);
  writeFileSync(`${file}.tmp`, data);
  renameSync(`${file}.tmp`, file);
  const cues = analyzeMusic(file, { durationSec: req.durationSec, bpm: req.bpm, sections: req.brief.sections.map((s, i) => ({ name: s.name, ms: sectionMs(req)[i]! })), looseSections: provider.holdsSections === false });
  const usd = provider.paid ? (opts.usd ?? 0) : 0;
  writeFileSync(ledger, JSON.stringify({ hash, provider: provider.id, paid: provider.paid, usd, file: path.basename(file), createdAt: new Date().toISOString(), jobId: opts.jobId ?? null, request: body, cues }, null, 2));
  return { hash, provider: provider.id, file, cues, generated: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Analysis: what the picture syncs to.
// ---------------------------------------------------------------------------------------------------------------

export const MusicCuesSchema = z.object({
  duration: z.number(),
  bpm: z.number(),
  /** Every beat (seconds), as tracked in the audio. */
  beats: z.array(z.number()),
  /** The first beat of each bar (4/4). */
  downbeats: z.array(z.number()),
  /** The brief's sections where they landed (each start snapped to a beat when one is within 0.15 s). */
  sections: z.array(z.object({ name: z.string(), start: z.number(), end: z.number() })),
  /** The strongest onsets (hits, drops, accents), strength 0..1. */
  hits: z.array(z.object({ t: z.number(), strength: z.number() })),
  /** Spans of near silence (24 dB under the loud parts, at least 0.5 s). */
  quiet: z.array(z.object({ start: z.number(), end: z.number() })),
  /** Loudness every `step` s, 0..1 (1 = the loud parts). */
  level: z.object({ step: z.number(), values: z.array(z.number()) }),
  /**
   * The spectrum every `step` s (one video frame): `bands` log-spaced bands from 40 Hz up (low to high), each 0..1 of
   * its own loud parts, flattened frame after frame. Absent on tracks analysed before it existed.
   */
  spectrum: z.object({ step: z.number(), bands: z.number().int(), values: z.array(z.number()) }).optional(),
});
export type MusicCues = z.infer<typeof MusicCuesSchema>;

const SR = 22050;
const WIN = 1024;
const HOP = 256;
const FPS = SR / HOP;
/** Spectral flux peaks this long after the onset itself (measured on clicks; see music.test.ts). */
const ONSET_LAG_SEC = WIN / 2 / SR + 0.011;

/** Mono float samples at 22.05 kHz, via ffmpeg. */
export function decodeMono(file: string): Float32Array {
  const r = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-i", file, "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new MusicServiceError(`could not decode the music track: ${String(r.stderr ?? r.error).slice(0, 300)}`);
  const buf = r.stdout as Buffer;
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 4)));
}

function fftMag(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
      }
    }
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const percentile = (xs: ArrayLike<number>, p: number) => {
  const s = Array.from(xs).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : 0;
};

/** Spectrum bands the cues carry (log-spaced from 40 Hz to the top of the analysis). */
export const SPECTRUM_BANDS = 24;
const bandEdges = (() => {
  const lo = 40;
  const hi = SR / 2;
  const edges: number[] = [];
  for (let b = 0; b <= SPECTRUM_BANDS; b++) edges.push(Math.max(1, Math.round((lo * (hi / lo) ** (b / SPECTRUM_BANDS)) / (SR / WIN))));
  for (let b = 1; b < edges.length; b++) edges[b] = Math.max(edges[b]!, edges[b - 1]! + 1);
  return edges.map((e) => Math.min(WIN / 2, e));
})();

/** Onset strength (spectral flux, all bins and the bass), RMS and the band spectrum per frame. */
export function onsetEnvelope(x: Float32Array): { flux: Float64Array; bass: Float64Array; rms: Float64Array; bands: Float32Array } {
  const frames = Math.max(0, Math.floor((x.length - WIN) / HOP) + 1);
  const flux = new Float64Array(frames);
  const bass = new Float64Array(frames);
  const rms = new Float64Array(frames);
  const bands = new Float32Array(frames * SPECTRUM_BANDS);
  const hann = new Float64Array(WIN).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
  const bins = WIN / 2;
  const bassBins = Math.ceil(160 / (SR / WIN));
  let prev = new Float64Array(bins);
  const re = new Float64Array(WIN);
  const im = new Float64Array(WIN);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < WIN; i++) {
      const v = x[f * HOP + i]!;
      e += v * v;
      re[i] = v * hann[i]!;
      im[i] = 0;
    }
    rms[f] = Math.sqrt(e / WIN);
    fftMag(re, im);
    const cur = new Float64Array(bins);
    let fl = 0;
    let fb = 0;
    for (let k = 1; k < bins; k++) {
      cur[k] = Math.log1p(1000 * Math.hypot(re[k]!, im[k]!));
      const d = cur[k]! - prev[k]!;
      if (d > 0) {
        fl += d;
        if (k <= bassBins) fb += d;
      }
    }
    flux[f] = f ? fl : 0;
    bass[f] = f ? fb : 0;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      let e = 0;
      const k0 = bandEdges[b]!;
      const k1 = Math.max(k0 + 1, bandEdges[b + 1]!);
      for (let k = k0; k < k1 && k < bins; k++) e += cur[k]!;
      bands[f * SPECTRUM_BANDS + b] = e / (k1 - k0);
    }
    prev = cur;
  }
  return { flux, bass, rms, bands };
}

const frameTime = (f: number) => (f * HOP) / SR + ONSET_LAG_SEC;

/** Tempo near the brief's (models drift; a half or double is taken when the audio says so). */
function tempoOf(o: Float64Array, hintBpm: number): number {
  const minLag = Math.floor((FPS * 60) / 200);
  const maxLag = Math.ceil((FPS * 60) / 50);
  const ac = new Float64Array(maxLag + 2);
  for (let L = minLag - 1; L <= maxLag + 1; L++) {
    let s = 0;
    for (let i = L; i < o.length; i++) s += o[i]! * o[i - L]!;
    ac[L] = s / Math.max(1, o.length - L);
  }
  let best = minLag;
  let bestScore = -Infinity;
  for (let L = minLag; L <= maxLag; L++) {
    const bpm = (60 * FPS) / L;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / hintBpm) / 0.25) ** 2);
    const score = ac[L]! * (0.25 + prior);
    if (score > bestScore) [best, bestScore] = [L, score];
  }
  // Parabolic refinement of the lag.
  const a = ac[best - 1]!;
  const b = ac[best]!;
  const c = ac[best + 1]!;
  const den = a - 2 * b + c;
  const lag = den < 0 ? best + (0.5 * (a - c)) / den : best;
  return (60 * FPS) / lag;
}

/** Beat tracking by dynamic programming (Ellis 2007): onsets that keep a steady period. */
function trackBeats(o: Float64Array, period: number): number[] {
  const n = o.length;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const tight = 100;
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    for (let p = Math.max(0, Math.floor(t - 2 * period)); p <= t - Math.round(period / 2); p++) {
      const v = score[p]! - tight * Math.log((t - p) / period) ** 2;
      if (arg < 0 || v > best) [best, arg] = [v, p];
    }
    score[t] = o[t]! + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  let t = 0;
  for (let i = Math.max(0, Math.floor(n - period)); i < n; i++) if (score[i]! > score[t]!) t = i;
  const beats: number[] = [];
  for (; t >= 0; t = back[t]!) beats.push(t);
  return beats.reverse();
}

interface AnalyzeOptions {
  durationSec: number;
  bpm: number;
  sections: ReadonlyArray<{ name: string; ms: number }>;
  /** The model didn't hold the sections' lengths: move each start to the biggest change in loudness near it. */
  looseSections?: boolean;
}

export function analyzeMusic(file: string, opts: AnalyzeOptions): MusicCues {
  return analyzeSamples(decodeMono(file), opts);
}

/** Within this many seconds of a planned section start, a loose section snaps to the music's biggest change. */
const LOOSE_SECTION_WINDOW_SEC = 2.5;

export function analyzeSamples(x: Float32Array, opts: AnalyzeOptions): MusicCues {
  const duration = opts.durationSec;
  const { flux, bass, rms, bands } = onsetEnvelope(x.length >= WIN ? x : new Float32Array(WIN));
  const norm = (v: Float64Array) => {
    const m = percentile(v, 0.99) || 1;
    return v.map((y) => Math.min(1.5, y / m));
  };
  const o = norm(flux);
  // Detrended onsets for tempo and beats (a crescendo shouldn't look like a beat).
  const w = Math.round(FPS * 0.4);
  const od = new Float64Array(o.length);
  for (let i = 0; i < o.length; i++) {
    let s = 0;
    let c = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(o.length - 1, i + w); j++, c++) s += o[j]!;
    od[i] = Math.max(0, o[i]! - s / c);
  }
  const bpm = tempoOf(od, opts.bpm);
  const loud = percentile(rms, 0.95) || 1e-9;
  // Beats only where there is music: no beats inside silence.
  const beatsAll = trackBeats(od, (60 * FPS) / bpm).map(frameTime).filter((t) => t >= 0 && t < duration);
  const rmsAt = (t: number) => rms[Math.max(0, Math.min(rms.length - 1, Math.round((t - ONSET_LAG_SEC) * FPS)))] ?? 0;
  // Spectral flux can't see an onset in the first frame: carry the grid back to the start.
  const period = 60 / bpm;
  while (beatsAll.length && beatsAll[0]! - period > -0.03 && rmsAt(Math.max(0, beatsAll[0]! - period)) > loud * 0.06) beatsAll.unshift(Math.max(0, beatsAll[0]! - period));
  const grid = beatsAll.map(round3);
  const present = grid.map((t) => rmsAt(t) > loud * 0.06);
  const beats = grid.filter((_, i) => present[i]);

  // Downbeats: the phase of four whose beats carry the most bass onset.
  const bn = norm(bass);
  const bassAt = (t: number) => {
    const f = Math.round((t - ONSET_LAG_SEC) * FPS);
    let m = 0;
    for (let k = f - 2; k <= f + 2; k++) m = Math.max(m, bn[k] ?? 0);
    return m;
  };
  // Downbeats: the phase of four whose beats carry the most bass and accent, with a strong vote for the brief's own
  // section starts (a model starts its sections on a bar line).
  const starts: number[] = [];
  for (let i = 0, acc = 0; i + 1 < opts.sections.length; i++) starts.push((acc += opts.sections[i]!.ms) / 1000);
  let phase = 0;
  let phaseScore = -1;
  for (let p = 0; p < 4; p++) {
    let s = 0;
    let n = 0;
    for (let i = p; i < grid.length; i += 4) if (present[i]) (s += bassAt(grid[i]!) + (o[Math.round((grid[i]! - ONSET_LAG_SEC) * FPS)] ?? 0) * 0.5), n++;
    s = n ? s / n : 0;
    for (const st of starts) if (grid.some((b, i) => i % 4 === p && Math.abs(b - st) <= 0.12)) s += 0.6;
    if (s > phaseScore) [phase, phaseScore] = [p, s];
  }
  const downbeats = grid.filter((_, i) => i % 4 === phase && present[i]);

  // Loudness (dB) over frames [a, b).
  const db = (a: number, b: number) => {
    let s = 0;
    let c = 0;
    for (let f = Math.max(0, a); f < Math.min(rms.length, b); f++, c++) s += rms[f]! * rms[f]!;
    return 10 * Math.log10((c ? s / c : 0) + 1e-12);
  };
  // Sections as planned, snapped to a beat close by. Loose ones (a model that took only the total length) move to
  // where the loudness changes most near the plan (a second before against a second after), then to a beat close by.
  const change = (t: number) => {
    const f = Math.round(t * FPS);
    return Math.abs(db(f, f + Math.round(FPS)) - db(f - Math.round(FPS), f));
  };
  let at = 0;
  let prevStart = 0;
  const sections = opts.sections.map((s, i) => {
    const planned = at / 1000;
    at += s.ms;
    let start = planned;
    if (opts.looseSections && i > 0) {
      let best: { t: number; v: number } | null = null;
      for (let t = Math.max(prevStart + 1, planned - LOOSE_SECTION_WINDOW_SEC); t <= Math.min(duration - 1, planned + LOOSE_SECTION_WINDOW_SEC); t += 0.05) {
        const v = change(t);
        if (!best || v > best.v) best = { t, v };
      }
      if (best && best.v >= 3) {
        const near = grid.reduce((b, t) => (Math.abs(t - best.t) < Math.abs(b - best.t) ? t : b), Infinity);
        start = Math.abs(near - best.t) <= 0.15 ? near : best.t;
      }
    } else {
      const near = beats.reduce((b, t) => (Math.abs(t - planned) < Math.abs(b - planned) ? t : b), Infinity);
      if (Math.abs(near - planned) <= 0.15) start = near;
    }
    prevStart = start;
    return { name: s.name, start: round3(start), end: round3(Math.min(duration, at / 1000)) };
  });
  for (let i = 0; i + 1 < sections.length; i++) sections[i]!.end = sections[i + 1]!.start;
  if (sections[0]) sections[0].start = 0;

  // Hits: the strongest onset peaks, at least 0.35 s apart.
  const peaks: Array<{ f: number; v: number }> = [];
  const med = percentile(o, 0.5);
  const mad = percentile(o.map((v) => Math.abs(v - med)), 0.5) || 0.01;
  // A hit is an onset where the music also gets louder (a drop, an entry), not one more beat of the groove.
  for (let f = 2; f < o.length - 2; f++) {
    const v = o[f]!;
    if (v > med + 6 * mad && v >= o[f - 1]! && v >= o[f + 1]! && v >= o[f - 2]! && v >= o[f + 2]!) {
      const rise = Math.max(0, db(f, f + Math.round(0.4 * FPS)) - db(f - Math.round(0.6 * FPS), f - 1));
      peaks.push({ f, v: v * (0.4 + Math.min(rise, 18) / 6) });
    }
  }
  const chosen: Array<{ f: number; v: number }> = [];
  for (const p of [...peaks].sort((a, b) => b.v - a.v)) {
    if (chosen.length >= 16) break;
    if (chosen.every((c) => Math.abs(c.f - p.f) > 0.35 * FPS)) chosen.push(p);
  }
  const top = chosen[0]?.v || 1;
  const hits = chosen
    .map((p) => ({ t: round3(frameTime(p.f)), strength: Math.round((p.v / top) * 100) / 100 }))
    .filter((h) => h.t < duration)
    .sort((a, b) => a.t - b.t);

  // Quiet spans and the loudness curve (0.1 s steps).
  const step = 0.1;
  const values: number[] = [];
  for (let t = 0; t < duration - 1e-9; t += step) {
    const a = Math.floor(t * FPS);
    const b = Math.max(a + 1, Math.floor((t + step) * FPS));
    let s = 0;
    let c = 0;
    for (let f = a; f < b && f < rms.length; f++, c++) s += rms[f]! * rms[f]!;
    values.push(Math.round(Math.min(1, (c ? Math.sqrt(s / c) : 0) / loud) * 100) / 100);
  }
  const quiet: Array<{ start: number; end: number }> = [];
  const thr = 10 ** (-24 / 20);
  let qs = -1;
  values.forEach((v, i) => {
    const q = v < thr;
    if (q && qs < 0) qs = i;
    if ((!q || i === values.length - 1) && qs >= 0) {
      const end = q ? i + 1 : i;
      if ((end - qs) * step >= 0.5) quiet.push({ start: round3(qs * step), end: round3(Math.min(duration, end * step)) });
      qs = -1;
    }
  });

  return { duration, bpm: Math.round(bpm * 10) / 10, beats, downbeats, sections, hits, quiet, level: { step, values }, spectrum: spectrumCues(bands, duration) };
}

/** The band spectrum at the video's frame rate, each band brought to 0..1 of its own loud parts (98th percentile). */
function spectrumCues(bands: Float32Array, duration: number): NonNullable<MusicCues["spectrum"]> {
  const nb = SPECTRUM_BANDS;
  const frames = bands.length / nb;
  const step = 1 / 30;
  const n = Math.max(0, Math.ceil(duration / step - 1e-9));
  const raw = new Float64Array(n * nb);
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * step - WIN / 2 / SR) * FPS);
    const b = Math.max(a + 1, Math.floor(((i + 1) * step - WIN / 2 / SR) * FPS));
    for (let k = 0; k < nb; k++) {
      let sum = 0;
      let c = 0;
      for (let f = Math.max(0, a); f < Math.min(frames, b); f++, c++) sum += bands[f * nb + k]!;
      raw[i * nb + k] = c ? sum / c : 0;
    }
  }
  const values = new Array<number>(n * nb);
  for (let k = 0; k < nb; k++) {
    const col: number[] = [];
    for (let i = 0; i < n; i++) col.push(raw[i * nb + k]!);
    const top = percentile(col, 0.98) || 1;
    const floor = percentile(col, 0.05);
    for (let i = 0; i < n; i++) values[i * nb + k] = Math.round(Math.max(0, Math.min(1, (raw[i * nb + k]! - floor) / Math.max(1e-6, top - floor))) * 100) / 100;
  }
  return { step: Math.round(step * 1e6) / 1e6, bands: nb, values };
}

// ---------------------------------------------------------------------------------------------------------------
// The track as the renderer plays it: 48 kHz stereo 16-bit, the film's length, at the level of a kit score.
// ---------------------------------------------------------------------------------------------------------------

/** Integrated loudness the track is brought to before it plays on the kit's music bus (about where a kit score sits). */
export const TRACK_LUFS = -14;

export function trackPcm(file: string, durationSec: number): { sampleRate: number; channels: 2; base64: string } {
  const sr = 48000;
  const m = spawnSync(ffmpegPath(), ["-hide_banner", "-i", file, "-af", "loudnorm=I=-14:TP=-1.5:print_format=json", "-f", "null", "-"], { encoding: "utf8" });
  const json = /\{[^{}]*"input_i"[^{}]*\}/.exec(m.stderr ?? "")?.[0];
  const measured = json ? Number((JSON.parse(json) as Record<string, string>).input_i) : NaN;
  const gain = Number.isFinite(measured) ? Math.max(-30, Math.min(30, TRACK_LUFS - measured)) : 0;
  const r = spawnSync(
    ffmpegPath(),
    ["-hide_banner", "-loglevel", "error", "-i", file, "-af", `aresample=${sr},volume=${gain.toFixed(2)}dB,apad,atrim=0:${durationSec}`, "-ac", "2", "-ar", String(sr), "-f", "s16le", "-"],
    { maxBuffer: 1 << 30 },
  );
  if (r.error || r.status !== 0) throw new MusicServiceError(`could not decode the music track: ${String(r.stderr ?? r.error).slice(0, 300)}`);
  return { sampleRate: sr, channels: 2, base64: (r.stdout as Buffer).toString("base64") };
}

export function wavFile(pcm: Buffer, sampleRate: number, channels: number): Buffer {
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
