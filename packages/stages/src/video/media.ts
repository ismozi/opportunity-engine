import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { localYmd, redact, type FilmImage, type FilmPlan, type FilmSound, type Settings } from "@oe/core";
import { PNG } from "pngjs";
import { z } from "zod";
import { musicDir, wavFile } from "./music";
import { ffmpegPath, videosDir } from "./render";

/**
 * Generated media for pitch films: the treatment run lists images (Krea 2 on fal.ai, with cutouts and depth maps) and
 * sound effects; this generates them before the production run, so the agent builds the film with the real files in
 * front of it. Generation is a paid service call, never an agent action, and the key never reaches an agent. Every
 * call is priced from the catalog below, cached by the hash of its request (a repair run or a failover pays nothing
 * twice) and written to a ledger; a film never spends more than `settings.videoMedia.budgetUsd`, music included, and
 * all films together no more than `maxUsdPerDay`.
 */

export const FAL_KEY_ENV = "FAL_KEY";
const FAL_RUN = "https://fal.run";
const REQUEST_TIMEOUT_MS = 180_000;
const RETRIES = 2;

/** fal failed or refused as a whole (key, balance, outage): the machine's problem, not the agent's (no repair run). */
export class MediaServiceError extends Error {}
/** One request was refused (a prompt the model's checks rejected, say): that item is skipped, the film goes on. */
export class MediaItemError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// The catalog: endpoints and prices (checked on fal.ai on 2026-10-08; the prompt shows them to the agent).
// ---------------------------------------------------------------------------------------------------------------

type ImageModel = FilmImage["model"];

/** Pixel size for Krea 2 Turbo (billed per megapixel): the long side at 1920, multiples of 16. */
export function turboSize(aspect: FilmImage["aspect"]): { width: number; height: number } {
  const [a, b] = aspect.split(":").map(Number) as [number, number];
  const long = 1920;
  const r16 = (v: number) => Math.round(v / 16) * 16;
  return a >= b ? { width: long, height: r16((long * b) / a) } : { width: r16((long * a) / b), height: long };
}

export const IMAGE_MODELS: Record<ImageModel, { endpoint: string; label: string; usd: (img: FilmImage) => number; good: string }> = {
  "krea-2": {
    endpoint: "krea/v2/medium/text-to-image",
    label: "Krea 2 Medium",
    usd: (img) => (img.style_of ? 0.035 : 0.03),
    good: "illustration, painting, anime, graphic design, artistic and stylised looks; the default",
  },
  "krea-2-large": {
    endpoint: "krea/v2/large/text-to-image",
    label: "Krea 2 Large",
    usd: (img) => (img.style_of ? 0.065 : 0.06),
    good: "photographic, editorial, cinematic stills, raw looks (grain, motion blur, low dynamic range)",
  },
  "krea-2-turbo": {
    endpoint: "fal-ai/krea-2/turbo",
    label: "Krea 2 Turbo",
    usd: (img) => {
      const { width, height } = turboSize(img.aspect);
      return Math.ceil(((width * height) / 1e6) * 0.008 * 1000) / 1000;
    },
    good: "cheap and fast: textures, backgrounds, several frames of a sequence; no style reference",
  },
  "flux-3-edit": {
    // fal's page (2026-10-11): 1K (1 MP) $0.048 after the launch discount ended on 2026-10-08; the film asks for 1K only.
    endpoint: "blackforestlabs/flux-3/edit-image",
    label: "FLUX.3 Edit",
    usd: () => 0.048,
    good: "a new image made from earlier ones (--edit): a subject placed into a scene with its light, shadows and perspective, a scene changed (time of day, weather, what happens in it), several images combined; the default for an edit",
  },
};

/** FLUX.3 Edit's aspect ratios (FILM_ASPECTS mapped onto them). */
const FLUX_ASPECT: Record<FilmImage["aspect"], string> = { "9:16": "9:16", "2:3": "2:3", "4:5": "4:5", "1:1": "1:1", "3:2": "3:2", "16:9": "16:9", "2.35:1": "21:9" };

export const CUTOUT = { endpoint: "fal-ai/birefnet/v2", usd: 0.002 };
export const DEPTH = { endpoint: "fal-ai/image-preprocessors/depth-anything/v2", usd: 0.002 };
export const SFX = { endpoint: "fal-ai/elevenlabs/sound-effects/v2", usdPerSec: 0.002 };

export const soundUsd = (s: Pick<FilmSound, "duration_sec">) => Math.ceil(s.duration_sec) * SFX.usdPerSec;

export interface CostLine {
  item: string;
  usd: number;
}

