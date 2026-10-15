import { beforeEach, describe, expect, it } from "vitest";
import {
  constraintRows,
  CandidateSchema,
  DEFAULT_SETTINGS,
  ScoutOutputSchema,
  VerifyOutputSchema,
  appendEvent,
  applyEvidenceRule,
  checkGlobalSpend,
  checkHarnessCaps,
  configureRedaction,
  createOpportunity,
  enqueueJob,
  familyCoverage,
  findDuplicate,
  nearest,
  stripBrand,
  getSettings,
  harnessStatus,
  jsonSchemaFor,
  listEvents,
  matchKillList,
  normalizeFamily,
  openTestDb,
  overallScore,
  scoreLabel,
  recordDetect,
  runUsdLimit,
  schema,
  seedOpportunity,
  setCooldown,
  setSetting,
  sourcesFor,
  transitionsFor,
  updateHarnessSettings,
  usageToday,
  type DB,
} from "../src";
import { daysAgo, makeCandidate, makeScoutOutput } from "../src/testing";

let db: DB;
beforeEach(() => {
  db = openTestDb();
});

describe("evidence rule (≥2 verified sources dated within 90 days)", () => {
  const today = "2026-09-30";
  const good = (url: string, date: string) => ({ url, origin: "scout", agentExists: true, agentSupportsClaim: true, agentPublishedAt: date, httpStatus: 200 });

  it("passes with two verified recent sources", () => {
    const r = applyEvidenceRule([good("https://a.example/1", "2026-09-01"), good("https://b.example/2", "2026-07-02")], today, DEFAULT_SETTINGS.evidence);
    expect(r).toMatchObject({ pass: true, count: 2 });
  });

  it("counts exactly 90 days but not 91", () => {
    expect(applyEvidenceRule([good("https://a.example", "2026-07-02")], today, { minSources: 1, maxAgeDays: 90 }).pass).toBe(true); // 90 days
    const r = applyEvidenceRule([good("https://a.example", "2026-07-01")], today, { minSources: 1, maxAgeDays: 90 }); // 91 days
    expect(r.pass).toBe(false);
    expect(r.verdicts[0]!.reason).toMatch(/91 days ago/);
  });

  it("rejects 404s, pages that don't support the claim, missing and future dates, and duplicate URLs", () => {
    const r = applyEvidenceRule(
      [
        { ...good("https://gone.example", "2026-09-01"), httpStatus: 404 },
        { ...good("https://c.example", "2026-09-01"), agentSupportsClaim: false },
        { ...good("https://d.example", "2026-09-01"), agentPublishedAt: null },
        good("https://e.example", "2026-12-01"),
        good("https://f.example/x?utm_source=a", "2026-09-10"),
        good("https://f.example/x", "2026-09-10"),
        { ...good("https://blocked.example", "2026-09-10"), httpStatus: 403 }, // bot-blocked is inconclusive, agent decides
      ],
      today,
      DEFAULT_SETTINGS.evidence,
    );
    expect(r.verdicts.map((v) => v.counted)).toEqual([false, false, false, false, true, false, true]);
    expect(r.verdicts[0]!.reason).toMatch(/HTTP 404/);
    expect(r.verdicts[3]!.reason).toMatch(/future/);
    expect(r.verdicts[5]!.reason).toMatch(/duplicate/);
    expect(r).toMatchObject({ pass: true, count: 2 });
  });

  it("produces a kill reason when it fails", () => {
    const r = applyEvidenceRule([good("https://a.example", "2026-09-01")], today, DEFAULT_SETTINGS.evidence);
    expect(r.killReason).toBe("Evidence rule: 1 verified source dated within 90 days (need 2).");
  });
});

