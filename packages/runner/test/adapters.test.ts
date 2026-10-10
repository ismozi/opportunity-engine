import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLAUDE_ADVISOR_CHOICES,
  CLAUDE_MODEL_CHOICES,
  ClaudeStreamParser,
  CodexStreamParser,
  buildClaudeArgs,
  buildCodexArgs,
  claudeCheckPolicy,
  codexCheckPolicy,
  parseCodexCatalog,
  type PermissionPolicy,
  type RunEvent,
  type RunRequest,
} from "../src";

const FIX = path.join(__dirname, "fixtures");
const lines = (file: string) => readFileSync(path.join(FIX, file), "utf8").split("\n").filter(Boolean);
const okExit = { code: 0, timedOut: false, aborted: false, stderrTail: "", timeoutSec: 60 };
const failExit = { ...okExit, code: 1 };

function replay(parser: { push(l: string): RunEvent[] }, file: string): RunEvent[] {
  return lines(file).flatMap((l) => parser.push(l));
}

const scoutPolicy: PermissionPolicy = { web: "search_and_fetch", shell: false, writePaths: ["output.json"], network: "web_only", credentials: [] };
const buildPolicy: PermissionPolicy = { web: "none", shell: true, writePaths: ["products/x/**"], network: "web_only", credentials: [] };

function req(policy: PermissionPolicy, extra: Partial<RunRequest> = {}): RunRequest {
  return { stage: "scout", prompt: "p", workdir: "/w", outputPath: "/w/output.json", policy, limits: { timeoutSec: 60 }, ...extra };
}

describe("Claude Code stream parser (real captures, claude 2.1.282)", () => {
  it("parses a successful write run", () => {
    const p = new ClaudeStreamParser("/work/r1/work");
    const events = replay(p, "claude-code/success-write.stdout.jsonl");
    expect(events[0]).toMatchObject({ type: "meta", model: "claude-haiku-4-5-20251001" });
    expect(events).toContainEqual({ type: "tool", name: "Write", summary: "./output.json" });
    expect(events).toContainEqual({ type: "message", text: "Done." });
    const rateLimit = events.find((e) => e.type === "meta" && e.rateLimit);
    expect(rateLimit).toMatchObject({ rateLimit: { status: "allowed", type: "five_hour", windows: { five_hour: { utilization: 0.32 } } } });
    const usage = events.filter((e) => e.type === "usage").at(-1);
    expect(usage).toMatchObject({ type: "usage", usd: 0.0168956, turns: 2, outputTokens: expect.any(Number) });
    expect(p.finish(okExit, "/nonexistent/output.json")).toEqual([{ type: "result", ok: true, outputPath: undefined }]);
  });

  it("reports denied tool calls from the policy-enforcement run", () => {
    const events = replay(new ClaudeStreamParser("/work/r2/work"), "claude-code/policy-denials.stdout.jsonl");
    const denials = events.filter((e) => e.type === "tool" && e.summary.startsWith("✗"));
    expect(denials).toHaveLength(2);
    expect(denials[0]).toMatchObject({ name: "Write", summary: expect.stringContaining("is outside") });
    expect(denials[1]).toMatchObject({ name: "Write", summary: expect.stringContaining("don't ask mode") });
  });

  it("summarizes web tool calls", () => {
    const events = replay(new ClaudeStreamParser("/work/r3/work"), "claude-code/web-tools.stdout.jsonl");
    expect(events).toContainEqual({ type: "tool", name: "WebSearch", summary: "IANA example domain" });
    expect(events).toContainEqual({ type: "tool", name: "WebFetch", summary: "https://example.com" });
  });

  it("classifies max-turns stops", () => {
    const p = new ClaudeStreamParser("/w");
    replay(p, "claude-code/max-turns.stdout.jsonl");
    const [err, result] = p.finish(failExit, "/nonexistent");
    expect(err).toMatchObject({ type: "error", kind: "unknown", code: "max_turns", raw: expect.stringContaining("maximum number of turns") });
    expect(result).toMatchObject({ type: "result", ok: false });
  });

  it("classifies a real auth failure", () => {
    const p = new ClaudeStreamParser("/w");
    const events = replay(p, "claude-code/auth-not-logged-in.stdout.jsonl");
    expect(events.some((e) => e.type === "message")).toBe(false); // synthetic error message is not agent output
    expect(p.finish(failExit, "/nonexistent")[0]).toMatchObject({ type: "error", kind: "auth", raw: expect.stringContaining("Not logged in") });
  });

  it("classifies a quota rejection with the exact reset time (anthropics/claude-code#57096)", () => {
    const p = new ClaudeStreamParser("/w");
    replay(p, "claude-code/quota-rejected.issue-57096.stdout.jsonl");
    expect(p.finish(failExit, "/nonexistent")[0]).toMatchObject({
      type: "error",
      kind: "quota",
      retryAt: "2026-05-07T22:40:00.000Z",
      raw: expect.stringContaining("out of extra usage"),
    });
  });

  it("treats timeouts, aborts and missing binaries distinctly", () => {
    expect(new ClaudeStreamParser("/w").finish({ ...okExit, code: null, timedOut: true }, "/x")[0]).toMatchObject({ kind: "timeout" });
    expect(new ClaudeStreamParser("/w").finish({ ...okExit, code: null, aborted: true }, "/x")[0]).toMatchObject({ code: "aborted" });
    expect(new ClaudeStreamParser("/w").finish({ ...okExit, code: null, spawnError: "ENOENT" }, "/x")[0]).toMatchObject({ kind: "crash", code: "spawn_failed" });
  });
});

