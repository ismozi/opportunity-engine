/**
 * Allow-listed environment for agent subprocesses (guardrail 10).
 * Agents never inherit the parent environment; they get these variables and nothing else.
 */

/** Always forwarded (when present in the parent). None of these hold secrets. */
export const BASE_ENV_ALLOWLIST = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TZ"] as const;

/**
 * Never forwarded, even when explicitly requested. `CLAUDECODE` & co. make a nested Claude Code refuse to
 * start or misbehave; `OE_*` is this app's own configuration.
 */
const DENY = [/^CLAUDECODE$/, /^CLAUDE_CODE_ENTRYPOINT$/, /^CLAUDE_CODE_SSE_PORT$/, /^CLAUDE_AGENT_SDK/, /^OE_/, /^npm_/i, /^PNPM_/];

export interface AgentEnvOptions {
  parentEnv: NodeJS.ProcessEnv;
  /** Variables the harness itself needs to authenticate (e.g. ANTHROPIC_API_KEY when API-billed). */
  harnessEnv?: readonly string[];
  /** policy.credentials — task credentials explicitly allowed for this stage. */
  credentials?: readonly string[];
  /** Per-run temp dir (kept inside the isolated workdir). */
  tmpDir?: string;
}

export function isDeniedEnvName(name: string): boolean {
  return DENY.some((re) => re.test(name));
}

export function buildAgentEnv(opts: AgentEnvOptions): Record<string, string> {
  const env: Record<string, string> = {};
  const names = [...BASE_ENV_ALLOWLIST, ...(opts.harnessEnv ?? []), ...(opts.credentials ?? [])];
  for (const name of names) {
    if (isDeniedEnvName(name)) continue;
    const value = opts.parentEnv[name];
    if (typeof value === "string" && value !== "") env[name] = value;
  }
  env.TERM = "dumb";
  env.NO_COLOR = "1";
  if (opts.tmpDir) env.TMPDIR = opts.tmpDir;
  return env;
}

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|COOKIE|AUTH|PROXY)/i;

/** Names that look like secrets. Used to build the redactor. */
export function looksSecretName(name: string): boolean {
  return SECRET_NAME.test(name);
}

/** Secret values found in an environment: secret-looking names plus any explicitly listed names. */
export function collectSecrets(env: NodeJS.ProcessEnv, alsoNames: readonly string[] = []): Array<{ name: string; value: string }> {
  const out: Array<{ name: string; value: string }> = [];
  const listed = new Set(alsoNames);
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== "string" || value.length < 8) continue;
    if (listed.has(name) || looksSecretName(name)) out.push({ name, value });
  }
  return out;
}