describe("dedupe and kill list", () => {
  const existing = [
    { title: "Native Apple Silicon replacement for Garmin BaseCamp on Mac", oneLiner: "Import a BaseCamp library on Apple Silicon", mechanismFamily: "abandoned_tool" },
    { title: "Invoice OCR for Quebec contractors", oneLiner: "Read French invoices", mechanismFamily: "cost_collapse" },
  ];

  it("flags a rephrased duplicate", () => {
    const dup = findDuplicate({ title: "Garmin BaseCamp replacement for Apple Silicon Macs", oneLiner: "Import BaseCamp libraries natively", mechanismFamily: "abandoned_tool" }, existing, 0.6);
    expect(dup?.match.title).toMatch(/BaseCamp/);
  });

  it("does not flag an unrelated idea", () => {
    expect(findDuplicate({ title: "Subtitle translator for indie game mods", oneLiner: "Translate mod text", mechanismFamily: "language_format_barrier" }, existing, 0.6)).toBeUndefined();
  });

  it("compares descriptions, not the made-up product names in front of them", () => {
    expect(stripBrand("Beacon - personal shutdown radar for the connected things you own")).toBe("personal shutdown radar for the connected things you own");
    expect(stripBrand("SecondWind — consumer rescue for orphaned, cloud-killed smart-home devices")).toBe("consumer rescue for orphaned, cloud-killed smart-home devices");
    expect(stripBrand("ScanCheck: rebuttal kit for AI-scanner rental-car damage bills")).toBe("rebuttal kit for AI-scanner rental-car damage bills");
    expect(stripBrand("Public Charge Readiness - green-card risk check")).toBe("Public Charge Readiness - green-card risk check"); // three words: a description, not a brand
    expect(stripBrand("Tone")).toBe("Tone");
  });

  it("ranks a rephrased duplicate first among real neighbours, by the words that are rare", () => {
    // Titles and one-liners from real runs (2026-10-06/07): the same smart-device shutdown idea under three names.
    const pool = [
      { id: 1, title: "Beacon - personal shutdown radar for the connected things you own", oneLiner: "Photograph or import the smart devices, gadgets and subscriptions in your home; Beacon matches them against a ledger of vendor shutdowns." },
      { id: 2, title: "Greenwash Sentinel", oneLiner: "A consumer app and browser extension that scans product pages and on-pack eco claims and flags banned ones." },
      { id: 3, title: "RMD Sentinel", oneLiner: "A retirement-distribution guard that watches every IRA and 401(k) and computes each required distribution." },
      { id: 4, title: "Ember — patient-owned IVF/IUI treatment companion", oneLiner: "An app that pulls a fertility patient's scattered cycle record into one timeline." },
    ];
    const target = { title: "SecondWind — consumer rescue for orphaned, cloud-killed smart-home devices", oneLiner: "An app that inventories the smart devices in your home, tells you which ones will die when their maker turns off the cloud." };
    const ranked = nearest(target, pool, 3);
    expect(ranked[0]!.item.id).toBe(1);
    expect(ranked.length).toBeLessThanOrEqual(3);
    expect(nearest({ title: "", oneLiner: "" }, pool, 3)).toEqual([]);
  });

  it("matches the kill list across word forms", () => {
    expect(matchKillList({ title: "Migrate Weebly sites to static hosting", oneLiner: "one-click export" }, ["Weebly migration"])).toBe("Weebly migration");
    expect(matchKillList({ title: "Weebly theme marketplace", oneLiner: "themes" }, ["Weebly migration"])).toBeUndefined();
  });
});

