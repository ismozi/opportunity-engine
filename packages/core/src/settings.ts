import { eq } from "drizzle-orm";
import { z } from "zod";
import type { HarnessDefinition } from "@oe/runner";
import { CLAUDE_CODE_ERROR_PATTERNS, CODEX_ERROR_PATTERNS, OPENCODE_ERROR_PATTERNS } from "@oe/runner";
import { nowIso, type Tx } from "./db/client";
import { settings as settingsTable } from "./db/schema";

const ErrorPatternSchema = z.object({
  kind: z.enum(["quota", "rate_limit", "auth", "timeout", "crash", "unknown"]),
  pattern: z.string().min(1),
  flags: z.string().optional(),
});

const FakeFaultSchema = z.object({
  stage: z.string().optional(),
  afterEvents: z.number().int().min(0),
  kind: z.enum(["quota", "rate_limit", "auth", "timeout", "crash", "unknown"]),
  raw: z.string(),
  retryAt: z.string().optional(),
  code: z.enum(["max_turns", "max_budget", "aborted", "spawn_failed"]).optional(),
  times: z.number().int().positive().optional(),
});

export const HarnessDefinitionSchema = z.object({
  id: z.string().min(1),
  adapter: z.enum(["claude-code", "codex", "opencode", "fake"]),
  label: z.string().optional(),
  command: z.string().optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
  advisor: z.string().optional(),
  reasoningEffort: z.string().optional(),
  errorPatterns: z.array(ErrorPatternSchema).optional(),
  harnessEnv: z.array(z.string()).optional(),
  extraArgs: z.array(z.string()).optional(),
  claude: z.object({
    configDir: z.string().min(1).refine((v) => v.startsWith("/"), "use an absolute Claude profile path"),
    proxyEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "use an environment variable name, not a proxy URL").optional(),
  }).optional(),
  opencode: z.object({ provider: z.string().optional(), websearch: z.string().optional() }).optional(),
  fake: z
    .object({
      recordings: z.record(z.string(), z.union([z.string(), z.array(z.string())])),
      speed: z.number().min(0).optional(),
      faults: z.array(FakeFaultSchema).optional(),
      enforcesPolicy: z.boolean().optional(),
      billing: z.enum(["subscription", "api", "unknown"]).optional(),
      model: z.string().optional(),
    })
    .optional(),
}) satisfies z.ZodType<HarnessDefinition>;

export const HarnessSettingsSchema = z.object({
  enabled: z.boolean(),
  definition: HarnessDefinitionSchema,
  /** "auto" uses what detect() reports (claude.ai / ChatGPT login = subscription). */
  billing: z.enum(["auto", "subscription", "api"]),
  /**
   * Optional daily caps. There is no run or time cap: a subscription harness is limited by its own quota, and its
   * quota/rate-limit errors put it in a cooldown (`defaultCooldownMin`, `rateLimitCooldownMin`).
   */
  caps: z.object({
    /** Real USD per day (API billing). Unset = no per-harness USD cap. */
    usdPerDay: z.number().positive().optional(),
    tokensPerDay: z.number().int().positive().optional(),
  }),
  /** Cooldown when a quota/rate-limit error gives no reset time. */
  defaultCooldownMin: z.number().positive(),
  /** Short cooldown for plain rate limits (429/overloaded). */
  rateLimitCooldownMin: z.number().positive(),
  /** Per-stage model / reasoning / advisor overrides, e.g. {"video": {"model": "claude-haiku-5-5", "advisor": "opus"}}. */
  stageModels: z
    .record(z.string(), z.object({ model: z.string().optional(), effort: z.string().optional(), advisor: z.string().optional() }))
    .optional(),
  /** Jobs this harness may run at once. Unset = `worker.perHarnessConcurrency`. */
  concurrency: z.number().int().positive().max(20).optional(),
});
export type HarnessSettings = z.infer<typeof HarnessSettingsSchema>;

