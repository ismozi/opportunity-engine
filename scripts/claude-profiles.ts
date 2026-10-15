import { realpathSync } from "node:fs";
import { isIP } from "node:net";
import { getSettings, HarnessDefinitionSchema, ROUTABLE_STAGES, setSetting, type DB, type Settings } from "@oe/core";
import { buildClaudeEnv, createRunner, runCapture, type HarnessDefinition } from "@oe/runner";

export const ClaudeProfilesSchema = HarnessDefinitionSchema.array().length(2).refine(
  (definitions) => definitions[0]?.id === "claude-code" && definitions[1]?.id === "claude-gf"
    && definitions.every((def) => def.adapter === "claude-code" && def.claude)
    && definitions[0]?.claude?.configDir !== definitions[1]?.claude?.configDir,
  "Expected separate claude-code and claude-gf subscription profiles",
);

/** Keep account setup separate from activation: preparing must not interrupt today's working harness. */
export function prepareClaudeProfiles(settings: Settings, mineDir: string, gfDir: string): HarnessDefinition[] {
  const current = settings.harnesses["claude-code"];
  if (current?.definition.adapter !== "claude-code") throw new Error("Expected the existing claude-code harness");
  if (settings.harnesses["claude-gf"] && settings.harnesses["claude-gf"]?.definition.adapter !== "claude-code") throw new Error("The claude-gf id is already used by another adapter");
  return [
    { ...current.definition, id: "claude-code", label: "Claude · mine", claude: { configDir: mineDir } },
    { ...(settings.harnesses["claude-gf"]?.definition ?? current.definition), id: "claude-gf", label: "Claude · second", claude: { configDir: gfDir } },
  ];
}

export function stageSecondClaude(db: DB, definitions: HarnessDefinition[]): void {
  const s = getSettings(db);
  const second = definitions.find((d) => d.id === "claude-gf")!;
  // Only staged, disabled profiles can be updated here. Active profiles wait for checked activation.
  const current = s.harnesses[second.id];
  if (current?.enabled) return;
  if (current) {
    setSetting(db, "harnesses", { ...s.harnesses, [second.id]: { ...current, definition: { ...current.definition, label: second.label, command: second.command, claude: second.claude } } });
    return;
  }
  setSetting(db, "harnesses", { ...s.harnesses, [second.id]: { ...s.harnesses["claude-code"]!, enabled: false, definition: second, billing: "subscription" } });
}

/** Only public egress IPs leave this function. Proxy passwords stay in the child environment, not argv/logs. */
export async function proxyIp(def: HarnessDefinition): Promise<string> {
  if (!def.claude) throw new Error("Expected a Claude profile");
  const env = buildClaudeEnv({ profile: def.claude });
  const result = await runCapture("curl", ["--disable", "--silent", "--show-error", "--fail", "--noproxy", "", "--connect-timeout", "10", "--max-time", "20", "https://api.ipify.org"], { cwd: def.claude.configDir, env, timeoutMs: 25_000 });
  const ip = result.stdout.trim();
  if (result.code !== 0 || !isIP(ip)) throw new Error(`Could not verify ${def.id}'s public IP; check its connection and profile directory`);
  return ip;
}

export async function checkClaudeProfiles(definitions: HarnessDefinition[]): Promise<void> {
  ClaudeProfilesSchema.parse(definitions);
  // Existing directories can have different spellings while pointing to the same login.
  try {
    if (realpathSync(definitions[0]!.claude!.configDir) === realpathSync(definitions[1]!.claude!.configDir)) throw new Error("Two separate Claude profile directories are required");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  for (const def of definitions) {
    const runner = createRunner(def, { recordingsDir: "" });
    const status = await runner.detect();
    if (!status.installed || !status.authenticated || status.billing !== "subscription") throw new Error(`${def.id}: ${status.detail ?? "sign in with a Claude subscription"}`);
  }
}

/** Both Claude accounts before other fallbacks; chosen Claude stages may fail over to the other account. */
export function claudeFailoverSettings(settings: Settings): Pick<Settings, "harnessPriority" | "stageOverrides"> {
  const pair = ["claude-code", "claude-gf"];
  const harnessPriority = [...pair, ...settings.harnessPriority.filter((id) => !pair.includes(id))];
  const stageOverrides = { ...settings.stageOverrides };
  for (const stage of ROUTABLE_STAGES) {
    const route = stageOverrides[stage];
    if (route?.harness && pair.includes(route.harness)) stageOverrides[stage] = { ...route, fallback: true };
  }
  return { harnessPriority, stageOverrides };
}

/** Apply both profiles together, preserving models/caps/history and enabling the Claude pair's failover. */
export function activateClaudeProfiles(db: DB, definitions: HarnessDefinition[]): void {
  db.transaction((tx) => {
    const s = getSettings(tx);
    const harnesses = { ...s.harnesses };
    for (const def of definitions) {
      const current = harnesses[def.id] ?? harnesses["claude-code"]!;
      harnesses[def.id] = { ...current, enabled: true, billing: "subscription", definition: { ...current.definition, id: def.id, label: def.label, command: def.command, claude: def.claude } };
    }
    setSetting(tx, "harnesses", harnesses);
    const routing = claudeFailoverSettings(s);
    setSetting(tx, "harnessPriority", routing.harnessPriority);
    setSetting(tx, "stageOverrides", routing.stageOverrides);
  });
}