describe("schemas", () => {
  it("accepts a valid Appendix B scout output and normalizes families and dates", () => {
    const out = makeScoutOutput(["Alpha", "Beta", "Gamma"]);
    out.candidates[0]!.mechanism_family = "Abandoned or unmaintained tools with active users";
    out.candidates[1]!.evidence[0]!.published_at = "2026-09-20T10:00:00Z";
    const parsed = ScoutOutputSchema.parse(out);
    expect(parsed.candidates[0]!.mechanism_family).toBe("abandoned_tool");
    expect(parsed.candidates[1]!.evidence[0]!.published_at).toBe("2026-09-20");
  });

  it("requires 3–5 candidates and a publication date on every source", () => {
    expect(ScoutOutputSchema.safeParse(makeScoutOutput(["A1", "B2"])).success).toBe(false);
    const bad = makeCandidate("Delta");
    (bad.evidence[0] as Record<string, unknown>).published_at = undefined;
    expect(CandidateSchema.safeParse(bad).success).toBe(false);
    const impossible = makeCandidate("Eps");
    impossible.evidence[0]!.published_at = "2026-02-30";
    expect(CandidateSchema.safeParse(impossible).success).toBe(false);
  });

  it("normalizes free-text mechanism families", () => {
    expect(normalizeFamily("abandoned tools with active users, plus the vendor's incentive to let them die")).toBe("abandoned_tool");
    expect(normalizeFamily("end_of_life")).toBe("end_of_life");
    expect(normalizeFamily("Other: Tax-season rush")).toBe("other:tax_season_rush");
    expect(normalizeFamily("something completely new")).toBe("other:something_completely_new");
  });

  it("exports JSON Schemas for the prompt contracts", () => {
    const scout = jsonSchemaFor(ScoutOutputSchema) as { properties: Record<string, unknown> };
    expect(Object.keys(scout.properties)).toEqual(["shortlist", "candidates"]);
    expect(JSON.stringify(jsonSchemaFor(VerifyOutputSchema))).toContain("actual_published_at");
  });

  it("computes the overall score as the mean of the six scores", () => {
    expect(overallScore({ demand_visibility: 5, structural_reason: 5, why_now_strength: 5, competition_gap: 5, solo_feasibility: 5, revenue_ceiling: 5 })).toBe(5);
    expect(overallScore({ demand_visibility: 1, structural_reason: 1, why_now_strength: 1, competition_gap: 1, solo_feasibility: 1, revenue_ceiling: 1 })).toBe(1);
    expect(overallScore({ demand_visibility: 4, structural_reason: 4, why_now_strength: 3, competition_gap: 2, solo_feasibility: 4, revenue_ceiling: 1 })).toBe(3);
  });

  it("keeps the overall of scores from before the revenue ceiling (inverted obviousness in its place)", () => {
    expect(overallScore({ demand_visibility: 5, structural_reason: 5, why_now_strength: 5, competition_gap: 5, solo_feasibility: 5, obviousness_penalty: 1 })).toBe(5);
    expect(overallScore({ demand_visibility: 4, structural_reason: 4, why_now_strength: 3, competition_gap: 2, solo_feasibility: 4, obviousness_penalty: 2 })).toBe(3.5);
    expect(scoreLabel("obviousness_penalty")).toBe("Obviousness (old score)");
    expect(scoreLabel("revenue_ceiling")).toBe("Revenue ceiling");
  });

  it("requires a product shape, a community and a revenue estimate on every candidate, and normalizes the shape", () => {
    const c = makeCandidate("Zeta", { product_shape: "Plugin, script or extension for an existing app" });
    expect(CandidateSchema.parse(c).product_shape).toBe("app_addon");
    expect(CandidateSchema.parse({ ...c, product_shape: "Other: Matching service" }).product_shape).toBe("other:matching_service");
    for (const key of ["product_shape", "community", "revenue_ceiling"] as const) {
      const missing: Record<string, unknown> = { ...c };
      delete missing[key];
      expect(CandidateSchema.safeParse(missing).success, key).toBe(false);
    }
    expect(CandidateSchema.safeParse({ ...c, scores: { ...c.scores, revenue_ceiling: undefined, obviousness_penalty: 2 } }).success).toBe(false);
  });
});

