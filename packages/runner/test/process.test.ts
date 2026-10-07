import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLAUDE_MAX_OUTPUT_TOKENS, ClaudeCodeRunner, FakeRunner, buildAgentEnv, collectSecrets, createRedactor, spawnLines, type RunEvent, type RunRequest } from "../src";

const NODE = process.execPath;
const tmp = () => mkdtempSync(path.join(os.tmpdir(), "oe-runner-test-"));

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe("allow-listed agent environment (guardrail 10)", () => {
  const parent = {
    PATH: "/usr/bin",
    HOME: "/Users/me",
    ANTHROPIC_API_KEY: "sk-ant-api03-secretsecretsecret",
    CLOUDFLARE_API_TOKEN: "cf-secret-token-value",
    DEPLOY_TOKEN: "deploy-secret-value",
    CLAUDECODE: "1",
    OE_DB_PATH: "data/oe.sqlite",
    RANDOM_VAR: "x",
  };

  it("forwards only base vars, harness auth vars and policy credentials", () => {
    const env = buildAgentEnv({ parentEnv: parent, harnessEnv: ["ANTHROPIC_API_KEY"], credentials: [], tmpDir: "/w/.tmp" });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/Users/me", ANTHROPIC_API_KEY: parent.ANTHROPIC_API_KEY, TERM: "dumb", NO_COLOR: "1", TMPDIR: "/w/.tmp" });
  });

  it("forwards a task credential only when the policy lists it", () => {
    expect(buildAgentEnv({ parentEnv: parent }).DEPLOY_TOKEN).toBeUndefined();
    expect(buildAgentEnv({ parentEnv: parent, credentials: ["DEPLOY_TOKEN"] }).DEPLOY_TOKEN).toBe("deploy-secret-value");
  });

  it("never forwards CLAUDECODE or app config, even if requested", () => {
    const env = buildAgentEnv({ parentEnv: parent, credentials: ["CLAUDECODE", "OE_DB_PATH"] });
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.OE_DB_PATH).toBeUndefined();
  });

  it("the child process really sees only the allow-listed variables", async () => {
    const env = buildAgentEnv({ parentEnv: { ...process.env, ...parent, PATH: process.env.PATH }, credentials: [] });
    const events = await collect(
      spawnLines({ command: NODE, args: ["-e", "console.log(JSON.stringify(Object.keys(process.env).sort()))"], cwd: tmp(), env, timeoutMs: 10_000 }),
    );
    const line = events.find((e) => e.type === "stdout");
    const keys = JSON.parse(line && line.type === "stdout" ? line.line : "[]") as string[];
    expect(keys).not.toContain("ANTHROPIC_API_KEY");
    expect(keys).not.toContain("CLOUDFLARE_API_TOKEN");
    expect(keys).not.toContain("CLAUDECODE");
    expect(keys).toContain("PATH");
  });
});

describe("redaction", () => {
  it("scrubs known secret values and common token shapes", () => {
    const secrets = collectSecrets({ CLOUDFLARE_API_TOKEN: "cf-abcdef123456", GREETING: "hello-world-123" });
    const redact = createRedactor(secrets);
    const out = redact("token cf-abcdef123456 and sk-ant-api03-abcdefghijklmnopqrstuv and hello-world-123 and Bearer abcdefghijklmnopqrstuvwxyz0123");
    expect(out).toContain("[REDACTED:CLOUDFLARE_API_TOKEN]");
    expect(out).toContain("[REDACTED:anthropic-key]");
    expect(out).toContain("hello-world-123");
    expect(out).toContain("Bearer [REDACTED:bearer]");
    expect(out).not.toContain("cf-abcdef123456");
  });
});

describe("spawnLines", () => {
  it("streams stdout lines, feeds stdin and reports the exit code", async () => {
    const events = await collect(
      spawnLines({
        command: NODE,
        args: ["-e", "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{console.log('got:'+s);console.error('warn');process.exit(3)})"],
        cwd: tmp(),
        env: { PATH: process.env.PATH ?? "" },
        stdin: "hello",
        timeoutMs: 10_000,
      }),
    );
    expect(events).toContainEqual({ type: "stdout", line: "got:hello" });
    expect(events).toContainEqual({ type: "stderr", line: "warn" });
    expect(events.at(-1)).toMatchObject({ type: "exit", code: 3, timedOut: false, aborted: false });
  });

  it("kills the whole process tree on timeout", async () => {
    const dir = tmp();
    const marker = path.join(dir, "grandchild-survived");
    // The child spawns a grandchild that would write a marker after 1.5s; both must die at the 300ms timeout.
    const script = [
      "const { spawn } = require('child_process');",
      "spawn(process.execPath, ['-e', 'setTimeout(() => require(\"fs\").writeFileSync(process.argv[1], \"x\"), 1500)', process.argv[1]], { stdio: 'ignore' });",
      "setInterval(() => {}, 1000);",
    ].join("\n");
    const events = await collect(
      spawnLines({ command: NODE, args: ["-e", script, marker], cwd: dir, env: { PATH: process.env.PATH ?? "" }, timeoutMs: 300, killGraceMs: 200 }),
    );
    expect(events.at(-1)).toMatchObject({ type: "exit", timedOut: true });
    await new Promise((r) => setTimeout(r, 1800));
    expect(existsSync(marker)).toBe(false);
  });

  it("stops on abort", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 200);
    const events = await collect(
      spawnLines({ command: NODE, args: ["-e", "setInterval(()=>{},1000)"], cwd: tmp(), env: { PATH: process.env.PATH ?? "" }, timeoutMs: 10_000, signal: ac.signal }),
    );
    expect(events.at(-1)).toMatchObject({ type: "exit", aborted: true, timedOut: false });
  });

  it("reports a missing binary as a spawn error", async () => {
    const events = await collect(spawnLines({ command: "definitely-not-a-real-cli-xyz", args: [], cwd: tmp(), env: { PATH: "/usr/bin" }, timeoutMs: 5_000 }));
    expect(events.at(-1)).toMatchObject({ type: "exit", spawnError: expect.stringContaining("ENOENT") });
  });
});

