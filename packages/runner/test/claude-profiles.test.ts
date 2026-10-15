import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildClaudeEnv, collectSecrets, createRedactor, createRunner, type RunRequest } from "../src";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "oe-claude-profile-"));
const req = (workdir: string): RunRequest => ({ stage: "test_connection", prompt: "hello", workdir, outputPath: path.join(workdir, "output.json"), limits: { timeoutSec: 5 }, policy: { web: "none", network: "none", shell: false, credentials: [], writePaths: ["output.json"] } });

describe("separate Claude subscriptions", () => {
  it("keeps the existing default Keychain login by leaving its directory selector unset", () => {
    const home = tmp();
    const env = buildClaudeEnv({ profile: { configDir: path.join(home, ".claude") }, parentEnv: { HOME: home, CLAUDE_CONFIG_DIR: "/another-account", CLAUDE_CODE_OAUTH_TOKEN: "other-token" } });
    expect(env.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(buildClaudeEnv({ profile: { configDir: path.join(home, ".claude-second") }, parentEnv: { HOME: home } }).CLAUDE_CONFIG_DIR).toBe(path.join(home, ".claude-second"));
  });
  it("uses each profile/proxy for detection and runs, removing inherited auth and proxy bypasses", async () => {
    const dir = tmp();
    const command = path.join(dir, "claude");
    const captures = path.join(dir, "calls.jsonl");
    writeFileSync(command, `#!${process.execPath}\nconst fs=require('node:fs');fs.appendFileSync(${JSON.stringify(captures)}, JSON.stringify({args:process.argv.slice(2),env:process.env})+'\\n');if(process.argv.includes('--version')) console.log('2.1.296');else if(process.argv.includes('auth')) console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai'}));else {console.log(JSON.stringify({type:'result',is_error:false}));}\n`);
    chmodSync(command, 0o700);
    const parentEnv = { PATH: process.env.PATH, HOME: os.homedir(), CLAUDE_A_PROXY: "http://proxy-a.example:8080", CLAUDE_B_PROXY: "http://proxy-b.example:8080", ANTHROPIC_API_KEY: "wrong-api-key", CLAUDE_CODE_OAUTH_TOKEN: "wrong-token", ANTHROPIC_BASE_URL: "https://wrong.example", CLAUDE_CONFIG_DIR: "/wrong", NO_PROXY: "*", https_proxy: "http://wrong.example", OTHER_SECRET: "do-not-forward" };
    const profiles = [tmp(), tmp(), tmp()];
    for (const [i, id] of ["claude-a", "claude-b", "claude-direct"].entries()) {
      const runner = createRunner({ id, adapter: "claude-code", command, harnessEnv: Object.keys(parentEnv), claude: { configDir: profiles[i]!, proxyEnv: i === 2 ? undefined : i ? "CLAUDE_B_PROXY" : "CLAUDE_A_PROXY" } }, { recordingsDir: "", parentEnv });
      expect(await runner.detect()).toMatchObject({ authenticated: true, billing: "subscription" });
      const events = [];
      for await (const e of runner.run(req(tmp()))) events.push(e);
      expect(events.at(-1)).toMatchObject({ type: "result", ok: true });
    }
    const { readFileSync } = await import("node:fs");
    const calls = readFileSync(captures, "utf8").trim().split("\n").map((s) => JSON.parse(s));
    expect(calls).toHaveLength(9);
    calls.forEach(({ env }, i) => {
      expect(env.CLAUDE_CONFIG_DIR).toBe(profiles[Math.floor(i / 3)]);
      expect(env.HTTPS_PROXY).toBe(i >= 6 ? undefined : i < 3 ? parentEnv.CLAUDE_A_PROXY : parentEnv.CLAUDE_B_PROXY);
      expect(env.HTTP_PROXY).toBe(env.HTTPS_PROXY);
      for (const key of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_BASE_URL", "NO_PROXY", "https_proxy", "CLAUDE_A_PROXY", "CLAUDE_B_PROXY"]) expect(env[key]).toBeUndefined();
    });
  });

  it("refuses to spawn with a missing/invalid proxy; errors reveal only env names", async () => {
    const dir = tmp();
    const marker = path.join(dir, "spawned");
    const command = path.join(dir, "claude");
    writeFileSync(command, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)},'bad');\n`);
    chmodSync(command, 0o700);
    for (const value of [undefined, "", "socks5://user:password@proxy.example:1080", "private-password"]) {
      const runner = createRunner({ id: "b", adapter: "claude-code", command, claude: { configDir: dir, proxyEnv: "B_PROXY" } }, { recordingsDir: "", parentEnv: { B_PROXY: value } });
      expect((await runner.detect()).authenticated).toBe(false);
      const events = [];
      for await (const e of runner.run(req(dir))) events.push(e);
      expect(events.at(-1)).toMatchObject({ ok: false });
      expect(JSON.stringify(events)).not.toContain("password");
    }
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses saved settings that would replace the login or bypass the configured proxy", () => {
    const configDir = tmp();
    for (const key of ["NO_PROXY", "https_proxy", "ANTHROPIC_API_KEY", "CLAUDE_CONFIG_DIR"]) {
      writeFileSync(path.join(configDir, "settings.json"), JSON.stringify({ env: { [key]: "private-value" } }));
      expect(() => buildClaudeEnv({ profile: { configDir, proxyEnv: "P_PROXY" }, parentEnv: { P_PROXY: "http://proxy.example:8080" } })).toThrow("Remove authentication/proxy overrides");
    }
    writeFileSync(path.join(configDir, "settings.json"), JSON.stringify({ apiKeyHelper: "read-another-account-key" }));
    expect(() => buildClaudeEnv({ profile: { configDir, proxyEnv: "P_PROXY" }, parentEnv: { P_PROXY: "http://proxy.example:8080" } })).toThrow("Remove authentication/proxy overrides");
  });

  it("redacts proxy URLs even for OE-prefixed env names, and credentials in normalized URLs", () => {
    const secret = "http://user:password@proxy.example:8080";
    const redact = createRedactor(collectSecrets({ OE_CLAUDE_PROXY: secret }));
    expect(redact(`failed ${secret}`)).not.toContain(secret);
    expect(redact("failed https://user:encoded%21password@proxy.example/")).not.toContain("encoded%21password");
  });
});