describe("constraints", () => {
  it("no longer check first revenue, but old outputs keep showing the window they were judged against", () => {
    expect(CandidateSchema.parse(makeCandidate("Alpha")).constraint_check).not.toHaveProperty("first_revenue");
    const ok = { pass: true, note: "" };
    const current = ["capital_under_100", "testable_market", "no_sales", "mostly_automated", "no_b2b_calls_licenses_inventory", "not_dependent_on_bad_ai"];
    expect(constraintRows({ testable_market: ok }).map((r) => r.key)).toEqual(current);
    expect(constraintRows({ testable_market: ok, first_revenue: ok, revenue_30d: ok }).map((r) => r.key).slice(-2)).toEqual(["first_revenue", "revenue_30d"]);
  });

  it("replaced the global-market rule with a testable market; old outputs keep showing it", () => {
    const c = CandidateSchema.parse(makeCandidate("Alpha")).constraint_check;
    expect(c).toHaveProperty("testable_market");
    expect(c).not.toHaveProperty("global");
    const ok = { pass: true, note: "" };
    expect(constraintRows({ global: ok }).map((r) => r.key)).toEqual([
      "capital_under_100",
      "testable_market",
      "no_sales",
      "mostly_automated",
      "no_b2b_calls_licenses_inventory",
      "not_dependent_on_bad_ai",
      "global",
    ]);
  });
});

describe("settings, caps and harness status", () => {
  it("merges stored settings over defaults and survives bad stored values", () => {
    setSetting(db, "killList", ["Weebly migration", "Etsy AI art"]);
    db.insert(schema.settings).values({ key: "maxConcurrentTests", value: "not a number", updatedAt: "x" }).run();
    const s = getSettings(db);
    expect(s.killList).toEqual(["Weebly migration", "Etsy AI art"]);
    expect(s.maxConcurrentTests).toBe(3);
  });

  it("walks the harness status precedence", () => {
    const now = new Date();
    const status = () => harnessStatus(db, getSettings(db), "claude-code", now).status;
    expect(harnessStatus(db, getSettings(db), "gemini-cli").status).toBe("no_adapter");
    expect(status()).toBe("not_detected");
    recordDetect(db, "claude-code", { installed: false, authenticated: false });
    expect(status()).toBe("not_installed");
    recordDetect(db, "claude-code", { installed: true, authenticated: false, version: "2.1.282" });
    expect(status()).toBe("not_authenticated");
    recordDetect(db, "claude-code", { installed: true, authenticated: true, version: "2.1.282", billing: "subscription" });
    expect(status()).toBe("available");
    setCooldown(db, "claude-code", new Date(now.getTime() + 3600_000).toISOString(), "quota", "session limit");
    expect(harnessStatus(db, getSettings(db), "claude-code", now)).toMatchObject({ status: "cooling_down", reason: "session limit" });
    updateHarnessSettings(db, "claude-code", { enabled: false });
    expect(status()).toBe("disabled");
  });

  it("has no run or time cap, caps tokens when set, and treats subscription USD as notional", () => {
    recordDetect(db, "claude-code", { installed: true, authenticated: true, billing: "subscription" });
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "k" });
    const start = new Date().toISOString();
    for (let i = 0; i < 3; i++) {
      db.insert(schema.runs)
        .values({ jobId: job.id, stage: "scout", attempt: i + 1, harnessId: "claude-code", adapter: "claude-code", promptVersion: "p", workdir: "/w", outputPath: "/o", status: "ok", billing: "subscription", usd: 5, durationMs: 60_000, startedAt: start })
        .run();
    }
    const u = usageToday(db, "claude-code");
    expect(u).toMatchObject({ runs: 3, usdReal: 0, usdNotional: 15 });
    const s = getSettings(db);
    expect(checkGlobalSpend(db, s).ok).toBe(true); // $15 notional does not trip the $10/day cap
    expect(checkHarnessCaps(s.harnesses["claude-code"]!, u)).toEqual({ ok: true }); // the harness's own quota is the limit
    expect(checkHarnessCaps({ ...s.harnesses["claude-code"]!, caps: { tokensPerDay: 1 } }, { ...u, inputTokens: 5 })).toMatchObject({ ok: false });
    expect(runUsdLimit(s, 2, "subscription", { dayUsd: 0, monthUsd: 0 })).toBeUndefined();
    expect(runUsdLimit(s, 2, "api", { dayUsd: 9.5, monthUsd: 9.5 })).toBe(0.5);
  });

  it("login re-detection clears an auth cooldown but preserves quota and rate-limit resets", () => {
    const now = new Date();
    const until = new Date(now.getTime() + 3_600_000).toISOString();
    for (const kind of ["quota", "rate_limit", "auth"]) {
      setCooldown(db, "claude-code", until, kind, `${kind} error`);
      recordDetect(db, "claude-code", { installed: true, authenticated: true, billing: "subscription" });
      const status = harnessStatus(db, getSettings(db), "claude-code", now);
      expect(status.status).toBe(kind === "auth" ? "available" : "cooling_down");
      if (kind !== "auth") expect(status.until).toBe(until);
    }
  });

  it("blocks API-billed harnesses when the real daily spend cap is reached", () => {
    recordDetect(db, "codex", { installed: true, authenticated: true, billing: "api" });
    updateHarnessSettings(db, "codex", { billing: "api" });
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "k2" });
    db.insert(schema.runs)
      .values({ jobId: job.id, stage: "scout", attempt: 1, harnessId: "codex", adapter: "codex", promptVersion: "p", workdir: "/w", outputPath: "/o", status: "ok", billing: "api", usd: 10.5, startedAt: new Date().toISOString() })
      .run();
    expect(harnessStatus(db, getSettings(db), "codex")).toMatchObject({ status: "capped", reason: expect.stringContaining("daily agent spend cap") });
  });
});

