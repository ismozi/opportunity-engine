import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  OpenCodeRunner,
  OpenCodeStreamParser,
  buildOpenCodeArgs,
  buildOpenCodeConfig,
  openCodeCheckPolicy,
  openCodeModelArg,
  parseOpenCodeAuth,
  parseOpenCodeModels,
  type PermissionPolicy,
  type RunEvent,
  type RunRequest,
} from "../src";

const FIX = path.join(__dirname, "fixtures", "opencode");
const read = (file: string) => readFileSync(path.join(FIX, file), "utf8");
const lines = (file: string) => read(file).split("\n").filter(Boolean);
const okExit = { code: 0, timedOut: false, aborted: false, stderrTail: "", timeoutSec: 60 };
const failExit = { ...okExit, code: 1 };
const tmp = () => mkdtempSync(path.join(os.tmpdir(), "oe-opencode-test-"));

function replay(parser: OpenCodeStreamParser, file: string): RunEvent[] {
  return lines(file).flatMap((l) => parser.push(l));
}

const scoutPolicy: PermissionPolicy = { web: "search_and_fetch", shell: false, writePaths: ["output.json"], network: "web_only", credentials: [] };
const conceptPolicy: PermissionPolicy = { ...scoutPolicy, web: "fetch_only" };
const buildPolicy: PermissionPolicy = { web: "none", shell: true, writePaths: ["products/x/**"], network: "web_only", credentials: [] };
const deployPolicy: PermissionPolicy = { web: "none", shell: true, writePaths: [], network: "full", credentials: ["CLOUDFLARE_API_TOKEN"], allowedCommands: ["pnpm deploy"] };

function req(policy: PermissionPolicy, extra: Partial<RunRequest> = {}): RunRequest {
  return { stage: "scout", prompt: "p", workdir: "/w", outputPath: "/w/output.json", policy, limits: { timeoutSec: 60, maxTurns: 80 }, ...extra };
}

type Rule = { action: string; resource: string; effect: string };
const agentRules = (config: Record<string, unknown>) => (config.agents as Record<string, { permissions: Rule[]; steps?: number }>)["oe-run"]!;
const allowed = (config: Record<string, unknown>) =>
  agentRules(config)
    .permissions.filter((r) => r.effect === "allow")
    .map((r) => `${r.action}:${r.resource}`);