/** What a treatment would cost: each line and the total (`musicUsd`: the track's price, null when it gets no paid music). */
export function estimateFilm(plan: Pick<FilmPlan, "images" | "sounds" | "duration_sec">, opts: { musicUsd: number | null }): { lines: CostLine[]; total: number } {
  const lines: CostLine[] = [];
  if (opts.musicUsd !== null) lines.push({ item: `music (${plan.duration_sec} s)`, usd: opts.musicUsd });
  for (const img of plan.images) {
    lines.push({ item: `image ${img.name} (${IMAGE_MODELS[img.model].label})`, usd: IMAGE_MODELS[img.model].usd(img) });
    if (img.cutout) lines.push({ item: `${img.name} cutout`, usd: CUTOUT.usd });
    if (img.depth) lines.push({ item: `${img.name} depth map`, usd: DEPTH.usd });
  }
  for (const s of plan.sounds) lines.push({ item: `sound ${s.name} (${s.duration_sec} s)`, usd: soundUsd(s) });
  return { lines, total: Math.round(lines.reduce((a, l) => a + l.usd, 0) * 10000) / 10000 };
}

export const usd = (v: number) => `$${v.toFixed(v < 0.1 ? 3 : 2)}`;

/** An image model's price as the prompts show it (`styleFlag`: how the style reference is spelled there). */
export function imagePriceText(id: ImageModel, styleFlag: string): string {
  const m = IMAGE_MODELS[id];
  if (id === "krea-2-turbo") return `${usd(m.usd({ aspect: "9:16" } as FilmImage))} at 9:16`;
  if (id === "flux-3-edit") return `${usd(m.usd({} as FilmImage))} an image (about 1 megapixel)`;
  return `${usd(m.usd({} as FilmImage))} (${usd(m.usd({ style_of: "x" } as FilmImage))} with ${styleFlag})`;
}

/** The catalog as the treatment prompt shows it. */
export function mediaCatalogText(opts: { images: boolean; music: { usd: number; price: string } | null; budgetUsd: number; durationHint: number }): string {
  const lines: string[] = [];
  if (opts.music) lines.push(`- Music track (always made for this film from your brief): about ${usd(opts.music.usd)} for ${opts.durationHint} s (${opts.music.price}).`);
  if (opts.images) {
    for (const [id, m] of Object.entries(IMAGE_MODELS)) {
      lines.push(`- \`${id}\` (${m.label}), ${imagePriceText(id as ImageModel, "style_of")}: ${m.good}.`);
    }
    lines.push(`- \`cutout: true\` on an image: its subject on a transparent background, ${usd(CUTOUT.usd)}.`);
    lines.push(`- \`depth: true\` on an image: its depth map (white near, black far), ${usd(DEPTH.usd)}.`);
    lines.push(`- A sound effect: ${usd(SFX.usdPerSec)} a second (rounded up per sound).`);
  }
  lines.push(`- The film's budget for all of it: ${usd(opts.budgetUsd)}, a hard cap. A treatment over it comes back to you to cut.`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// Backends: fal.ai, and a local fake for tests and the demo.
// ---------------------------------------------------------------------------------------------------------------

export interface MediaFile {
  data: Buffer;
  ext: string;
  url?: string;
}

export interface MediaBackend {
  id: string;
  /** Counted in budgets (real money). */
  paid: boolean;
  /** Runs one endpoint and returns the files it made (in the order the response lists them). */
  run(endpoint: string, input: Record<string, unknown>): Promise<MediaFile[]>;
}

const extOf = (url: string, contentType?: string): string => {
  const m = /\.([a-z0-9]{2,4})(?:\?|$)/i.exec(url)?.[1]?.toLowerCase();
  if (m) return m === "jpeg" ? "jpg" : m;
  if (contentType?.includes("png")) return "png";
  if (contentType?.includes("jpeg")) return "jpg";
  if (contentType?.includes("webp")) return "webp";
  if (contentType?.includes("mpeg")) return "mp3";
  if (contentType?.includes("wav")) return "wav";
  return "bin";
};

/** Every file object ({ url, content_type }) in a fal response, in order. */
export function falFiles(json: unknown): Array<{ url: string; contentType?: string }> {
  const out: Array<{ url: string; contentType?: string }> = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.url === "string" && /^(https?:|data:)/.test(o.url)) out.push({ url: o.url, contentType: typeof o.content_type === "string" ? o.content_type : undefined });
      else for (const k of ["images", "image", "audio", "audio_file", "file"]) if (k in o) visit(o[k]);
    }
  };
  visit(json);
  return out;
}

