import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FakeRunner, RecordingSchema, type AgentRunner, type FakeFault } from "@oe/runner";
import { PageLandingSchema, demoHarnesses, getSettings, lintPageText, openTestDb, recordingsDir, repoRoot, setSetting, type DB } from "@oe/core";
import { readSiteDir } from "../src/landing/site-dir";
import { CHECKS_VERSION, Scheduler, staticPageErrors, staticVideoErrors, type PageCheckInput, type PageCheckReport, type RenderVideoInput, type VideoReport } from "../src";

export * from "@oe/core";
export { FakeRunner };

/** A handwritten agent-style page from fixtures/landing/<name>: its landing metadata and its site/ files. */
export function pageFixture(name: string): { landing: import("@oe/core").PageLanding; files: Record<string, string> } {
  const dir = path.join(repoRoot(), "fixtures", "landing", name);
  const { files, errors } = readSiteDir(path.join(dir, "site"));
  if (errors.length) throw new Error(`fixture ${name}: ${errors.join("; ")}`);
  return { landing: PageLandingSchema.parse(JSON.parse(readFileSync(path.join(dir, "landing.json"), "utf8"))), files };
}

/**
 * A page that must fail the code checks: fixtures/pages-bad/<name>.json patches a good sample (find/replace edits,
 * added files) and names the checks that must fail.
 */
export function badPageFixture(name: string): { landing: import("@oe/core").PageLanding; files: Record<string, string>; why: string; expect: string[] } {
  const spec = JSON.parse(readFileSync(path.join(repoRoot(), "fixtures", "pages-bad", `${name}.json`), "utf8")) as {
    base: string;
    why: string;
    expect: string[];
    edits?: Array<{ file: string; find: string; replace: string }>;
    add?: Record<string, string>;
  };
  const { landing, files } = pageFixture(spec.base);
  for (const e of spec.edits ?? []) {
    if (!files[e.file]?.includes(e.find)) throw new Error(`fixture ${name}: "${e.find.slice(0, 40)}" not found in ${e.file}`);
    files[e.file] = files[e.file]!.replace(e.find, e.replace);
  }
  return { landing, files: { ...files, ...(spec.add ?? {}) }, why: spec.why, expect: spec.expect };
}