describe("Claude Code policy mapping", () => {
  it("maps the Scout/Verify policy to the verified least-privilege flags", () => {
    const args = buildClaudeArgs(req(scoutPolicy, { limits: { timeoutSec: 60, maxTurns: 40, maxUsd: 2 }, model: "sonnet" }));
    expect(args).toEqual(expect.arrayContaining(["-p", "--restricted", "--safe-mode", "--no-session-persistence", "--verbose"]));
    expect(args.join(" ")).toContain("--permission-mode dontAsk --permission-prompts none");
    expect(args[args.indexOf("--tools") + 1]).toBe("WebSearch,WebFetch,Read,Write,Edit");
    expect(args.slice(args.indexOf("--allowedTools") + 1)).toEqual(["WebSearch", "WebFetch", "Edit(./output.json)"]);
    expect(args.join(" ")).toContain("--max-turns 40");
    expect(args.join(" ")).toContain("--max-budget-usd 2");
    expect(args.join(" ")).toContain("--model sonnet");
    expect(args).not.toContain("Bash");
    expect(claudeCheckPolicy(scoutPolicy)).toEqual({ enforced: true, gaps: [] });
  });

  it("drops web tools when the policy has no web", () => {
    const args = buildClaudeArgs(req({ ...scoutPolicy, web: "none", network: "none" }));
    expect(args[args.indexOf("--tools") + 1]).toBe("Read,Write,Edit");
  });

  it("reports shell as not enforceable yet (Build must refuse)", () => {
    expect(claudeCheckPolicy(buildPolicy).enforced).toBe(false);
  });

  it("limits the shell to the allowed commands with permission rules (the film studio's ./film)", () => {
    const studio: PermissionPolicy = { web: "none", shell: true, writePaths: ["output.json", "video/**"], network: "none", credentials: [], allowedCommands: ["./film"] };
    const args = buildClaudeArgs(req(studio));
    expect(args[args.indexOf("--tools") + 1]).toBe("Read,Write,Edit,Bash");
    expect(args.slice(args.indexOf("--allowedTools") + 1)).toEqual(["Edit(./output.json)", "Edit(./video/**)", "Bash(./film)", "Bash(./film *)"]);
    expect(args).not.toContain("Bash");
    expect(claudeCheckPolicy(studio)).toEqual({ enforced: true, gaps: [] });
    // With credentials in the shell's environment (Deploy), a command filter is not enough.
    expect(claudeCheckPolicy({ ...studio, credentials: ["X"] }).enforced).toBe(false);
  });
});