describe("OpenCode JSON stream parser (real captures, opencode 2.0.20)", () => {
  it("parses a successful write run", () => {
    const p = new OpenCodeStreamParser("/work/runA", undefined, "opencode-go/deepseek-v4-flash");
    const events = replay(p, "success-write.stdout.jsonl");
    expect(events[0]).toEqual({ type: "meta", sessionId: "ses_f0223e2c6ffe4Wqgt2XGhNq7Vd", model: "opencode-go/deepseek-v4-flash" });
    expect(events).toContainEqual({ type: "tool", name: "write", summary: "./output.json" });
    expect(events).toContainEqual({ type: "message", text: "DONE" });
    expect(events.find((e) => e.type === "usage")).toEqual({ type: "usage", inputTokens: 2304, outputTokens: 141, cachedInputTokens: 0, usd: 0.00043019999999999994, turns: 1 });
    expect(p.finish(okExit, "/nonexistent/output.json")).toEqual([{ type: "result", ok: true, outputPath: undefined }]);
  });

  it("takes exact totals and the model from the session export (the stream misses the last step)", () => {
    const p = new OpenCodeStreamParser("/work/runA");
    replay(p, "success-write.stdout.jsonl");
    expect(p.applyExport(read("session-export.json"))).toEqual([
      { type: "meta", model: "opencode-go/deepseek-v4-flash" },
      { type: "usage", inputTokens: 3011 + 2304, outputTokens: 156, cachedInputTokens: 2304, usd: 0.000523562, turns: 1 },
    ]);
    expect(p.applyExport("not json")).toEqual([]);
  });

  it("summarizes web tools and reports a denied write", () => {
    const events = replay(new OpenCodeStreamParser("/work/runB"), "web-tools-denied-write.stdout.jsonl");
    const tools = events.filter((e) => e.type === "tool");
    expect(tools).toEqual([
      { type: "tool", name: "websearch", summary: "current Node.js LTS release line 2026" },
      { type: "tool", name: "write", summary: "✗ Permission denied: edit · ./notes.txt" },
      { type: "tool", name: "webfetch", summary: "https://nodejs.org/en/about/previous-releases" },
      { type: "tool", name: "write", summary: "./output.json" },
    ]);
    // Four steps ran, but the stream only carries usage for the first three (the export has the rest).
    expect(events.filter((e) => e.type === "usage").at(-1)).toMatchObject({ turns: 3 });
  });

  it("reports reads outside the workdir as denied", () => {
    const events = replay(new OpenCodeStreamParser("/work/runD"), "external-read-denied.stdout.jsonl");
    const denials = events.filter((e) => e.type === "tool" && e.summary.startsWith("✗"));
    expect(denials).toEqual([
      { type: "tool", name: "read", summary: "✗ Permission denied: external_directory · /etc/hosts" },
      { type: "tool", name: "read", summary: "✗ Permission denied: external_directory · ../promptB.txt" },
    ]);
  });

  it("classifies the step limit as max turns when no output was written", () => {
    const p = new OpenCodeStreamParser("/work/runC");
    replay(p, "max-steps.stdout.jsonl");
    expect(p.steps).toBe(2);
    expect(p.finish({ ...okExit, maxTurns: 2 }, "/nonexistent/output.json")[0]).toMatchObject({ type: "error", kind: "unknown", code: "max_turns" });
    // Enough steps but the output exists: a normal success.
    expect(p.finish({ ...okExit, maxTurns: 2 }, path.join(FIX, "session-export.json"))).toEqual([{ type: "result", ok: true, outputPath: path.join(FIX, "session-export.json") }]);
  });

  it("classifies a rejected API key as auth", () => {
    const p = new OpenCodeStreamParser("/w");
    replay(p, "auth-401.stdout.jsonl");
    const [err, result] = p.finish(failExit, "/nonexistent/output.json");
    expect(err).toMatchObject({ type: "error", kind: "auth", raw: expect.stringContaining("provider.auth: Invalid API key.") });
    expect(err).toMatchObject({ raw: expect.stringContaining("HTTP 401") });
    expect(result).toEqual({ type: "result", ok: false, outputPath: undefined });
  });

  it("treats a provider that isn't connected, or a wrong model id, as auth (cool down, don't retry here)", () => {
    for (const file of ["not-connected.stdout.jsonl", "unknown-model.stdout.jsonl"]) {
      const p = new OpenCodeStreamParser("/w");
      replay(p, file);
      expect(p.finish(failExit, "/nonexistent/output.json")[0]).toMatchObject({ kind: "auth", raw: expect.stringContaining("Model unavailable") });
    }
  });

  it("classifies quota and rate-limit errors with their retry time (synthetic: Go limits can't be triggered on demand)", () => {
    const now = new Date("2026-10-02T12:00:00Z");
    const quota = new OpenCodeStreamParser("/w");
    quota.push(JSON.stringify({ type: "error", sessionID: "ses_x", error: { type: "provider.quota", message: "Usage limit reached. Try again in 2 hours.", status: 429 } }));
    expect(quota.finish(failExit, "/nonexistent", now)[0]).toMatchObject({ kind: "quota", retryAt: "2026-10-02T14:00:00.000Z" });
    const rate = new OpenCodeStreamParser("/w");
    rate.push(JSON.stringify({ type: "error", sessionID: "ses_y", error: { type: "provider.rate-limit", message: "Too many requests", status: 429 } }));
    expect(rate.finish(failExit, "/nonexistent", now)[0]).toMatchObject({ kind: "rate_limit" });
  });

  it("treats budget stops, aborts, timeouts and missing binaries distinctly", () => {
    const p = () => new OpenCodeStreamParser("/w");
    expect(p().finish({ ...okExit, budgetHit: 1 }, "/x")[0]).toMatchObject({ kind: "unknown", code: "max_budget" });
    expect(p().finish({ ...okExit, aborted: true }, "/x")[0]).toMatchObject({ code: "aborted" });
    expect(p().finish({ ...okExit, timedOut: true }, "/x")[0]).toMatchObject({ kind: "timeout" });
    expect(p().finish({ ...okExit, code: null, spawnError: "spawn opencode ENOENT" }, "/x")[0]).toMatchObject({ kind: "crash", code: "spawn_failed" });
    expect(p().finish({ ...failExit, stderrTail: "segfault" }, "/x")[0]).toMatchObject({ kind: "crash", raw: "segfault" });
  });
});