const StageLimitSchema = z.object({
  maxTurns: z.number().int().positive(),
  /** Unset = no time limit (the run still stops at max turns / max USD). */
  timeoutSec: z.number().int().positive().optional(),
  maxUsd: z.number().positive().optional(),
});

export const SettingsSchema = z.object({
  harnessPriority: z.array(z.string()),
  stageOverrides: z.record(
    z.string(),
    z.object({
      /**
       * The harness that runs this stage, chosen on the Harnesses page. Takes precedence over `priority` and the
       * cross-check below. With `fallback`, the stage moves on to the global order when it is unavailable;
       * without, the job waits for it.
       */
      harness: z.string().optional(),
      fallback: z.boolean().optional(),
      priority: z.array(z.string()).optional(),
      /** Prefer a harness other than the one that ran this stage on the same opportunity (Verify → "scout"). */
      preferDifferentFromStage: z.string().optional(),
    }),
  ),
  harnesses: z.record(z.string(), HarnessSettingsSchema),
  spendCaps: z.object({ perRunUsd: z.number().positive(), perDayUsd: z.number().positive(), perMonthUsd: z.number().positive() }),
  /** Count harness-reported (notional) USD of subscription harnesses toward spend caps. Default off (SPEC 4.6). */
  applyUsdCapsToSubscription: z.boolean(),
  adBudgetMonthlyUsd: z.number().min(0),
  maxConcurrentTests: z.number().int().positive(),
  testThresholds: z.object({
    minVisitors: z.number().int().positive(),
    promisingSignupRate: z.number().min(0).max(1),
    promisingPreorders: z.number().int().positive(),
    killSignupRate: z.number().min(0).max(1),
    killAfterVisitors: z.number().int().positive(),
  }),
  scoutSchedule: z.object({ enabled: z.boolean(), intervalDays: z.number().int().positive() }),
  killList: z.array(z.string()),
  stageLimits: z.record(z.string(), StageLimitSchema),
  evidence: z.object({ minSources: z.number().int().positive(), maxAgeDays: z.number().int().positive() }),
  dedupeThreshold: z.number().min(0).max(1),
  worker: z.object({
    /** Jobs the worker runs at once, across every harness. */
    concurrency: z.number().int().positive().max(20),
    /** Default jobs at once on one harness (a harness's own `concurrency` overrides it). */
    perHarnessConcurrency: z.number().int().positive().max(20),
    maxFailures: z.number().int().positive(),
  }),
  notifications: z.object({ desktop: z.boolean() }),
  killSwitch: z.object({ engaged: z.boolean(), at: z.string().nullable(), reason: z.string() }),
  /** "Needs you" items dismissed on the Pipeline page (their ids; an item that goes away and comes back shows again). */
  dismissedAttention: z.array(z.string().max(200)).max(500),
  /**
   * Who is asking for consent and sending email (CASL: name + mailing address + a contact method must appear on
   * every consent request). Shown on every landing page and privacy page. Publishing is blocked until filled in.
   */
  operator: z.object({
    name: z.string(),
    email: z.string(),
    mailingAddress: z.string(),
    /** Optional public brand shown instead of the name in headers ("Made by …"). */
    brand: z.string(),
  }),
  /** Where approved landing pages go: Cloudflare Pages (real) or this machine (served by the dashboard). */
  publish: z.object({ target: z.enum(["cloudflare", "local"]) }),
  /**
   * Third-party names that must never appear in a product name or a pages.dev subdomain (guardrail 5:
   * nominative use only). Competitor names of the opportunity are added automatically.
   */
  trademarks: z.array(z.string()),
  /**
   * Reels-first: video makes a film after Verify passes; Concept follows the page made after human validation.
   * pitch and verifyToConcept are retained only to read older settings; neither can bypass reel validation.
   * conceptToAssets controls the existing Concept → Assets chain.
   */
  autoChain: z.object({ pitch: z.enum(["judged", "survivors", "off"]), verifyToConcept: z.boolean(), conceptToAssets: z.boolean(), video: z.boolean() }),
  edgeSyncIntervalSec: z.number().int().min(10),
  /**
   * Pitch films' music: a music model generates each film's track from the agent's brief, and the picture syncs to
   * it (packages/stages/src/video/music.ts). "fal" is Google's Lyria 3 Pro on fal.ai (FAL_KEY, $0.08 a track);
   * "elevenlabs" needs ELEVENLABS_API_KEY in .env (a paid plan); without the key, with "off",
   * or once `maxPerDay` tracks were generated today, films are scored with the synth kit as before. "fake" is a
   * local synthetic track (tests, demo; no API call).
   */
  videoMusic: z.object({
    provider: z.enum(["fal", "elevenlabs", "fake", "off"]),
    model: z.string().min(1),
    maxPerDay: z.number().int().min(0),
    /** What a minute of ElevenLabs music costs on your plan: counted in the film's budget (fal uses its list price). */
    usdPerMinute: z.number().min(0).max(5),
  }),
  /**
   * Pitch films' generated media (packages/stages/src/video/media.ts): images (Krea 2 and helpers on fal.ai) and sound
   * effects. "fal" needs FAL_KEY in .env; "fake" makes local stand-ins (tests, demo; no API call); "off" leaves films
   * to code and the synth kit. `budgetUsd` is the hard cap per film for everything generated for it, music included
   * (never above $0.20); `maxUsdPerDay` stops all generation for the rest of the day.
   */
  videoMedia: z.object({
    provider: z.enum(["fal", "fake", "off"]),
    budgetUsd: z.number().min(0).max(0.2),
    maxUsdPerDay: z.number().min(0).max(100),
  }),
  /**
   * Pitch films' studio (packages/stages/src/video/studio.ts): the agent renders its film whenever it wants to look at
   * it (`./film render`) and refines it until it is done. `maxRenders` caps the full renders one film may ask for
   * (each takes a minute or more of the machine); the pipeline's final render doesn't count. `brief`: a Film brief job
   * (stage `film_brief`) finds the film first and the Video job builds it, so the two can run on different models;
   * off, the Video job finds and builds the film in one session.
   */
  videoStudio: z.object({ maxRenders: z.number().int().min(1).max(30), brief: z.boolean() }),
  /**
   * Alert when Verify looks miscalibrated: over its last `window` judgments on one harness + model, it killed more
   * than `maxKillRate` of them (once at least `minSample` were judged). Evidence-rule kills don't count: they are facts.
   */
  verifyCalibration: z.object({ window: z.number().int().min(5), minSample: z.number().int().min(3), maxKillRate: z.number().min(0).max(1) }),
  /** Overall score (1–5, from Verify's corrected scores) an opportunity needs to be verified; below it, it's killed. */
  verifyBar: z.number().min(1).max(5),
});
export type Settings = z.infer<typeof SettingsSchema>;
export type SettingsKey = keyof Settings;