describe("Codex JSONL parser (real captures, codex-cli 0.159.2)", () => {
  it("parses a successful run with file changes and usage", () => {
    const p = new CodexStreamParser("/work/c1/work");
    const events = replay(p, "codex/shell-disabled-write.stdout.jsonl");
    expect(events[0]).toMatchObject({ type: "meta", sessionId: expect.any(String) });
    expect(events.filter((e) => e.type === "tool" && e.name === "file_change")).toHaveLength(2);
    expect(events).toContainEqual(expect.objectContaining({ type: "message", text: expect.stringContaining("no shell tool was available") }));
    expect(events.at(-1)).toMatchObject({ type: "usage", inputTokens: 60733, cachedInputTokens: 39296, outputTokens: 302 });
    expect(p.finish(okExit, "/nonexistent")).toEqual([{ type: "result", ok: true, outputPath: undefined }]);
  });

  it("summarizes web searches", () => {
    const events = replay(new CodexStreamParser("/work/c2/work"), "codex/web-search.stdout.jsonl");
    expect(events).toContainEqual({ type: "tool", name: "web_search", summary: "search: IANA example domain" });
  });

  it("classifies a real 401 as auth and ignores transient reconnect errors", () => {
    const p = new CodexStreamParser("/w");
    replay(p, "codex/auth-401.stdout.jsonl");
    expect(p.lastTransient).toMatch(/^Reconnecting/);
    const [err] = p.finish(failExit, "/nonexistent");
    expect(err).toMatchObject({ type: "error", kind: "auth", raw: expect.stringContaining("401 Unauthorized") });
  });

  it("classifies a usage-limit turn failure with its retry time", () => {
    const p = new CodexStreamParser("/w");
    const msg = "You've hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at Jul 12th, 2026 2:04 PM.";
    p.push(JSON.stringify({ type: "turn.failed", error: { message: msg } }));
    const [err] = p.finish(failExit, "/nonexistent", new Date("2026-07-10T12:00:00Z"));
    expect(err).toMatchObject({ kind: "quota" });
    expect(err && err.type === "error" && err.retryAt).toBeTruthy();
  });
});