describe("OpenCode policy mapping", () => {
  it("gives Scout/Verify web search, page fetching and the output file, and denies everything else first", () => {
    const config = buildOpenCodeConfig(req(scoutPolicy));
    expect(agentRules(config).permissions[0]).toEqual({ action: "*", resource: "*", effect: "deny" });
    expect(allowed(config)).toEqual(["read:*", "glob:*", "grep:*", "edit:output.json", "webfetch:*", "websearch:*"]);
    expect(agentRules(config).permissions).toContainEqual({ action: "read", resource: "*.env", effect: "deny" });
    expect(agentRules(config).steps).toBe(80);
    expect(config.websearch).toEqual({ provider: "tinyfish" });
    expect(config.permissions).toEqual([{ action: "*", resource: "*", effect: "deny" }]);
    expect(config).toMatchObject({ default_agent: "oe-run", share: "disabled", snapshots: false, plugins: [] });
    expect(openCodeCheckPolicy(scoutPolicy)).toEqual({ enforced: true, gaps: [] });
  });

  it("gives Concept/Assets page fetching without search, and a configured search provider elsewhere", () => {
    const config = buildOpenCodeConfig(req(conceptPolicy));
    expect(allowed(config)).toContain("webfetch:*");
    expect(allowed(config)).not.toContain("websearch:*");
    expect(config.websearch).toBe(false);
    expect(openCodeCheckPolicy(conceptPolicy).enforced).toBe(true);
    expect(buildOpenCodeConfig(req(scoutPolicy), { websearch: "exa" }).websearch).toEqual({ provider: "exa" });
  });

  it("drops web tools for a repair run (no network)", () => {
    const config = buildOpenCodeConfig(req({ ...scoutPolicy, web: "none", network: "none" }));
    expect(allowed(config)).toEqual(["read:*", "glob:*", "grep:*", "edit:output.json"]);
    expect(openCodeCheckPolicy({ ...scoutPolicy, network: "none" }).gaps).toEqual(['policy asks for web access with network "none"; web tools are disabled']);
  });

  it("limits the shell to the allowed commands but reports it as unsandboxed (Build and Deploy must refuse)", () => {
    expect(allowed(buildOpenCodeConfig(req(buildPolicy)))).toEqual(["read:*", "glob:*", "grep:*", "edit:products/x/*", "shell:*"]);
    expect(allowed(buildOpenCodeConfig(req(deployPolicy)))).toContain("shell:pnpm deploy *");
    expect(allowed(buildOpenCodeConfig(req(deployPolicy)))).not.toContain("shell:*");
    expect(openCodeCheckPolicy(buildPolicy)).toMatchObject({ enforced: false, gaps: [expect.stringContaining("not sandboxed")] });
    expect(openCodeCheckPolicy(deployPolicy).enforced).toBe(false);
  });

  it("builds the verified run flags, with the model and its variant", () => {
    expect(buildOpenCodeArgs(req(scoutPolicy), { model: "opencode-go/glm-5.3", effort: "high" })).toEqual([
      "run", "--standalone", "--format", "json", "--agent", "oe-run", "--title", "Opportunity Engine: scout", "--model", "opencode-go/glm-5.3#high",
    ]);
    // Per-stage choices win over the harness default; no model = OpenCode's default.
    expect(buildOpenCodeArgs(req(scoutPolicy, { model: "opencode-go/kimi-k3" }), { model: "opencode-go/glm-5.3" })).toContain("opencode-go/kimi-k3");
    expect(buildOpenCodeArgs(req(scoutPolicy))).not.toContain("--model");
  });

  it("prefixes bare model ids with the harness provider and keeps explicit variants", () => {
    expect(openCodeModelArg("space-bunny-free", undefined, "opencode-go")).toBe("opencode-go/space-bunny-free");
    expect(openCodeModelArg("opencode/big-pickle", "max", "opencode-go")).toBe("opencode/big-pickle#max");
    expect(openCodeModelArg("opencode-go/kimi-k3#max", "low")).toBe("opencode-go/kimi-k3#max");
    expect(openCodeModelArg(undefined, "high", "opencode-go")).toBeUndefined();
  });
});