export function falBackend(opts: { apiKey: string; fetch?: typeof fetch; baseUrl?: string; retryDelayMs?: number }): MediaBackend {
  const doFetch = opts.fetch ?? fetch;
  const download = async (url: string): Promise<Buffer> => {
    if (url.startsWith("data:")) return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    const res = await doFetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new MediaServiceError(`fal: downloading a result failed (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  };
  return {
    id: "fal",
    paid: true,
    async run(endpoint, input) {
      const url = `${opts.baseUrl ?? FAL_RUN}/${endpoint}`;
      let last = "";
      for (let attempt = 0; attempt <= RETRIES; attempt++) {
        if (attempt) await new Promise((ok) => setTimeout(ok, (opts.retryDelayMs ?? 3000) * 2 ** (attempt - 1)));
        let res: Response;
        try {
          res = await doFetch(url, {
            method: "POST",
            headers: { authorization: `Key ${opts.apiKey}`, "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify(input),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
        } catch (err) {
          last = `fal ${endpoint}: ${(err as Error).message}`;
          continue;
        }
        if (res.ok) {
          const json = (await res.json()) as unknown;
          const files = falFiles(json);
          if (!files.length) throw new MediaItemError(`fal ${endpoint} returned no file`);
          const nsfw = (json as { has_nsfw_concepts?: boolean[] }).has_nsfw_concepts;
          if (nsfw?.some(Boolean)) throw new MediaItemError(`fal ${endpoint}: the safety checker blanked the image; rewrite its prompt`);
          return Promise.all(files.map(async (f) => ({ data: await download(f.url), ext: extOf(f.url, f.contentType), url: f.url.startsWith("data:") ? undefined : f.url })));
        }
        const detail = redact((await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300));
        last = `fal ${endpoint}: HTTP ${res.status} ${detail}`.trim();
        if (res.status === 401 || res.status === 403) throw new MediaServiceError(`fal refused the key in ${FAL_KEY_ENV} (HTTP ${res.status}): ${detail}`);
        if (res.status === 402) throw new MediaServiceError(`fal: out of balance (HTTP 402): ${detail}`);
        if (res.status === 400 || res.status === 404 || res.status === 422) throw new MediaItemError(`fal ${endpoint} refused the request (HTTP ${res.status}): ${detail}`);
        // 429 and 5xx: wait and try again.
      }
      throw new MediaServiceError(last || `fal ${endpoint} failed`);
    },
  };
}

function hashInt(s: string): number {
  return Number.parseInt(createHash("sha256").update(s).digest("hex").slice(0, 8), 16);
}

function pngOf(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const i = (y * width + x) * 4;
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = a;
    }
  return PNG.sync.write(png);
}

/** Size of a fake image (small: tests render it quickly), keeping the aspect. */
function fakeSize(aspect: string): { width: number; height: number } {
  const [a, b] = aspect.split(":").map(Number) as [number, number];
  return a >= b ? { width: 512, height: Math.round((512 * b) / a) } : { width: Math.round((512 * a) / b), height: 512 };
}

/**
 * Local stand-ins (no API call): an image is a two-colour gradient with a soft "subject" disc, seeded by its prompt;
 * the cutout keeps the disc; the depth map is the disc's distance; a sound is a filtered noise burst.
 */
export function fakeMediaBackend(): MediaBackend {
  return {
    id: "fake",
    paid: false,
    async run(endpoint, input) {
      const seed = hashInt(JSON.stringify(input));
      const hue = (k: number) => [(seed >> k) & 255, (seed >> (k + 3)) & 255, (seed >> (k + 6)) & 255] as [number, number, number];
      const disc = (w: number, h: number, x: number, y: number) => Math.max(0, 1 - Math.hypot((x - w / 2) / (w * 0.32), (y - h * 0.55) / (h * 0.3)));
      if (endpoint === SFX.endpoint) {
        const dur = Number(input.duration_seconds ?? 1);
        const sr = 48000;
        const n = Math.round(dur * sr);
        const pcm = Buffer.alloc(n * 4);
        let x = seed || 1;
        let lp = 0;
        for (let k = 0; k < n; k++) {
          x = (x * 1103515245 + 12345) & 0x7fffffff;
          lp += 0.2 * ((x / 0x7fffffff) * 2 - 1 - lp);
          const v = Math.round(lp * Math.exp((-k / sr) * (4 / dur)) * 0.8 * 32767);
          pcm.writeInt16LE(v, k * 4);
          pcm.writeInt16LE(v, k * 4 + 2);
        }
        return [{ data: wavFile(pcm, sr, 2), ext: "wav" }];
      }
      const src = typeof input.image_url === "string" && input.image_url.startsWith("data:image/png") ? PNG.sync.read(Buffer.from(input.image_url.split(",")[1]!, "base64")) : null;
      if (endpoint === CUTOUT.endpoint || endpoint === DEPTH.endpoint) {
        const w = src?.width ?? 256;
        const h = src?.height ?? 256;
        const depth = endpoint === DEPTH.endpoint;
        return [
          {
            data: pngOf(w, h, (x, y) => {
              const d = disc(w, h, x, y);
              if (depth) {
                const v = Math.round(40 + 215 * d);
                return [v, v, v, 255];
              }
              const i = (y * w + x) * 4;
              const c = src ? [src.data[i]!, src.data[i + 1]!, src.data[i + 2]!] : [200, 200, 200];
              return [c[0]!, c[1]!, c[2]!, d > 0 ? 255 : 0];
            }),
            ext: "png",
          },
        ];
      }
      const aspect = typeof input.aspect_ratio === "string" ? input.aspect_ratio : "9:16";
      const size = typeof input.image_size === "object" && input.image_size ? (input.image_size as { width: number; height: number }) : null;
      const { width, height } = size ? { width: Math.round(size.width / 4), height: Math.round(size.height / 4) } : fakeSize(aspect);
      const [a, b, c] = [hue(0), hue(9), hue(17)];
      return [
        {
          data: pngOf(width, height, (x, y) => {
            const t = y / height;
            const d = disc(width, height, x, y);
            const g = ((x * 7 + y * 13 + seed) % 23) / 23 - 0.5;
            const px = [0, 1, 2].map((k) => Math.max(0, Math.min(255, Math.round((a[k]! * (1 - t) + b[k]! * t) * (1 - d) + c[k]! * d + g * 18))));
            return [px[0]!, px[1]!, px[2]!, 255];
          }),
          ext: "png",
        },
      ];
    },
  };
}

/** The backend settings and the environment choose, or why there is none (films then have no generated images). */
export function mediaBackendFor(settings: Settings, env: NodeJS.ProcessEnv = process.env): { backend: MediaBackend | null; why: string } {
  const m = settings.videoMedia;
  if (m.provider === "off") return { backend: null, why: "generated media is off in Settings" };
  if (m.provider === "fake") return { backend: fakeMediaBackend(), why: "" };
  const key = env[FAL_KEY_ENV]?.trim();
  if (!key) return { backend: null, why: `no ${FAL_KEY_ENV} in .env` };
  if (m.budgetUsd <= 0) return { backend: null, why: "the film budget is $0 (Settings → Pipeline)" };
  if (spentToday() >= m.maxUsdPerDay) return { backend: null, why: `today's ${usd(m.maxUsdPerDay)} for generated media is spent (Settings → Pipeline)` };
  return { backend: falBackend({ apiKey: key }), why: "" };
}

// ---------------------------------------------------------------------------------------------------------------
// The cache and ledger: data/videos/media/<hash>.<ext> with <hash>.json.
// ---------------------------------------------------------------------------------------------------------------

export const mediaDir = () => path.join(videosDir(), "media");

const LedgerSchema = z.object({
  hash: z.string(),
  provider: z.string(),
  paid: z.boolean(),
  endpoint: z.string(),
  usd: z.number(),
  files: z.array(z.string()),
  urls: z.array(z.string().nullable()).default([]),
  createdAt: z.string(),
  jobId: z.number().nullable(),
});
type LedgerRow = z.infer<typeof LedgerSchema>;

function ledgerRows(dir: string): LedgerRow[] {
  if (!existsSync(dir)) return [];
  const rows: LedgerRow[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const row = LedgerSchema.safeParse(JSON.parse(readFileSync(path.join(dir, f), "utf8")));
      if (row.success) rows.push(row.data);
    } catch {
      // a half-written row: not counted
    }
  }
  return rows;
}

/** Real money spent on generated media and music today (local time), from both ledgers. */
export function spentToday(now: Date = new Date()): number {
  const today = localYmd(now);
  let sum = 0;
  for (const r of ledgerRows(mediaDir())) if (r.paid && localYmd(new Date(r.createdAt)) === today) sum += r.usd;
  sum += musicSpend((r) => localYmd(new Date(r.createdAt)) === today);
  return Math.round(sum * 10000) / 10000;
}

/** Real money spent for one job (a film), from both ledgers: everything generated for it, cached reuse excluded. */
export function spentForJob(jobId: number): number {
  let sum = 0;
  for (const r of ledgerRows(mediaDir())) if (r.paid && r.jobId === jobId) sum += r.usd;
  sum += musicSpend((r) => r.jobId === jobId);
  return Math.round(sum * 10000) / 10000;
}

function musicSpend(keep: (r: { createdAt: string; jobId: number | null }) => boolean): number {
  const dir = musicDir();
  if (!existsSync(dir)) return 0;
  let sum = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const r = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { paid?: boolean; usd?: number; createdAt?: string; jobId?: number | null };
      if (r.paid && typeof r.usd === "number" && r.createdAt && keep({ createdAt: r.createdAt, jobId: r.jobId ?? null })) sum += r.usd;
    } catch {
      // ignore
    }
  }
  return sum;
}

