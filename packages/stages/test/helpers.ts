import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FakeRunner, RecordingSchema, type AgentRunner, type FakeFault } from "@oe/runner";
import { PageLandingSchema, demoHarnesses, openTestDb, recordingsDir, repoRoot, setSetting, type DB } from "@oe/core";
import { readSiteDir } from "../src/landing/site-dir";
import { Scheduler } from "../src";

export * from "@oe/core";
export { FakeRunner };

/** A handwritten agent-style page from fixtures/pages/<name>: its landing metadata and its site/ files. */
export function pageFixture(name: string): { landing: import("@oe/core").PageLanding; files: Record<string, string> } {
  const dir = path.join(repoRoot(), "fixtures", "pages", name);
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

export interface PipelineOptions {
  recordings?: Partial<Record<"fake" | "fake-b", Record<string, string | string[]>>>;
  deployer?: import("../src").Deployer;
  edge?: import("../src").EdgeClient | null;
  faults?: Partial<Record<"fake" | "fake-b", FakeFault[]>>;
  speed?: number;
  now?: () => Date;
  recordingsDir?: string;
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
  const runsDir = mkdtempSync(path.join(os.tmpdir(), "oe-engine-"));
  setSetting(db, "harnessPriority", ["fake", "fake-b"]);
  setSetting(db, "harnesses", demoHarnesses(opts.speed ?? 0));
  const defaults = { scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", test_connection: "demo-test-connection", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit" };
  const make = (id: "fake" | "fake-b", model: string) =>
    new FakeRunner({
      id,
      recordingsDir: opts.recordingsDir ?? recordingsDir(),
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
    fetch: stubFetch,
    now: opts.now,
    heartbeatMs: 50,
    deployer: opts.deployer,
    edge: opts.edge,
  });
  await scheduler.detectAll();
  return { db, runners, scheduler, runsDir };
}