describe("OpenCode catalog and login", () => {
  it("lists the provider's models with their variants and prices (real /api/model capture)", () => {
    const models = parseOpenCodeModels(JSON.parse(read("model-list.json")), "opencode-go");
    expect(models.length).toBe(29);
    expect(models.every((m) => m.id.startsWith("opencode-go/"))).toBe(true);
    expect(models.find((m) => m.id === "opencode-go/space-bunny-free")).toEqual({
      id: "opencode-go/space-bunny-free",
      label: "Space Bunny Free",
      efforts: ["low", "medium", "high", "xhigh", "max"],
      note: "free",
    });
    expect(models.find((m) => m.id === "opencode-go/deepseek-v4-flash")).toMatchObject({ efforts: ["low", "high", "max"], note: "$0.15 / $0.6 per M tokens" });
    // Without a provider every connected and free model is offered, labelled with its provider.
    const all = parseOpenCodeModels(JSON.parse(read("model-list.json")));
    expect(all.length).toBe(39);
    expect(all.find((m) => m.id === "opencode/big-pickle")?.label).toBe("Big Pickle (opencode)");
    expect(parseOpenCodeModels(undefined)).toEqual([]);
  });

  it("reads `opencode auth list` without exposing labels or ids", () => {
    const json = read("auth-list.json");
    expect(parseOpenCodeAuth(json, "opencode-go")).toEqual({ authenticated: true, billing: "subscription", detail: "connected to OpenCode Go (API key)" });
    expect(parseOpenCodeAuth(json, "anthropic")).toEqual({ authenticated: false, detail: "not connected to anthropic — run `opencode auth login anthropic`" });
    expect(parseOpenCodeAuth("[]")).toMatchObject({ authenticated: false });
    const zen = JSON.stringify([{ id: "opencode", name: "OpenCode Zen", connections: [{ type: "environment", method: "env" }] }]);
    expect(parseOpenCodeAuth(zen, "opencode")).toEqual({ authenticated: true, billing: "api", detail: "connected to OpenCode Zen (environment variable)" });
  });
});

/** A stand-in `opencode` binary that replays the real captures and records how it was called. */
function fakeOpenCode(dir: string, opts: { version?: string; runFixture?: string; writeOutput?: boolean } = {}): string {
  const script = path.join(dir, "opencode");
  const log = path.join(dir, "calls.jsonl");
  writeFileSync(
    script,
    `#!${process.execPath}
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
let stdin = "";
try { stdin = fs.readFileSync(0, "utf8"); } catch {}
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), stdin, env: process.env }) + "\\n");
if (args[0] === "--version") { console.log("opencode v${opts.version ?? "2.0.20"}"); process.exit(0); }
if (args[0] === "auth") { process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(FIX, "auth-list.json"))}, "utf8")); process.exit(0); }
if (args[0] === "session" && args[1] === "export") { process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(FIX, "session-export.json"))}, "utf8")); process.exit(0); }
if (args[0] === "session") process.exit(0);
if (args[0] === "run") {
  fs.writeFileSync(path.join(process.env.TMPDIR, ".bun-501-test.dylib"), "x");
  ${opts.writeOutput === false ? "" : `fs.writeFileSync(path.join(process.cwd(), "output.json"), '{"ok": true}');`}
  process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(FIX, opts.runFixture ?? "success-write.stdout.jsonl"))}, "utf8"));
  process.exit(${opts.runFixture?.includes("401") ? 1 : 0});
}
process.exit(2);
`,
  );
  chmodSync(script, 0o755);
  return script;
}

