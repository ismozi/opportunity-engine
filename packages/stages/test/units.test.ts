import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { ClaudeCodeRunner, CodexRunner, FakeRunner, resolvePlaceholders, type AgentRunner } from "@oe/runner";
import {
  DEFAULT_SETTINGS,
  RecordingSchemaCheck,
  ScoutOutputSchema,
  VerifyOutputSchema,
  createOpportunity,
  enqueueJob,
  getSettings,
  openTestDb,
  recordDetect,
  recordingsDir,
  repoRoot,
  setCooldown,
  setSetting,
  demoHarnesses,
  claimJob,
} from "./helpers";
import { HARNESS_SPECIFIC_TERMS, checkUrl, defaultPolicy, extractJson, extractPublishedDate, loadPrompt, renderPrompt, selectHarness } from "../src";

const PROMPTS = path.join(repoRoot(), "prompts");

describe("harness-neutral prompts (SPEC 4.4)", () => {
  const files = readdirSync(PROMPTS).filter((f) => f.endsWith(".md"));

  it.each(files)("%s names no specific tool or harness", (file) => {
    const text = readFileSync(path.join(PROMPTS, file), "utf8");
    for (const term of HARNESS_SPECIFIC_TERMS) expect(text, `found "${term}"`).not.toContain(term);
  });

  it.each(files)("%s ends with the output contract", (file) => {
    const text = readFileSync(path.join(PROMPTS, file), "utf8");
    expect(text).toMatch(/Write exactly one JSON file to `\{output_path\}` matching (this|the) schema/);
    expect(text.trimEnd().endsWith("{output_schema}")).toBe(true);
  });

  it("scout.md contains Appendix A and the pipeline override verbatim", () => {
    const spec = readFileSync(path.join(repoRoot(), "SPEC.md"), "utf8");
    const a = spec.indexOf("## Appendix A");
    const start = spec.indexOf("```\n", a) + 4;
    const research = spec.slice(start, spec.indexOf("\n```", start));
    const scout = readFileSync(path.join(PROMPTS, "scout.md"), "utf8");
    expect(scout).toContain(research);
    expect(scout).toContain("Write exactly one JSON file to `{output_path}` matching the schema below. Write nothing else to disk.");
  });

  it("versions prompts by content and only fills known placeholders", () => {
    const t = loadPrompt("scout", PROMPTS);
    expect(t.version).toMatch(/^scout@[0-9a-f]{12}$/);
    expect(renderPrompt('{today} {"a": 1} {unknown}', { today: "2026-09-30" })).toBe('2026-09-30 {"a": 1} {unknown}');
  });
});

describe("demo recordings are valid stage outputs", () => {
  it("scout and verify recordings parse with the zod schemas", () => {
    // Placeholders like {{today-35d}} are resolved at replay time, exactly as the fake adapter does.
    const load = (name: string) => resolvePlaceholders(RecordingSchemaCheck(path.join(recordingsDir(), name)), new Date());
    const scout = load("demo-scout.json");
    expect(ScoutOutputSchema.safeParse(scout.output).error?.issues ?? []).toEqual([]);
    const verify = load("demo-verify.json");
    for (const out of Object.values(verify.outputsByKey ?? {})) expect(VerifyOutputSchema.safeParse(out).error?.issues ?? []).toEqual([]);
    expect(ScoutOutputSchema.safeParse(load("demo-scout-invalid.json").output).success).toBe(false);
  });
});