describe("seed, coverage, redaction", () => {
  it("seeds SPEC section 10 once, in VERIFIED, with dated sources", () => {
    const first = seedOpportunity(db);
    const second = seedOpportunity(db);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(first.opportunity).toMatchObject({ state: "VERIFIED", mechanismFamily: "abandoned_tool", seeded: true });
    const srcs = sourcesFor(db, first.opportunity.id);
    expect(srcs).toHaveLength(5);
    expect(srcs.every((s) => s.claimedPublishedAt)).toBe(true);
    expect(transitionsFor(db, first.opportunity.id)[0]).toMatchObject({ toState: "VERIFIED", actorType: "human" });
  });

  it("reports mechanism-family coverage", () => {
    seedOpportunity(db);
    createOpportunity(db, { title: "X", oneLiner: "y", mechanismFamily: "end_of_life", state: "KILLED" }, { actor: { type: "system", name: "t" }, reason: "dup" });
    expect(familyCoverage(db)).toEqual(
      expect.arrayContaining([
        { family: "abandoned_tool", scouted: 1, verified: 1, tested: 0, killed: 0, parked: 0 },
        { family: "end_of_life", scouted: 1, verified: 0, tested: 0, killed: 1, parked: 0 },
      ]),
    );
  });

  it("redacts secrets from stored events", () => {
    configureRedaction(["MY_DEPLOY_HOOK"], { ...process.env, MY_DEPLOY_HOOK: "https://hooks.example/abc123secret", CF_API_TOKEN: "cf-token-value-1234" });
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "r" });
    appendEvent(db, { jobId: job.id, type: "message", text: "posting to https://hooks.example/abc123secret with cf-token-value-1234", data: { raw: "cf-token-value-1234" } });
    const [ev] = listEvents(db, job.id);
    expect(ev!.text).not.toContain("abc123secret");
    expect(ev!.text).not.toContain("cf-token-value-1234");
    expect(JSON.stringify(ev!.data)).not.toContain("cf-token-value-1234");
    configureRedaction();
  });

  it("builds dates relative to today", () => {
    expect(daysAgo(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