const defaultHarness = (definition: HarnessDefinition, extra: Partial<HarnessSettings> = {}): HarnessSettings => ({
  enabled: true,
  definition,
  billing: "auto",
  caps: {},
  defaultCooldownMin: 60,
  rateLimitCooldownMin: 5,
  ...extra,
});

export const DEFAULT_SETTINGS: Settings = {
  harnessPriority: ["claude-code", "codex", "opencode-go", "gemini-cli"],
  stageOverrides: {},
  harnesses: {
    "claude-code": defaultHarness({ id: "claude-code", adapter: "claude-code", label: "Claude Code", errorPatterns: CLAUDE_CODE_ERROR_PATTERNS }),
    codex: defaultHarness({ id: "codex", adapter: "codex", label: "Codex", errorPatterns: CODEX_ERROR_PATTERNS }),
    "opencode-go": defaultHarness({
      id: "opencode-go",
      adapter: "opencode",
      label: "OpenCode Go",
      model: "opencode-go/space-bunny-free",
      opencode: { provider: "opencode-go" },
      errorPatterns: OPENCODE_ERROR_PATTERNS,
    }),
  },
  spendCaps: { perRunUsd: 2, perDayUsd: 10, perMonthUsd: 60 },
  applyUsdCapsToSubscription: false,
  adBudgetMonthlyUsd: 0,
  maxConcurrentTests: 3,
  testThresholds: { minVisitors: 100, promisingSignupRate: 0.1, promisingPreorders: 5, killSignupRate: 0.03, killAfterVisitors: 150 },
  scoutSchedule: { enabled: false, intervalDays: 7 },
  killList: ["Weebly migration"],
  stageLimits: {
    scout: { maxTurns: 150, timeoutSec: 40 * 60, maxUsd: 2 },
    idea_chat: { maxTurns: 12, timeoutSec: 300, maxUsd: 0.5 },
    test_connection: { maxTurns: 4, timeoutSec: 180, maxUsd: 0.1 },
    concept: { maxTurns: 60, timeoutSec: 20 * 60, maxUsd: 1 },
    assets: { maxTurns: 60, timeoutSec: 20 * 60, maxUsd: 1 },
    design: { maxTurns: 20, timeoutSec: 10 * 60, maxUsd: 0.5 },
    pitch: { maxTurns: 20, timeoutSec: 10 * 60, maxUsd: 0.5 },
    audit: { maxTurns: 30, timeoutSec: 10 * 60, maxUsd: 0.5 },
    // One session makes the whole film (finding it, generating media, rendering and refining it): many turns, no time
    // limit (a run planned for over 15 minutes before writing a film on 2026-10-09).
    video: { maxTurns: 300, maxUsd: 6 },
    video_edit: { maxTurns: 300, maxUsd: 6 },
    // The film's creative call (no studio, no render): reads the page and writes the brief.
    film_brief: { maxTurns: 40, timeoutSec: 20 * 60, maxUsd: 1.5 },
  },
  evidence: { minSources: 2, maxAgeDays: 90 },
  dedupeThreshold: 0.6,
  worker: { concurrency: 2, perHarnessConcurrency: 1, maxFailures: 3 },
  notifications: { desktop: true },
  killSwitch: { engaged: false, at: null, reason: "" },
  dismissedAttention: [],
  operator: { name: "", email: "", mailingAddress: "", brand: "" },
  publish: { target: "cloudflare" },
  trademarks: ["Garmin", "BaseCamp", "Apple", "macOS", "Weebly", "Google", "Microsoft", "Amazon", "Reddit"],
  autoChain: { pitch: "off", verifyToConcept: false, conceptToAssets: true, video: true },
  edgeSyncIntervalSec: 60,
  videoMusic: { provider: "elevenlabs", model: "music_v2_5", maxPerDay: 10, usdPerMinute: 0.15 },
  videoMedia: { provider: "fal", budgetUsd: 0.2, maxUsdPerDay: 3 },
  videoStudio: { maxRenders: 10, brief: true },
  verifyCalibration: { window: 20, minSample: 10, maxKillRate: 0.9 },
  verifyBar: 3,
};