export function RecordingSchemaCheck(file: string) {
  return RecordingSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/** Stub fetch for source checks: every URL exists (200, dated HTML) unless it contains "/gone/". No network. */
export const stubFetch = (async (input: string | URL | Request) => {
  const url = String(input);
  return new Response('<html><head><meta property="article:published_time" content="2026-09-01"></head></html>', {
    status: url.includes("/gone/") ? 404 : 200,
    headers: { "content-type": "text/html" },
  });
}) as typeof fetch;

/**
 * Tests' stand-in for the code checks: the static file checks and the lint on the page's text, without a browser
 * (a full browser check takes seconds per page). The real checks have their own tests (checks.test.ts, page.test.ts)
 * and run wherever a test passes `realChecks: true`.
 */
export async function quickCheckPage(input: PageCheckInput): Promise<PageCheckReport> {
  const statics = staticPageErrors(input.files, input.landing);
  const text = (input.files["index.html"] ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const lint = lintPageText(text, input.landing, input.trademarks);
  const errors = [...statics.errors, ...lint.errors];
  const warnings = [...statics.warnings, ...lint.warnings];
  return {
    version: CHECKS_VERSION,
    ranAt: new Date().toISOString(),
    errors,
    warnings,
    items: [
      ...errors.map((e) => ({ id: "quick", label: "Quick checks (tests)", status: "fail" as const, detail: e })),
      ...(errors.length ? [] : [{ id: "quick", label: "Quick checks (tests)", status: "pass" as const, detail: "static checks and lint, no browser" }]),
    ],
    visibleText: text,
  };
}

/**
 * Tests' stand-in for the video renderer: the static file checks and the lint on the composition's text, no browser
 * and no ffmpeg (a real render takes most of a minute). It reports a file name but writes nothing. The real renderer
 * has its own tests (video.test.ts) and runs wherever a test passes `realVideo: true`.
 */
export async function quickRenderVideo(input: RenderVideoInput): Promise<VideoReport> {
  const errors = staticVideoErrors(input.files, input.fonts);
  const text = (input.files["index.html"] ?? "").replace(/<[^>]+>/g, " ").replace(/&[a-z0-9#]+;/gi, " ").replace(/\s+/g, " ").trim();
  errors.push(...lintPageText(text, input.landing, input.trademarks).errors.filter((e) => e.startsWith("page:")));
  const ok = !errors.length && !!input.name;
  return {
    ranAt: new Date().toISOString(),
    errors,
    warnings: [],
    durationSec: input.durationSec ?? null,
    frames: 0,
    audio: null,
    visibleText: text,
    renderMs: 0,
    ...(ok ? { file: `${input.name}.mp4`, poster: `${input.name}.jpg` } : {}),
  };
}

export interface PipelineOptions {
  fetch?: typeof fetch;
  /** Render videos for real (slow) instead of the quick stand-in. */
  realVideo?: boolean;
  /** Run the real browser checks on pages (slow) instead of the quick stand-in. */
  realChecks?: boolean;
  recordings?: Partial<Record<"fake" | "fake-b", Record<string, string | string[]>>>;
  deployer?: import("../src").Deployer;
  edge?: import("../src").EdgeClient | null;
  faults?: Partial<Record<"fake" | "fake-b", FakeFault[]>>;
  speed?: number;
  now?: () => Date;
  recordingsDir?: string;
  /**
   * A Film brief job before each Video job (`settings.videoStudio.brief`, on by default in the product). Off unless
   * asked: most film tests are about the build session and queue its job directly.
   */
  filmBrief?: boolean;
}

export interface Pipeline {
  db: DB;
  runners: Map<string, AgentRunner>;
  scheduler: Scheduler;
  runsDir: string;
}

/** A pipeline on two fake harnesses (priority fake → fake-b), with a fresh in-memory DB. */
export async function pipeline(opts: PipelineOptions = {}): Promise<Pipeline> {
  const db = openTestDb();
  const runsDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "oe-engine-")));
  setSetting(db, "harnessPriority", ["fake", "fake-b"]);
  setSetting(db, "harnesses", demoHarnesses(opts.speed ?? 0));
  // Films never reach a paid service in tests, whatever keys the shell has: a test that wants media sets "fake".
  setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "off" });
  setSetting(db, "videoMedia", { ...getSettings(db).videoMedia, provider: "off" });
  setSetting(db, "videoStudio", { ...getSettings(db).videoStudio, brief: opts.filmBrief ?? false });
  const defaults = { scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", film_brief: "demo-film-brief", video: "demo-video", video_edit: "demo-video", test_connection: "demo-test-connection", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit" };
  const make = (id: "fake" | "fake-b", model: string) =>
    new FakeRunner({
      id,
      recordingsDir: opts.recordingsDir ?? recordingsDir(),
      siteBase: recordingsDir(),
      recordings: opts.recordings?.[id] ?? defaults,
      speed: opts.speed ?? 0,
      faults: opts.faults?.[id],
      model,
      billing: "api",
    });
  const runners = new Map<string, AgentRunner>([
    ["fake", make("fake", "fake-model-a")],
    ["fake-b", make("fake-b", "fake-model-b")],
  ]);
  const scheduler = new Scheduler({
    db,
    runners,
    runsDir,
    workerId: "test-worker",
    fetch: opts.fetch ?? stubFetch,
    now: opts.now,
    heartbeatMs: 50,
    deployer: opts.deployer,
    edge: opts.edge,
    checkPage: opts.realChecks ? undefined : quickCheckPage,
    renderVideo: opts.realVideo ? undefined : quickRenderVideo,
  });
  await scheduler.detectAll();
  return { db, runners, scheduler, runsDir };
}