describe("fake adapter", () => {
  const recordingsDir = path.join(__dirname, "fixtures/recordings");
  const policy = { web: "none" as const, shell: false, writePaths: ["output.json"], network: "none" as const, credentials: [] };
  const request = (stage = "test", extra: Partial<RunRequest> = {}): RunRequest => {
    const workdir = tmp();
    return { stage, prompt: "prompt", workdir, outputPath: path.join(workdir, "output.json"), policy, limits: { timeoutSec: 60 }, ...extra };
  };
  const now = () => new Date(2026, 8, 30, 12, 0, 0); // local time, Sep 30 2026

  it("replays events, resolves date placeholders and writes the output file", async () => {
    const fake = new FakeRunner({ recordingsDir, recordings: { test: "simple" }, now });
    const r = request();
    const events = await collect(fake.run(r));
    expect(events[0]).toMatchObject({ type: "meta", model: "fake-model-a" });
    expect(events).toContainEqual({ type: "message", text: "Starting on 2026-09-30" });
    expect(events.at(-1)).toEqual({ type: "result", ok: true, outputPath: r.outputPath });
    const out = JSON.parse(readFileSync(r.outputPath, "utf8"));
    expect(out).toMatchObject({ ok: true, seen: "2026-09-27" });
  });

  it("injects a quota fault mid-run, once", async () => {
    const fake = new FakeRunner({
      recordingsDir,
      recordings: { test: "simple" },
      faults: [{ afterEvents: 2, kind: "quota", raw: "You've hit your session limit · resets 6pm (America/Vancouver)", retryAt: "+15m" }],
      now,
    });
    const first = await collect(fake.run(request()));
    expect(first.filter((e) => e.type === "tool" || e.type === "message")).toHaveLength(2);
    expect(first.at(-2)).toMatchObject({ type: "error", kind: "quota", retryAt: new Date(now().getTime() + 15 * 60_000).toISOString() });
    expect(first.at(-1)).toEqual({ type: "result", ok: false });
    const second = await collect(fake.run(request()));
    expect(second.at(-1)).toMatchObject({ type: "result", ok: true });
  });

  it("chooses the output by a key found in the prompt", async () => {
    const fake = new FakeRunner({ recordingsDir, recordings: { verify: "by-key" }, now });
    const r = request("verify", { prompt: "Opportunity under review: Beta tool for X" });
    await collect(fake.run(r));
    expect(JSON.parse(readFileSync(r.outputPath, "utf8"))).toEqual({ which: "beta" });
  });

  it("writes raw (invalid) output for repair tests", async () => {
    const fake = new FakeRunner({ recordingsDir, recordings: { test: "invalid" } });
    const r = request();
    await collect(fake.run(r));
    expect(readFileSync(r.outputPath, "utf8")).toBe('{"ok": tru');
  });

  it("stops when aborted mid-run", async () => {
    const ac = new AbortController();
    const fake = new FakeRunner({ recordingsDir, recordings: { test: "simple" }, speed: 1 });
    setTimeout(() => ac.abort(), 80);
    const events: RunEvent[] = await collect(fake.run(request("test", { signal: ac.signal })));
    expect(events.at(-2)).toMatchObject({ type: "error", code: "aborted" });
    expect(events.at(-1)).toEqual({ type: "result", ok: false });
  });

  it("uses successive recordings for successive runs of a stage", async () => {
    const fake = new FakeRunner({ recordingsDir, recordings: { test: ["invalid", "simple"] }, now });
    const r1 = request();
    await collect(fake.run(r1));
    expect(readFileSync(r1.outputPath, "utf8")).toBe('{"ok": tru');
    const r2 = request();
    await collect(fake.run(r2));
    expect(JSON.parse(readFileSync(r2.outputPath, "utf8")).ok).toBe(true);
  });
});

describe("claude-code adapter env", () => {
  // A stand-in CLI that echoes the output cap it was given as a stream-json result.
  function fakeClaude(): string {
    const file = path.join(tmp(), "claude");
    writeFileSync(
      file,
      `#!${process.execPath}\nprocess.stdin.resume();process.stdin.on("end",()=>{const cap="cap="+(process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS??"none");console.log(JSON.stringify({type:"assistant",message:{model:"m",content:[{type:"text",text:cap}]}}));console.log(JSON.stringify({type:"result",subtype:"success",is_error:false,result:cap,num_turns:1}));});\n`,
    );
    chmodSync(file, 0o755);
    return file;
  }
  const run = async (parentEnv: NodeJS.ProcessEnv) => {
    const dir = tmp();
    const runner = new ClaudeCodeRunner({ command: fakeClaude(), parentEnv });
    const events = await collect(
      runner.run({ stage: "video", prompt: "x", workdir: dir, outputPath: path.join(dir, "output.json"), policy: { web: "none", shell: false, writePaths: ["output.json"], network: "none", credentials: [] }, limits: { maxTurns: 2, timeoutSec: 20 } }),
    );
    return JSON.stringify(events);
  };

  it("raises the CLI's per-response output cap (32k for models it doesn't know: a run that hit it was lost whole), unless you set one", async () => {
    expect(await run({ PATH: process.env.PATH })).toContain(`cap=${CLAUDE_MAX_OUTPUT_TOKENS}`);
    expect(await run({ PATH: process.env.PATH, CLAUDE_CODE_MAX_OUTPUT_TOKENS: "20000" })).toContain("cap=20000");
  });
});