/** Two fake harnesses replaying demo recordings (`pnpm dev:demo`, `pnpm demo:m1`). */
export function demoHarnesses(speed = 1): Record<string, HarnessSettings> {
  const recordings = {
    idea_chat: "demo-idea-chat",
    scout: "demo-scout",
    verify: "demo-verify",
    pitch: "demo-pitch",
    video: "demo-video",
    video_edit: "demo-video",
    film_brief: "demo-film-brief",
    concept: "demo-concept",
    assets: "demo-assets",
    design: "demo-design",
    audit: "demo-audit",
    test_connection: "demo-test-connection",
  };
  return {
    fake: defaultHarness({ id: "fake", adapter: "fake", label: "Fake A (demo)", fake: { recordings, speed, billing: "api", model: "fake-model-a" } }),
    "fake-b": defaultHarness({ id: "fake-b", adapter: "fake", label: "Fake B (demo)", fake: { recordings, speed, billing: "api", model: "fake-model-b" } }),
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep merge where stored values win; arrays are replaced, not merged. */
export function deepMerge<T>(base: T, over: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(over)) return (over === undefined ? base : over) as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in base ? deepMerge((base as Record<string, unknown>)[k], v) : v;
  return out as T;
}

export function getSettings(db: Tx): Settings {
  const rows = db.select().from(settingsTable).all();
  const stored: Record<string, unknown> = {};
  for (const r of rows) stored[r.key] = r.value;
  const merged = deepMerge(DEFAULT_SETTINGS, stored);
  // Harness entries added by the user merge onto a full default harness shape.
  for (const [id, h] of Object.entries(merged.harnesses)) {
    merged.harnesses[id] = deepMerge(defaultHarness({ id, adapter: h.definition?.adapter ?? "fake" }), h);
  }
  const parsed = SettingsSchema.safeParse(merged);
  if (parsed.success) return parsed.data;
  // Never let one bad stored value take the whole system down: fall back per key.
  const safe = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS) as SettingsKey[]) {
    const single = SettingsSchema.shape[key].safeParse((merged as Record<string, unknown>)[key]);
    if (single.success) safe[key] = single.data;
  }
  return safe as Settings;
}

