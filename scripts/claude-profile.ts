/** Interactive CLI for one account, using exactly the environment the worker will use. */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { configureRedaction, loadRootEnv, redact, resolveFromRoot } from "@oe/core";
import { buildClaudeEnv } from "@oe/runner";
import { ClaudeProfilesSchema, proxyIp } from "./claude-profiles";

configureRedaction(loadRootEnv());
try {
  const [account, ...args] = process.argv.slice(2);
  const id = account === "mine" ? "claude-code" : account === "second" ? "claude-gf" : account;
  const definitions = ClaudeProfilesSchema.parse(JSON.parse(readFileSync(resolveFromRoot("data/claude/profiles.json"), "utf8")));
  const def = definitions.find((d) => d.id === id);
  if (!def?.claude) throw new Error("Usage: pnpm claude:profile mine|second [auth login --claudeai|auth status|ip|other CLI arguments]");
  const env = buildClaudeEnv({ profile: def.claude, harnessEnv: def.harnessEnv });
  mkdirSync(def.claude.configDir, { recursive: true, mode: 0o700 });
  if (args[0] === "ip") console.log(await proxyIp(def));
  else {
    env.TERM = process.env.TERM ?? "xterm-256color";
    delete env.NO_COLOR;
    const child = spawn(def.command || "claude", args, { cwd: def.claude.configDir, env, stdio: "inherit" });
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
    process.exitCode = await new Promise<number>((resolve, reject) => {
      child.on("error", () => reject(new Error(`Could not start ${def.id}'s Claude CLI`)));
      child.on("exit", (code) => resolve(code ?? 1));
    });
  }
} catch (error) {
  console.error(redact((error as Error).message));
  process.exitCode = 1;
}
