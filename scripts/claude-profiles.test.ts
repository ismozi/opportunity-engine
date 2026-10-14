import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSettings, HarnessDefinitionSchema, harnessStatus, openTestDb, recordDetect, setCooldown, setSetting, type DB } from "@oe/core";
import { createRunner, runCapture } from "@oe/runner";
import { activateClaudeProfiles, checkClaudeProfiles, prepareClaudeProfiles, stageSecondClaude } from "./claude-profiles";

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
    expect(after.harnesses["claude-gf"]).toMatchObject({ enabled: false, definition: { adapter: "claude-code", claude: { configDir: "/tmp/gf", proxyEnv: "CLAUDE_GF_PROXY" } } });
  });

  it("requires two logins and distinct public egress IPs, keeping proxy credentials out of argv", async () => {
    const plan = prepareClaudeProfiles(getSettings(db), "/tmp/mine", "/tmp/gf");
    const result = (ip: string) => ({ code: 0, stdout: ip, stderr: "", timedOut: false });
    vi.mocked(runCapture).mockResolvedValueOnce(result("203.0.113.1")).mockResolvedValueOnce(result("203.0.113.2"));
    expect(await checkClaudeProfiles(plan)).toEqual(["203.0.113.1", "203.0.113.2"]);
    for (const [, args, opts] of vi.mocked(runCapture).mock.calls) {
      expect(args.join(" ")).not.toContain(".example");
      expect(opts.env.HTTPS_PROXY).toMatch(/^http:\/\/(mine|gf)\.example/);
      expect(args).toContain("--disable");
    }
    vi.mocked(runCapture).mockResolvedValue(result("203.0.113.1"));
    await expect(checkClaudeProfiles(plan)).rejects.toThrow("same public IP");
    expect(getSettings(db).harnesses["claude-gf"]).toBeUndefined();
    vi.mocked(createRunner).mockReturnValueOnce({ detect: async () => ({ installed: true, authenticated: false, detail: "not logged in" }) } as ReturnType<typeof createRunner>);
    await expect(checkClaudeProfiles(plan)).rejects.toThrow("not logged in");
  });

  it("activates both profiles together while preserving newer model choices and the original harness id", () => {
    const s = getSettings(db);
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
  });

  it("rejects proxy values in settings and preserves valid profile references", () => {
    const definition = { id: "second", adapter: "claude-code", claude: { configDir: "/tmp/second", proxyEnv: "SECOND_PROXY" } };
    expect(HarnessDefinitionSchema.parse(definition)).toEqual(definition);
    expect(HarnessDefinitionSchema.safeParse({ ...definition, claude: { ...definition.claude, proxyEnv: "http://user:password@host:8080" } }).success).toBe(false);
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