export interface CachedMedia {
  hash: string;
  /** Absolute paths of the files, in the response's order. */
  files: string[];
  urls: Array<string | null>;
  createdAt: string;
  generated: boolean;
  usd: number;
}

/**
 * The result of one request: from the cache, or generated and cached. `key` is what decides the output (inputs that
 * are other generated files appear as their hashes); `input()` builds the real request only when it must be sent.
 */
export async function ensureMedia(
  backend: MediaBackend,
  endpoint: string,
  key: Record<string, unknown>,
  input: () => Record<string, unknown> | Promise<Record<string, unknown>>,
  opts: { usd: number; jobId?: number },
): Promise<CachedMedia> {
  const hash = createHash("sha256").update(JSON.stringify({ provider: backend.id, endpoint, key })).digest("hex").slice(0, 24);
  const dir = mediaDir();
  const ledger = path.join(dir, `${hash}.json`);
  if (existsSync(ledger)) {
    const row = LedgerSchema.safeParse(JSON.parse(readFileSync(ledger, "utf8")));
    if (row.success && row.data.files.every((f) => existsSync(path.join(dir, f)))) {
      return { hash, files: row.data.files.map((f) => path.join(dir, f)), urls: row.data.urls, createdAt: row.data.createdAt, generated: false, usd: 0 };
    }
  }
  const out = await backend.run(endpoint, await input());
  mkdirSync(dir, { recursive: true });
  const files = out.map((f, i) => {
    const file = path.join(dir, `${hash}${i ? `-${i}` : ""}.${f.ext}`);
    writeFileSync(`${file}.tmp`, f.data);
    renameSync(`${file}.tmp`, file);
    return file;
  });
  const row: LedgerRow = {
    hash,
    provider: backend.id,
    paid: backend.paid,
    endpoint,
    usd: backend.paid ? opts.usd : 0,
    files: files.map((f) => path.basename(f)),
    urls: out.map((f) => f.url ?? null),
    createdAt: new Date().toISOString(),
    jobId: opts.jobId ?? null,
  };
  writeFileSync(ledger, JSON.stringify({ ...row, request: key }, null, 2));
  return { hash, files, urls: row.urls, createdAt: row.createdAt, generated: true, usd: row.usd };
}