describe("harness selection (SPEC 4.5)", () => {
  function setup(runners: AgentRunner[]) {
    const db = openTestDb();
    // Legacy routing remains parseable for historical settings; no current job invokes Verify.
    setSetting(db, "stageOverrides", { verify: { preferDifferentFromStage: "scout" } });
    setSetting(db, "harnessPriority", runners.map((r) => r.id));
    setSetting(db, "harnesses", { ...demoHarnesses(0), ...Object.fromEntries(runners.filter((r) => !["fake", "fake-b"].includes(r.id)).map((r) => [r.id, { ...demoHarnesses(0).fake!, definition: { id: r.id, adapter: "fake" as const } }])) });
    for (const r of runners) recordDetect(db, r.id, { installed: true, authenticated: true, billing: "api" });
    return { db, map: new Map(runners.map((r) => [r.id, r])) };
  }
  const fake = (id: string, extra: Partial<ConstructorParameters<typeof FakeRunner>[0]> = {}) => new FakeRunner({ id, recordingsDir: recordingsDir(), recordings: {}, ...extra });
  const verifyJob = (db: ReturnType<typeof openTestDb>, scoutHarness: string) => {
    const opp = createOpportunity(db, { title: `T${Math.random()}`, oneLiner: "x", mechanismFamily: "abandoned_tool", state: "DISCOVERED", scoutHarness }, { actor: { type: "system", name: "t" }, reason: "t" });
    return enqueueJob(db, { stage: "verify", idempotencyKey: `v${opp.id}`, opportunityId: opp.id }).job;
  };

  it("follows the priority order", () => {
    const { db, map } = setup([fake("fake"), fake("fake-b")]);
    const job = enqueueJob(db, { stage: "scout", idempotencyKey: "s" }).job;
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "run", harnessId: "fake" });
  });

  it("Verify prefers a different harness than Scout and waits while it is busy", () => {
    const { db, map } = setup([fake("fake"), fake("fake-b")]);
    const job = verifyJob(db, "fake");
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "run", harnessId: "fake-b", note: expect.stringContaining("Cross-model") });
    const other = enqueueJob(db, { stage: "scout", idempotencyKey: "busy" }).job;
    claimJob(db, other.id, "w", "fake-b");
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "wait" });
  });

  it("falls back to the Scout harness only when no other is available, and flags it", () => {
    const { db, map } = setup([fake("fake"), fake("fake-b")]);
    setCooldown(db, "fake-b", new Date(Date.now() + 3600_000).toISOString(), "quota", "limit");
    const sel = selectHarness(db, getSettings(db), verifyJob(db, "fake"), { runners: map });
    expect(sel).toMatchObject({ kind: "run", harnessId: "fake", note: expect.stringContaining("Flagged: no cross-model check") });
  });

  it("blocks with the earliest availability when every harness is cooling down", () => {
    const { db, map } = setup([fake("fake"), fake("fake-b")]);
    const soon = new Date(Date.now() + 5 * 60_000).toISOString();
    setCooldown(db, "fake", new Date(Date.now() + 3600_000).toISOString(), "quota", "limit");
    setCooldown(db, "fake-b", soon, "rate_limit", "429");
    const sel = selectHarness(db, getSettings(db), enqueueJob(db, { stage: "scout", idempotencyKey: "b" }).job, { runners: map });
    expect(sel).toMatchObject({ kind: "blocked", until: soon });
  });

  it("Build and Deploy refuse adapters that cannot enforce their policy (guardrail 9)", () => {
    const { db, map } = setup([fake("fake", { enforcesPolicy: false })]);
    const job = enqueueJob(db, { stage: "build", idempotencyKey: "build" }).job;
    const sel = selectHarness(db, getSettings(db), job, { runners: map });
    expect(sel).toMatchObject({ kind: "blocked", reason: expect.stringContaining("cannot enforce the build policy") });
    // Neither real adapter can enforce Build yet (shell sandbox mapping arrives in M5), so Build refuses them too.
    expect(new ClaudeCodeRunner().checkPolicy(defaultPolicy("build")).enforced).toBe(false);
    expect(new CodexRunner().checkPolicy(defaultPolicy("build")).enforced).toBe(false);
    expect(new ClaudeCodeRunner().checkPolicy(defaultPolicy("deploy")).enforced).toBe(false);
    expect(new CodexRunner().checkPolicy(defaultPolicy("deploy")).enforced).toBe(false);
    // Scout/Verify still run on a non-enforcing adapter (isolated workdir, no credentials).
    expect(selectHarness(db, getSettings(db), enqueueJob(db, { stage: "scout", idempotencyKey: "sc" }).job, { runners: map })).toMatchObject({ kind: "run" });
  });

  it("runs a pinned test-connection job even while its harness cools down", () => {
    const { db, map } = setup([fake("fake")]);
    setCooldown(db, "fake", new Date(Date.now() + 3600_000).toISOString(), "quota", "limit");
    const job = enqueueJob(db, { stage: "test_connection", idempotencyKey: "tc", pinnedHarness: "fake" }).job;
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "run", harnessId: "fake" });
  });

  it("runs a stage on the harness chosen for it, over the order and the Verify cross-check", () => {
    const { db, map } = setup([fake("fake"), fake("fake-b")]);
    setSetting(db, "stageOverrides", { scout: { harness: "fake-b" }, verify: { harness: "fake", preferDifferentFromStage: "scout" } });
    expect(selectHarness(db, getSettings(db), enqueueJob(db, { stage: "scout", idempotencyKey: "s" }).job, { runners: map })).toMatchObject({ kind: "run", harnessId: "fake-b" });
    const sel = selectHarness(db, getSettings(db), verifyJob(db, "fake"), { runners: map });
    expect(sel).toEqual({ kind: "run", harnessId: "fake" });
  });

  it("a chosen harness that is busy makes the job wait; unavailable, it blocks unless fallback is on", () => {
    const { db, map } = setup([fake("fake"), fake("fake-b")]);
    setSetting(db, "stageOverrides", { scout: { harness: "fake-b", fallback: false } });
    claimJob(db, enqueueJob(db, { stage: "pitch", idempotencyKey: "busy" }).job.id, "w", "fake-b");
    const job = enqueueJob(db, { stage: "scout", idempotencyKey: "s" }).job;
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "wait" });
    setCooldown(db, "fake-b", new Date(Date.now() + 3600_000).toISOString(), "quota", "limit");
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "blocked" });
    setSetting(db, "stageOverrides", { scout: { harness: "fake-b", fallback: true } });
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "run", harnessId: "fake" });
  });

  it("a harness's own concurrency overrides the per-harness default", () => {
    const { db, map } = setup([fake("fake")]);
    claimJob(db, enqueueJob(db, { stage: "scout", idempotencyKey: "one" }).job.id, "w", "fake");
    const job = enqueueJob(db, { stage: "scout", idempotencyKey: "two" }).job;
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "wait" });
    const s = getSettings(db);
    setSetting(db, "harnesses", { ...s.harnesses, fake: { ...s.harnesses.fake!, concurrency: 2 } });
    expect(selectHarness(db, getSettings(db), job, { runners: map })).toMatchObject({ kind: "run", harnessId: "fake" });
  });

  it("uses the SPEC defaults for stage limits", () => {
    expect(DEFAULT_SETTINGS.stageLimits.scout?.maxTurns).toBeGreaterThan(0);
  });
});