const calls = (dir: string) =>
  readFileSync(path.join(dir, "calls.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { args: string[]; cwd: string; stdin: string; env: Record<string, string> });

async function collect(it: AsyncIterable<RunEvent>): Promise<RunEvent[]> {
  const out: RunEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
}

describe("OpenCodeRunner (fake binary)", () => {
  const parentEnv = { PATH: process.env.PATH, HOME: "/Users/me", ANTHROPIC_API_KEY: "sk-ant-not-forwarded", OPENCODE_API_KEY: "go-key-forwarded" };

  it("runs isolated, then reads exact totals from the export, deletes the session and removes Bun's temp files", async () => {
    const bin = tmp();
    const workdir = tmp();
    const runner = new OpenCodeRunner({ id: "opencode-go", command: fakeOpenCode(bin), model: "opencode-go/space-bunny-free", provider: "opencode-go", parentEnv });
    const events = await collect(
      runner.run({ ...req(scoutPolicy), prompt: "the prompt", workdir, outputPath: path.join(workdir, "output.json"), limits: { timeoutSec: 30, maxTurns: 12 } }),
    );
    const [run, exported, deleted] = calls(bin);
    expect(run!.args).toEqual(["run", "--standalone", "--format", "json", "--agent", "oe-run", "--title", "Opportunity Engine: scout", "--model", "opencode-go/space-bunny-free"]);
    expect(run!.stdin).toBe("the prompt");
    expect(run!.cwd).toBe(realpathSync(workdir));
    expect(run!.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(run!.env.OPENCODE_API_KEY).toBe("go-key-forwarded");
    expect(run!.env.XDG_CONFIG_HOME).toBe(path.join(workdir, ".tmp", "opencode-config"));
    expect(run!.env).toMatchObject({ OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", TMPDIR: path.join(workdir, ".tmp") });
    expect(agentRules(JSON.parse(run!.env.OPENCODE_CONFIG_CONTENT!)).steps).toBe(12);
    expect(exported!.args).toEqual(["session", "export", "ses_f0223e2c6ffe4Wqgt2XGhNq7Vd", "--standalone"]);
    expect(deleted!.args).toEqual(["session", "delete", "ses_f0223e2c6ffe4Wqgt2XGhNq7Vd", "--standalone"]);
    expect(readdirSync(path.join(workdir, ".tmp")).filter((f) => f.startsWith(".bun-"))).toEqual([]);

    expect(events.filter((e) => e.type === "usage").at(-1)).toMatchObject({ usd: 0.000523562, inputTokens: 5315 });
    expect(events.filter((e) => e.type === "meta").at(-1)).toEqual({ type: "meta", model: "opencode-go/deepseek-v4-flash" });
    expect(events.at(-1)).toEqual({ type: "result", ok: true, outputPath: path.join(workdir, "output.json") });
  });

  it("stops the run once its cost passes the per-run limit", async () => {
    const bin = tmp();
    const workdir = tmp();
    const runner = new OpenCodeRunner({ command: fakeOpenCode(bin, { runFixture: "web-tools-denied-write.stdout.jsonl", writeOutput: false }), parentEnv });
    const events = await collect(runner.run({ ...req(scoutPolicy), workdir, outputPath: path.join(workdir, "output.json"), limits: { timeoutSec: 30, maxUsd: 0.0005 } }));
    expect(events.find((e) => e.type === "error")).toMatchObject({ kind: "unknown", code: "max_budget" });
    expect(events.at(-1)).toMatchObject({ type: "result", ok: false });
  });

  it("detects the version and the OpenCode Go login, and refuses OpenCode 1.x", async () => {
    const bin = tmp();
    const runner = new OpenCodeRunner({ command: fakeOpenCode(bin), model: "opencode-go/space-bunny-free", parentEnv });
    expect(await runner.detect()).toEqual({ installed: true, authenticated: true, version: "2.0.20", billing: "subscription", detail: "connected to OpenCode Go (API key)" });
    expect(calls(bin).map((c) => c.args)).toEqual([["--version"], ["auth", "list", "--standalone", "--format", "json"]]);

    const old = new OpenCodeRunner({ command: fakeOpenCode(tmp(), { version: "1.18.31" }), parentEnv });
    expect(await old.detect()).toMatchObject({ installed: true, authenticated: false, version: "1.18.31", detail: expect.stringContaining("needs OpenCode 2") });

    const missing = new OpenCodeRunner({ command: path.join(bin, "does-not-exist"), parentEnv });
    expect(await missing.detect()).toMatchObject({ installed: false, authenticated: false });
    expect(existsSync(path.join(os.tmpdir(), "oe-opencode", ".tmp"))).toBe(true);
  });
});
