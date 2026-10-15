import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSettings, HarnessDefinitionSchema, harnessStatus, openTestDb, recordDetect, setCooldown, setSetting, type DB } from "@oe/core";
import { createRunner, runCapture } from "@oe/runner";
import { activateClaudeProfiles, checkClaudeProfiles, prepareClaudeProfiles, proxyIp, stageSecondClaude } from "./claude-profiles";

vi.mock("@oe/runner", async (original) => ({
  ...await original<typeof import("@oe/runner")>(),
  createRunner: vi.fn(() => ({ detect: async () => ({ installed: true, authenticated: true, billing: "subscription" }) })),
  runCapture: vi.fn(),
}));

let db: DB;
beforeEach(() => {
  db = openTestDb();
  vi.stubEnv("CLAUDE_MINE_PROXY", "http://mine.example:8080");
  vi.stubEnv("CLAUDE_GF_PROXY", "http://gf.example:8080");
  vi.mocked(runCapture).mockReset();
});
afterEach(() => { db.$client.close(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("Claude profile setup", () => {
  it("stages a disabled second account without changing current settings; repeated prep preserves it", () => {
    const before = getSettings(db);
    const plan = prepareClaudeProfiles(before, "/tmp/mine", "/tmp/gf");
    stageSecondClaude(db, plan);
    stageSecondClaude(db, plan);
    const after = getSettings(db);
    expect(after.harnesses["claude-code"]).toEqual(before.harnesses["claude-code"]);
    expect(after.harnessPriority).toEqual(before.harnessPriority);
    expect(after.harnesses["claude-gf"]).toMatchObject({ enabled: false, definition: { adapter: "claude-code", claude: { configDir: "/tmp/gf" } } });
    expect(after.harnesses["claude-gf"]!.definition.claude!.proxyEnv).toBeUndefined();
  });

  it("requires two subscription logins without requiring proxies or contacting an IP service", async () => {
    const plan = prepareClaudeProfiles(getSettings(db), "/tmp/mine", "/tmp/gf");
    await checkClaudeProfiles(plan);
    expect(runCapture).not.toHaveBeenCalled();
    expect(createRunner).toHaveBeenCalledTimes(2);
    expect(getSettings(db).harnesses["claude-gf"]).toBeUndefined();
    vi.mocked(createRunner).mockReturnValueOnce({ detect: async () => ({ installed: true, authenticated: false, detail: "not logged in" }) } as ReturnType<typeof createRunner>);
    await expect(checkClaudeProfiles(plan)).rejects.toThrow("not logged in");
    expect(getSettings(db).harnesses["claude-gf"]).toBeUndefined();
  });

  it("can inspect direct or proxied IPs explicitly, keeping proxy credentials out of argv", async () => {
    const plan = prepareClaudeProfiles(getSettings(db), "/tmp/mine", "/tmp/gf");
    const result = (ip: string) => ({ code: 0, stdout: ip, stderr: "", timedOut: false });
    vi.mocked(runCapture).mockResolvedValue(result("203.0.113.1"));
    expect(await proxyIp(plan[0]!)).toBe("203.0.113.1");
    expect(await proxyIp(plan[1]!)).toBe("203.0.113.1");
    for (const [, , opts] of vi.mocked(runCapture).mock.calls) expect(opts.env.HTTPS_PROXY).toBeUndefined();
    vi.mocked(runCapture).mockClear();
    plan[0]!.claude!.proxyEnv = "CLAUDE_MINE_PROXY";
    plan[1]!.claude!.proxyEnv = "CLAUDE_GF_PROXY";
    await proxyIp(plan[0]!);
    await proxyIp(plan[1]!);
    for (const [, args, opts] of vi.mocked(runCapture).mock.calls) {
      expect(args.join(" ")).not.toContain(".example");
      expect(opts.env.HTTPS_PROXY).toMatch(/^http:\/\/(mine|gf)\.example/);
      expect(args).toContain("--disable");
    }
    await checkClaudeProfiles(plan); // Sharing the same public IP does not block account activation.
  });

  it("activates both profiles together while preserving newer model choices and the original harness id", () => {
    const s = getSettings(db);
    s.harnessPriority = ["codex", "claude-code", "opencode-go"];
    s.stageOverrides = { scout: { harness: "claude-code", fallback: false }, video: { harness: "claude-gf", fallback: false }, concept: { harness: "opencode-go", fallback: false }, verify: { harness: "claude-code", fallback: false } };
    setSetting(db, "harnessPriority", s.harnessPriority);
    setSetting(db, "stageOverrides", s.stageOverrides);
    const plan = prepareClaudeProfiles(s, "/tmp/mine", "/tmp/gf");
    stageSecondClaude(db, plan);
    const current = getSettings(db);
    current.harnesses["claude-code"]!.definition.model = "newer-choice";
    setSetting(db, "harnesses", current.harnesses);
    activateClaudeProfiles(db, plan);
    const activated = getSettings(db);
    expect(activated.harnesses["claude-code"]).toMatchObject({ enabled: true, definition: { id: "claude-code", model: "newer-choice", claude: plan[0]!.claude } });
    expect(activated.harnesses["claude-gf"]!.enabled).toBe(true);
    expect(activated.harnessPriority.slice(0, 3)).toEqual(["claude-code", "claude-gf", "codex"]);
    expect(activated.stageOverrides.scout).toEqual({ harness: "claude-code", fallback: true });
    expect(activated.stageOverrides.video).toEqual({ harness: "claude-gf", fallback: true });
    expect(activated.stageOverrides.concept).toEqual(s.stageOverrides.concept);
    expect(activated.stageOverrides.verify).toEqual(s.stageOverrides.verify);
  });

  it("rejects proxy values in settings and preserves valid profile references", () => {
    const definition = { id: "second", adapter: "claude-code", claude: { configDir: "/tmp/second", proxyEnv: "SECOND_PROXY" } };
    expect(HarnessDefinitionSchema.parse(definition)).toEqual(definition);
    expect(HarnessDefinitionSchema.parse({ ...definition, claude: { configDir: "/tmp/second" } }).claude?.proxyEnv).toBeUndefined();
    expect(HarnessDefinitionSchema.safeParse({ ...definition, claude: { ...definition.claude, proxyEnv: "http://user:password@host:8080" } }).success).toBe(false);
  });

  it("replaces the old disabled proxy setup with a direct profile without changing the first or an active second account", () => {
    const s = getSettings(db);
    const plan = prepareClaudeProfiles(s, "/tmp/mine", "/tmp/gf");
    plan[1]!.claude!.proxyEnv = "CLAUDE_GF_PROXY";
    stageSecondClaude(db, plan);
    const direct = prepareClaudeProfiles(getSettings(db), "/tmp/mine", "/tmp/gf");
    stageSecondClaude(db, direct);
    expect(getSettings(db).harnesses["claude-code"]).toEqual(s.harnesses["claude-code"]);
    expect(getSettings(db).harnesses["claude-gf"]!.definition.claude!.proxyEnv).toBeUndefined();
    activateClaudeProfiles(db, plan);
    stageSecondClaude(db, direct);
    expect(getSettings(db).harnesses["claude-gf"]!.definition.claude!.proxyEnv).toBe("CLAUDE_GF_PROXY");
  });

  it("keeps quota cooldowns separate even though both accounts use the same adapter", () => {
    const plan = prepareClaudeProfiles(getSettings(db), "/tmp/mine", "/tmp/gf");
    activateClaudeProfiles(db, plan);
    for (const def of plan) recordDetect(db, def.id, { installed: true, authenticated: true, billing: "subscription" });
    setCooldown(db, "claude-code", new Date(Date.now() + 3_600_000).toISOString(), "quota", "mine reached its limit");
    const settings = getSettings(db);
    expect(harnessStatus(db, settings, "claude-code").status).toBe("cooling_down");
    expect(harnessStatus(db, settings, "claude-gf").status).toBe("available");
  });
});