describe("source checks and output parsing", () => {
  it("extracts publication dates from common metadata", () => {
    expect(extractPublishedDate('<meta property="article:published_time" content="2026-09-01T10:00:00Z">')).toBe("2026-09-01");
    expect(extractPublishedDate('<meta content="2026-08-21" itemprop="datePublished">')).toBe("2026-08-21");
    expect(extractPublishedDate('<script type="application/ld+json">{"datePublished":"2026-07-04"}</script>')).toBe("2026-07-04");
    expect(extractPublishedDate('<time datetime="2026-06-30T08:00">June 30</time>')).toBe("2026-06-30");
    expect(extractPublishedDate("<p>no dates</p>")).toBeUndefined();
  });

  it("reports status, final URL, page date and DNS errors", async () => {
    const stub = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("nxdomain")) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND nxdomain.example" } });
      return new Response('<meta name="date" content="2026-09-10">', { status: url.includes("gone") ? 404 : 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    expect(await checkUrl("https://ok.example/a", { fetch: stub })).toMatchObject({ status: 200, pagePublishedAt: "2026-09-10" });
    expect(await checkUrl("https://ok.example/gone", { fetch: stub })).toMatchObject({ status: 404 });
    expect(await checkUrl("https://nxdomain.example/", { fetch: stub })).toMatchObject({ error: expect.stringContaining("ENOTFOUND") });
    expect(await checkUrl("ftp://x.example/", { fetch: stub })).toMatchObject({ error: expect.stringContaining("invalid url") });
  });

  it("recovers JSON printed in a final message instead of written to disk", () => {
    expect(extractJson('Here it is:\n```json\n{"ok": true}\n```')).toEqual({ ok: true });
    expect(extractJson('Result {"ok": true} done')).toEqual({ ok: true });
    expect(extractJson("no json")).toBeUndefined();
  });
});