describe("Codex policy mapping", () => {
  it("disables the shell and pins the sandbox to the workdir", () => {
    const args = buildCodexArgs(req(scoutPolicy));
    const joined = args.join(" ");
    expect(args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(joined).toContain("--ignore-user-config");
    expect(joined).toContain("--sandbox workspace-write");
    expect(joined).toContain('web_search="live"');
    expect(joined).toContain("sandbox_workspace_write.exclude_slash_tmp=true");
    expect(joined).toContain("sandbox_workspace_write.exclude_tmpdir_env_var=true");
    expect(joined).toContain("sandbox_workspace_write.network_access=false");
    expect(joined).toContain("--disable shell_tool");
    expect(joined).toContain("--disable unified_exec");
    expect(joined).toContain("--disable computer_use");
    expect(args.at(-1)).toBe("-");
  });

  it("only disables features the installed CLI knows about", () => {
    const args = buildCodexArgs(req(scoutPolicy), { knownFeatures: new Set(["shell_tool"]) });
    expect(args.filter((a) => a === "--disable")).toHaveLength(1);
  });

  it("cannot limit the shell to specific commands (Deploy must refuse it)", () => {
    const deploy: PermissionPolicy = { web: "none", shell: true, writePaths: [], network: "full", credentials: ["X"], allowedCommands: ["pnpm deploy"] };
    expect(codexCheckPolicy(deploy)).toMatchObject({ enforced: false, gaps: [expect.stringContaining("specific commands")] });
  });

  it("reports that writes are confined to the workdir, not the file (guardrail 9 applies)", () => {
    const report = codexCheckPolicy(scoutPolicy);
    expect(report.enforced).toBe(false);
    expect(report.gaps.join(" ")).toContain("whole workdir");
  });
});

describe("model and reasoning selection", () => {
  it("passes --model and --effort to Claude Code", () => {
    const args = buildClaudeArgs(req(scoutPolicy, { model: "opus", effort: "max" }));
    expect(args.join(" ")).toContain("--model opus");
    expect(args.join(" ")).toContain("--effort max");
    expect(buildClaudeArgs(req(scoutPolicy))).not.toContain("--effort");
  });

  it("passes --advisor to Claude Code, before the variadic --allowedTools; \"off\" passes no flag", () => {
    const args = buildClaudeArgs(req(scoutPolicy, { model: "claude-haiku-5-5", advisor: "opus" }));
    expect(args.join(" ")).toContain("--advisor opus");
    expect(args.indexOf("--advisor")).toBeLessThan(args.indexOf("--allowedTools"));
    expect(buildClaudeArgs(req(scoutPolicy), { advisor: "claude-opus-5-5" }).join(" ")).toContain("--advisor claude-opus-5-5");
    expect(buildClaudeArgs(req(scoutPolicy, { advisor: "off" }), { advisor: "opus" })).not.toContain("--advisor");
    expect(buildClaudeArgs(req(scoutPolicy))).not.toContain("--advisor");
  });

  it("offers the advisor pairings from the docs: an advisor ranks at or above its main model", () => {
    const ids = new Set(CLAUDE_ADVISOR_CHOICES.map((a) => a.id));
    const accepts = (main: string) => CLAUDE_MODEL_CHOICES.find((m) => m.id === main)?.advisors ?? [];
    for (const m of CLAUDE_MODEL_CHOICES) for (const a of m.advisors ?? []) expect(ids.has(a), `${m.id} → ${a}`).toBe(true);
    expect(ids.has("claude-haiku-4-5")).toBe(false); // Haiku 4.5 can't advise
    expect(accepts("claude-haiku-5-5")).toEqual(expect.arrayContaining(["claude-opus-5-5", "claude-sonnet-5-5"]));
    expect(accepts("claude-sonnet-5-5")).toContain("claude-opus-5-5");
    expect(accepts("claude-sonnet-5-5")).not.toContain("claude-haiku-5-5");
    expect(accepts("claude-opus-5-5")).not.toContain("claude-sonnet-5-5");
    expect(accepts("claude-fable-5-1")).toEqual(["fable", "claude-fable-5-1"]);
  });

  it("passes -m and model_reasoning_effort to Codex", () => {
    const joined = buildCodexArgs(req(scoutPolicy, { model: "gpt-6.1-sol", effort: "ultra" })).join(" ");
    expect(joined).toContain("-m gpt-6.1-sol");
    expect(joined).toContain('model_reasoning_effort="ultra"');
    expect(buildCodexArgs(req(scoutPolicy), { reasoningEffort: "low" }).join(" ")).toContain('model_reasoning_effort="low"');
  });

  it("reads the Codex model catalog (real `codex debug models` output), visible models only", () => {
    const models = parseCodexCatalog(readFileSync(path.join(FIX, "codex/debug-models.json"), "utf8"));
    expect(models.map((m) => m.id)).toContain("gpt-6.1-sol");
    expect(models.map((m) => m.id)).not.toContain("codex-auto-review");
    expect(models.find((m) => m.id === "gpt-6.1-sol")).toMatchObject({ efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], defaultEffort: "low" });
    expect(models.find((m) => m.id === "gpt-5.5")?.efforts).not.toContain("max");
  });
});

describe("fetch-only web policy (Concept / Assets)", () => {
  const fetchOnly: PermissionPolicy = { web: "fetch_only", shell: false, writePaths: ["output.json"], network: "web_only", credentials: [] };
  it("gives Claude Code page fetching without search", () => {
    const args = buildClaudeArgs(req(fetchOnly));
    expect(args[args.indexOf("--tools") + 1]).toBe("WebFetch,Read,Write,Edit");
    expect(claudeCheckPolicy(fetchOnly)).toEqual({ enforced: true, gaps: [] });
  });
  it("reports that Codex cannot separate fetching from searching", () => {
    expect(buildCodexArgs(req(fetchOnly)).join(" ")).toContain('web_search="live"');
    expect(codexCheckPolicy(fetchOnly).gaps.join(" ")).toContain("can also search");
  });
});
