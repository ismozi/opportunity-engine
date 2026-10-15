/** pnpm claude:setup [--direct | --activate] — independent account launchers, then activation after login checks. */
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
    await checkClaudeProfiles(definitions);
    activateClaudeProfiles(database, definitions);
    console.log("Activated Claude · mine and Claude · second. The worker must have been restarted to load the new code and any .env changes.");
  } else {
    mkdirSync(dir, { recursive: true });
    const definitions = existsSync(planFile)
      ? ClaudeProfilesSchema.parse(JSON.parse(readFileSync(planFile, "utf8")))
      : prepareClaudeProfiles(getSettings(database), process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), path.join(os.homedir(), ".claude-oe-gf"));
    if (process.argv.includes("--direct")) {
      for (const def of definitions) def.claude = { configDir: def.claude!.configDir };
    }
    definitions[1]!.label = "Claude · second";
    writeFileSync(planFile, JSON.stringify(definitions, null, 2) + "\n", { mode: 0o600 });
    stageSecondClaude(database, definitions);
    for (const [name, id] of [["claude-mine", "claude-code"], ["claude-second", "claude-gf"], ["claude-gf", "claude-gf"]]) {
      writeFileSync(path.join(dir, name!), `#!/bin/sh\nexec pnpm --dir ${quote(root)} claude:profile ${quote(id!)} "$@"\n`, { mode: 0o700 });
    }
    console.log("Prepared data/claude/claude-mine and data/claude/claude-second. Your current harness is unchanged; a staged second harness stays disabled.");
    console.log("Next:\n  pnpm claude:profile second auth login --claudeai\n  Restart pnpm start to load the new code\n  pnpm claude:setup --activate");
    console.log("Profile/CLI paths can be edited in data/claude/profiles.json. Each launcher accepts ordinary Claude CLI arguments, plus `ip`.");
  }
} catch (error) {
  console.error(redact((error as Error).message));
  process.exitCode = 1;
} finally {
  database.$client.close();
}