export function setSetting<K extends SettingsKey>(db: Tx, key: K, value: Settings[K]): void {
  const parsed = SettingsSchema.shape[key].parse(value);
  const updatedAt = nowIso();
  db.insert(settingsTable)
    .values({ key, value: parsed, updatedAt })
    .onConflictDoUpdate({ target: settingsTable.key, set: { value: parsed, updatedAt } })
    .run();
}

export function hasStoredSetting(db: Tx, key: SettingsKey): boolean {
  return db.select({ key: settingsTable.key }).from(settingsTable).where(eq(settingsTable.key, key)).get() !== undefined;
}

export function updateHarnessSettings(db: Tx, id: string, patch: Partial<HarnessSettings>): void {
  const s = getSettings(db);
  const current = s.harnesses[id];
  if (!current) throw new Error(`unknown harness ${id}`);
  setSetting(db, "harnesses", { ...s.harnesses, [id]: deepMerge(current, patch) });
}

export function setKillSwitch(db: Tx, engaged: boolean, reason = ""): void {
  setSetting(db, "killSwitch", { engaged, at: engaged ? nowIso() : null, reason });
}

/** Jobs a harness may run at once: its own limit, else the worker default. */
export function harnessConcurrency(s: Settings, id: string): number {
  return s.harnesses[id]?.concurrency ?? s.worker.perHarnessConcurrency;
}

/**
 * The order of harnesses a stage tries: the harness chosen for it (alone, or first with the rest of the global
 * order as fallback), else its own priority list, else the global order.
 */
export function stageHarnessOrder(s: Settings, stage: string): string[] {
  const o = s.stageOverrides[stage];
  if (o?.harness) return o.fallback ? [o.harness, ...s.harnessPriority.filter((id) => id !== o.harness)] : [o.harness];
  return o?.priority ?? s.harnessPriority;
}

/** Stages whose harness can be chosen (agent stages; `publish` runs no agent, connection tests are pinned). */
export const ROUTABLE_STAGES = ["scout", "pitch", "film_brief", "video", "video_edit", "concept", "assets", "design", "audit"] as const;

/** Model, reasoning level and advisor for a stage on a harness: per-stage override, else the harness default. */
export function modelFor(h: HarnessSettings | undefined, stage: string): { model?: string; effort?: string; advisor?: string } {
  const o = h?.stageModels?.[stage];
  return {
    model: o?.model || h?.definition.model || undefined,
    effort: o?.effort || h?.definition.effort || h?.definition.reasoningEffort || undefined,
    advisor: o?.advisor || h?.definition.advisor || undefined,
  };
}