// ---------------------------------------------------------------------------------------------------------------
// Images as the film uses them: normalised with ffmpeg (JPEG for pictures, PNG for cutouts and depth), measured.
// ---------------------------------------------------------------------------------------------------------------

function ffmpeg(args: string[], what: string): Buffer {
  const r = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "error", ...args], { maxBuffer: 1 << 28 });
  if (r.error || r.status !== 0) throw new MediaServiceError(`ffmpeg could not ${what}: ${String(r.stderr ?? r.error).slice(0, 300)}`);
  return r.stdout as Buffer;
}

/** Width and height of an image file, by ffmpeg. */
export function imageSize(file: string): { width: number; height: number } {
  const r = spawnSync(ffmpegPath(), ["-hide_banner", "-i", file], { encoding: "utf8" });
  const m = /Video: [^\n]*?(\d{2,5})x(\d{2,5})/.exec(r.stderr ?? "");
  if (!m) throw new MediaServiceError(`could not read the size of ${path.basename(file)}`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

/** The image's main colours, most common first (a few k-means rounds on a 48 px thumbnail). */
export function imagePalette(file: string, k = 5): string[] {
  const raw = ffmpeg(["-i", file, "-vf", "scale=48:-1:flags=area", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], "read an image");
  const px: Array<[number, number, number]> = [];
  for (let i = 0; i + 2 < raw.length; i += 3) px.push([raw[i]!, raw[i + 1]!, raw[i + 2]!]);
  if (!px.length) return [];
  let centers = Array.from({ length: k }, (_, i) => px[Math.floor(((i + 0.5) * px.length) / k)]!.slice() as [number, number, number]);
  let counts = new Array<number>(k).fill(0);
  for (let round = 0; round < 8; round++) {
    const sums = centers.map(() => [0, 0, 0]);
    counts = new Array<number>(k).fill(0);
    for (const p of px) {
      let best = 0;
      let bd = Infinity;
      centers.forEach((c, i) => {
        const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2;
        if (d < bd) [best, bd] = [i, d];
      });
      counts[best]!++;
      for (let j = 0; j < 3; j++) sums[best]![j]! += p[j]!;
    }
    centers = centers.map((c, i) => (counts[i] ? (sums[i]!.map((s) => s / counts[i]!) as [number, number, number]) : c));
  }
  const hex = (c: [number, number, number]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
  const seen = new Set<string>();
  return centers
    .map((c, i) => ({ c, n: counts[i]! }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((x) => hex(x.c))
    .filter((h) => (seen.has(h) ? false : (seen.add(h), true)));
}

/** A file as a data URI (inputs fal reads; JPEG under ~1.5 MB for pictures, PNG kept for masks). */
function dataUri(file: string, maxSide = 2048): string {
  if (file.endsWith(".png")) return `data:image/png;base64,${readFileSync(file).toString("base64")}`;
  const jpg = ffmpeg(["-i", file, "-vf", `scale='min(${maxSide},iw)':'min(${maxSide},ih)':force_original_aspect_ratio=decrease`, "-q:v", "3", "-f", "mjpeg", "-"], "encode an image");
  return `data:image/jpeg;base64,${jpg.toString("base64")}`;
}

/** A generated file fal can read: its own URL while it's fresh (fal keeps results for a while), else a data URI. */
function inputUrl(m: CachedMedia, index = 0): string {
  const url = m.urls[index];
  if (url && Date.now() - Date.parse(m.createdAt) < 6 * 3600_000) return url;
  return dataUri(m.files[index]!);
}

// ---------------------------------------------------------------------------------------------------------------
// A film's media, from its treatment.
// ---------------------------------------------------------------------------------------------------------------

export interface FilmImageFile {
  name: string;
  role: string;
  model: string;
  /** Served to the composition as assets/<name>.jpg (and .cutout.png / .depth.png). */
  file: string;
  width: number;
  height: number;
  palette: string[];
  cutout?: string;
  depth?: string;
}

export interface FilmSoundFile {
  name: string;
  file: string;
  durationSec: number;
  loop: boolean;
}

export interface FilmMedia {
  provider: string;
  images: FilmImageFile[];
  sounds: FilmSoundFile[];
  /** Newly spent for this film by this call (cached reuse costs nothing). */
  spentUsd: number;
  /** All spent for this film so far, music included. */
  jobSpentUsd: number;
  skipped: string[];
}

const NO_TEXT = "No text, no lettering, no logos, no watermark, no signature.";

/** The request for one image (the style reference's URL comes from the earlier image). */
function imageInput(img: FilmImage, styleUrl: string | null, seed: number, editUrls: string[] = []): Record<string, unknown> {
  const prompt = `${img.prompt.trim()}${/[.!?]$/.test(img.prompt.trim()) ? "" : "."} ${NO_TEXT}`;
  if (img.model === "flux-3-edit") return { prompt, image_urls: editUrls, aspect_ratio: FLUX_ASPECT[img.aspect], resolution: "1k", output_format: "png", safety_tolerance: 2 };
  if (img.model === "krea-2-turbo") return { prompt, image_size: turboSize(img.aspect), num_images: 1, seed, output_format: "png", enable_safety_checker: true };
  return {
    prompt,
    aspect_ratio: img.aspect,
    creativity: img.creativity,
    seed,
    ...(styleUrl ? { image_style_references: [{ image_url: styleUrl, strength: 1 }] } : {}),
    enable_safety_checker: true,
  };
}

/** Normalises a generated picture into the film's asset (JPEG) next to its cached original. */
function asJpeg(file: string): string {
  if (/\.jpe?g$/i.test(file)) return file;
  const out = file.replace(/\.[a-z0-9]+$/i, ".film.jpg");
  if (!existsSync(out)) writeFileSync(out, ffmpeg(["-i", file, "-q:v", "2", "-f", "mjpeg", "-"], "encode an image"));
  return out;
}

function asPng(file: string, gray = false): string {
  if (file.endsWith(".png")) return file;
  const out = file.replace(/\.[a-z0-9]+$/i, ".film.png");
  if (!existsSync(out)) writeFileSync(out, ffmpeg(["-i", file, ...(gray ? ["-pix_fmt", "gray"] : []), "-f", "image2", "-c:v", "png", "-"], "encode an image"));
  return out;
}

/** Seconds of audio in a file, by decoding it. */
export function audioSeconds(file: string): number {
  const pcm = ffmpeg(["-i", file, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], "decode a sound");
  return pcm.length / 2 / 8000;
}

/** A generated file already in the cache, by its request hash (an earlier image used as a style reference). */
export function cachedMedia(hash: string): CachedMedia | null {
  const ledger = path.join(mediaDir(), `${hash}.json`);
  if (!existsSync(ledger)) return null;
  const row = LedgerSchema.safeParse(JSON.parse(readFileSync(ledger, "utf8")));
  if (!row.success || !row.data.files.every((f) => existsSync(path.join(mediaDir(), f)))) return null;
  return { hash, files: row.data.files.map((f) => path.join(mediaDir(), f)), urls: row.data.urls, createdAt: row.data.createdAt, generated: false, usd: 0 };
}

/** What one item cost and what was left out of it (over the budget, or refused by the service). */
interface ItemResult<T> {
  made: T | null;
  /** Newly spent (cached reuse costs nothing). */
  spentUsd: number;
  skipped: string[];
}

/** Whether `cost` still fits in the film's budget (spend read from the ledgers; free backends always fit). */
function fits(backend: MediaBackend, jobId: number, budgetUsd: number, cost: number, what: string, skipped: string[]): boolean {
  if (!backend.paid) return true;
  const spent = spentForJob(jobId);
  if (spent + cost <= budgetUsd + 1e-9) return true;
  skipped.push(`${what}: over the film's budget (${usd(spent)} spent of ${usd(budgetUsd)}, it costs ${usd(cost)})`);
  return false;
}

async function orSkip<T>(what: string, skipped: string[], fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MediaItemError) {
      skipped.push(`${what}: ${err.message}`);
      return null;
    }
    throw err;
  }
}

/**
 * Generates (or reuses) one image, with its cutout and depth map when asked, within the film's budget. `style` is the
 * earlier image it follows (its cache entry). The base image's hash comes back with it, for a later style reference.
 */
export async function produceImage(
  backend: MediaBackend,
  img: FilmImage,
  opts: { jobId: number; budgetUsd: number; style?: CachedMedia | null; edits?: CachedMedia[]; onProgress?: (note: string) => void },
): Promise<ItemResult<FilmImageFile & { hash: string }>> {
  const out: ItemResult<FilmImageFile & { hash: string }> = { made: null, spentUsd: 0, skipped: [] };
  const model = IMAGE_MODELS[img.model];
  const edits = opts.edits ?? [];
  if (img.model === "flux-3-edit" && !edits.length) {
    out.skipped.push(`image ${img.name}: an edit needs the earlier images it is made from`);
    return out;
  }
  const style = img.style_of && img.model !== "krea-2-turbo" && img.model !== "flux-3-edit" ? (opts.style ?? undefined) : undefined;
  const cost = model.usd(style ? img : { ...img, style_of: undefined });
  if (!fits(backend, opts.jobId, opts.budgetUsd, cost, `image ${img.name}`, out.skipped)) return out;
  opts.onProgress?.(`image ${img.name} (${model.label})`);
  const seed = hashInt(`${img.name}:${img.prompt}`) % 1_000_000;
  const base = await orSkip(`image ${img.name}`, out.skipped, () =>
    ensureMedia(
      backend,
      model.endpoint,
      { ...imageInput(img, style ? `ref:${style.hash}` : null, seed, edits.map((e) => `ref:${e.hash}`)) },
      () => imageInput(img, style ? inputUrl(style) : null, seed, edits.map((e) => inputUrl(e))),
      { usd: cost, jobId: opts.jobId },
    ),
  );
  if (!base) return out;
  out.spentUsd += base.usd;
  const file = asJpeg(base.files[0]!);
  const entry: FilmImageFile & { hash: string } = { name: img.name, role: img.role, model: img.model, file, ...imageSize(file), palette: imagePalette(file), hash: base.hash };
  const derived = async (kind: "cutout" | "depth") => {
    const spec = kind === "cutout" ? CUTOUT : DEPTH;
    if (!fits(backend, opts.jobId, opts.budgetUsd, spec.usd, `${img.name} ${kind}`, out.skipped)) return null;
    opts.onProgress?.(`${img.name} ${kind}`);
    const extra = kind === "cutout" ? { model: "General Use (Heavy)", operating_resolution: "2048x2048", output_format: "png", refine_foreground: true } : {};
    const m = await orSkip(`${img.name} ${kind}`, out.skipped, () =>
      ensureMedia(backend, spec.endpoint, { image: `ref:${base.hash}`, ...extra }, () => ({ image_url: inputUrl(base), ...extra }), { usd: spec.usd, jobId: opts.jobId }),
    );
    if (!m) return null;
    out.spentUsd += m.usd;
    return asPng(m.files[0]!, kind === "depth");
  };
  if (img.cutout) entry.cutout = (await derived("cutout")) ?? undefined;
  if (img.depth) entry.depth = (await derived("depth")) ?? undefined;
  out.made = entry;
  return out;
}

/** Generates (or reuses) one sound effect within the film's budget. */
export async function produceSound(
  backend: MediaBackend,
  s: FilmSound,
  opts: { jobId: number; budgetUsd: number; onProgress?: (note: string) => void },
): Promise<ItemResult<FilmSoundFile>> {
  const out: ItemResult<FilmSoundFile> = { made: null, spentUsd: 0, skipped: [] };
  const cost = soundUsd(s);
  if (!fits(backend, opts.jobId, opts.budgetUsd, cost, `sound ${s.name}`, out.skipped)) return out;
  opts.onProgress?.(`sound ${s.name}`);
  const input = { text: s.prompt, duration_seconds: s.duration_sec, prompt_influence: 0.5, loop: s.loop, output_format: "mp3_44100_128" };
  const m = await orSkip(`sound ${s.name}`, out.skipped, () => ensureMedia(backend, SFX.endpoint, input, () => input, { usd: cost, jobId: opts.jobId }));
  if (!m) return out;
  out.spentUsd += m.usd;
  out.made = { name: s.name, file: m.files[0]!, durationSec: Math.round(audioSeconds(m.files[0]!) * 1000) / 1000, loop: s.loop };
  return out;
}

/**
 * Generates (or reuses) every image and sound of a list (a sample film's `treatment.json`), in order, within the
 * film's budget: an item that would take the film over it is skipped, as is one the service refuses.
 */
export async function produceFilmMedia(
  backend: MediaBackend,
  plan: Pick<FilmPlan, "images" | "sounds">,
  opts: { jobId: number; budgetUsd: number; onProgress?: (note: string) => void },
): Promise<FilmMedia> {
  const media: FilmMedia = { provider: backend.id, images: [], sounds: [], spentUsd: 0, jobSpentUsd: 0, skipped: [] };
  const generated = new Map<string, CachedMedia>();
  for (const img of plan.images) {
    const style = img.style_of ? (generated.get(img.style_of) ?? null) : null;
    const edits = (img.edit_of ?? []).flatMap((n) => generated.get(n) ?? []);
    const r = await produceImage(backend, img, { ...opts, style, edits });
    media.spentUsd += r.spentUsd;
    media.skipped.push(...r.skipped);
    if (!r.made) continue;
    const { hash, ...file } = r.made;
    const cached = cachedMedia(hash);
    if (cached) generated.set(img.name, cached);
    media.images.push(file);
  }
  for (const s of plan.sounds) {
    const r = await produceSound(backend, s, opts);
    media.spentUsd += r.spentUsd;
    media.skipped.push(...r.skipped);
    if (r.made) media.sounds.push(r.made);
  }
  media.spentUsd = Math.round(media.spentUsd * 10000) / 10000;
  media.jobSpentUsd = backend.paid ? spentForJob(opts.jobId) : 0;
  return media;
}

/** The files as the composition sees them, under assets/. */
export function filmAssetFiles(media: Pick<FilmMedia, "images">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const img of media.images) {
    out[`${img.name}.jpg`] = img.file;
    if (img.cutout) out[`${img.name}.cutout.png`] = img.cutout;
    if (img.depth) out[`${img.name}.depth.png`] = img.depth;
  }
  return out;
}

/** Decoded sound effects for the renderer: 48 kHz stereo 16-bit, by name. */
export function soundPcm(sounds: readonly FilmSoundFile[]): Record<string, { sampleRate: number; channels: 2; base64: string; loop: boolean }> {
  const out: Record<string, { sampleRate: number; channels: 2; base64: string; loop: boolean }> = {};
  for (const s of sounds) {
    const pcm = ffmpeg(["-i", s.file, "-ac", "2", "-ar", "48000", "-f", "s16le", "-"], "decode a sound");
    out[s.name] = { sampleRate: 48000, channels: 2, base64: pcm.toString("base64"), loop: s.loop };
  }
  return out;
}

/** A picture of the music for the production run: its spectrogram, 1600 px wide (time left to right). */
export function writeSpectrogram(track: string, out: string): void {
  mkdirSync(path.dirname(out), { recursive: true });
  ffmpeg(["-y", "-i", track, "-lavfi", "showspectrumpic=s=1600x480:legend=1:scale=log:fscale=log:color=intensity", out], "draw the music's spectrogram");
}
