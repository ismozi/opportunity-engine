/** pnpm claude:setup [--activate] — stage two account launchers, then activate after login + IP checks. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureRedaction, dbPath, getSettings, loadRootEnv, openDb, redact, repoRoot } from "@oe/core";
import { activateClaudeProfiles, checkClaudeProfiles, ClaudeProfilesSchema, prepareClaudeProfiles, stageSecondClaude } from "./claude-profiles";

configureRedaction(loadRootEnv());
const database = openDb(dbPath());
const root = repoRoot();
const dir = path.join(root, "data/claude");
const planFile = path.join(dir, "profiles.json");
const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

try {
  if (process.argv.includes("--activate")) {
    const definitions = ClaudeProfilesSchema.parse(JSON.parse(readFileSync(planFile, "utf8")));
    const ips = await checkClaudeProfiles(definitions);
    activateClaudeProfiles(database, definitions);
    console.log(`Activated Claude · mine (${ips[0]}) and Claude · GF (${ips[1]}). The worker must have been restarted after configuring .env.`);
  } else {
    mkdirSync(dir, { recursive: true });
    const definitions = existsSync(planFile)
      ? ClaudeProfilesSchema.parse(JSON.parse(readFileSync(planFile, "utf8")))
      : prepareClaudeProfiles(getSettings(database), process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), path.join(os.homedir(), ".claude-oe-gf"));
    writeFileSync(planFile, JSON.stringify(definitions, null, 2) + "\n", { mode: 0o600 });
    stageSecondClaude(database, definitions);
    for (const [name, id] of [["claude-mine", "claude-code"], ["claude-gf", "claude-gf"]]) {
      writeFileSync(path.join(dir, name!), `#!/bin/sh\nexec pnpm --dir ${quote(root)} claude:profile ${quote(id!)} "$@"\n`, { mode: 0o700 });
    }
    const envFile = path.join(root, ".env");
    let env = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
    for (const name of ["CLAUDE_MINE_PROXY", "CLAUDE_GF_PROXY"]) {
      if (!new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`, "m").test(env)) env += `\n# HTTP(S) proxy for this Claude subscription. Fill in locally; never paste credentials into chat.\n${name}=\n`;
    }
    writeFileSync(envFile, env, { mode: 0o600 });
    console.log("Prepared data/claude/claude-mine and data/claude/claude-gf; second harness is disabled. Your current harness is unchanged.");
    console.log("Next: fill CLAUDE_MINE_PROXY and CLAUDE_GF_PROXY in .env, then run:");
    console.log("  pnpm claude:profile claude-gf auth login --claudeai\n  Restart pnpm start to load the new code and .env\n  pnpm claude:setup --activate");
    console.log("Profile/CLI paths can be edited in data/claude/profiles.json. Each launcher accepts ordinary Claude CLI arguments, plus `ip`.");
  }
} catch (error) {
  console.error(redact((error as Error).message));
  process.exitCode = 1;
} finally {
  database.$client.close();
}
