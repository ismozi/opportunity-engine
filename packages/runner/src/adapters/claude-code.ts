import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { matchErrorKind, parseRetryAt } from "../classify";
import { buildAgentEnv } from "../env";
import { runCapture, spawnLines } from "../spawn";
import type {
  AgentRunner,
  Billing,
  Capabilities,
  DetectResult,
  ErrorPattern,
  ModelChoice,
  ModelOptions,
  PermissionPolicy,
  PolicyReport,
  RateLimitInfo,
  RunErrorKind,
  RunEvent,
  RunRequest,
} from "../types";
import { TailBuffer, ensureRunTmp, isRecord, num, relativize, str, summarizeToolInput, truncate, tryParseJson } from "../util";

/**
 * Claude Code adapter. Verified against claude 2.1.282 (see packages/runner/test/fixtures/claude-code/):
 *   claude -p --output-format stream-json --verbose --restricted --safe-mode --no-session-persistence
 *          --permission-mode dontAsk --permission-prompts none --tools <list> --allowedTools <rules…>
 *          [--max-turns N] [--max-budget-usd X] [--model M]      (prompt on stdin)
 * Findings from real runs:
 * - `--restricted` confines file tools to the workdir; `dontAsk` denies anything not pre-approved.
 * - Only `Edit(<path>)` rules authorize writes (a `Write(<path>)` rule alone is ignored).
 * - Quota exhaustion arrives as a `rate_limit_event` with status "rejected" (+ resetsAt epoch), then a synthetic
 *   assistant message with `"error":"rate_limit"` and a result with `is_error: true`.
 */

export const CLAUDE_CODE_ERROR_PATTERNS: ErrorPattern[] = [
  {
    kind: "auth",
    pattern: String.raw`authentication_failed|Not logged in|Please run /login|Invalid API key|invalid x-api-key|OAuth token (?:has )?(?:expired|been revoked)|\b401\b`,
  },
  {
    kind: "quota",
    pattern: String.raw`You've hit your (?:\w+ )?limit|You're out of (?:extra )?usage|usage limit reached|limit reached\s*[·|∙]\s*resets|Credit balance is too low|billing_error|spend limit`,
  },
  { kind: "rate_limit", pattern: String.raw`\b429\b|rate[_ ]limit|Rate limit reached|\b529\b|overloaded` },
];

export interface ClaudeCodeOptions {
  id?: string;
  command?: string;
  model?: string;
  /** --effort level (low | medium | high | xhigh | max). Unset = the CLI's default. */
  effort?: string;
  /** --advisor model (see CLAUDE_ADVISOR_CHOICES), or "off". Unset = the CLI's saved `advisorModel`, if any. */
  advisor?: string;
  errorPatterns?: ErrorPattern[];
  /** Env vars the CLI needs for its own auth. Only forwarded when present in the parent env. */
  harnessEnv?: string[];
  extraArgs?: string[];
  parentEnv?: NodeJS.ProcessEnv;
  /** Saved subscription login only; optional proxy from the parent environment. */
  profile?: { configDir: string; proxyEnv?: string };
}

const DEFAULT_HARNESS_ENV = ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_MAX_OUTPUT_TOKENS"];
const PROFILE_OVERRIDE = /^ANTHROPIC_|^CLAUDE_CODE_(?:OAUTH_TOKEN|USE_|SKIP_.*AUTH|PROVIDER_MANAGED_BY_HOST)|^CLAUDE_(?:CONFIG_DIR|SECURESTORAGE_CONFIG_DIR)|^(?:https?_proxy|all_proxy|no_proxy)$/i;

/** Login, detection and runs must all use the same account and route. */
export function buildClaudeEnv(opts: ClaudeCodeOptions, credentials: string[] = [], tmpDir?: string): Record<string, string> {
  const parentEnv = opts.parentEnv ?? process.env;
  const env = buildAgentEnv({ parentEnv, harnessEnv: opts.harnessEnv ?? DEFAULT_HARNESS_ENV, credentials, tmpDir });
  if (!opts.profile) return env;
  const { configDir, proxyEnv } = opts.profile;
  if (!path.isAbsolute(configDir)) throw new Error("Claude profile requires an absolute configDir");
  let proxy: string | undefined;
  if (proxyEnv !== undefined) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(proxyEnv)) throw new Error("Claude proxy requires an environment variable name");
    proxy = parentEnv[proxyEnv];
    if (!proxy?.trim()) throw new Error(`Claude profile requires ${proxyEnv} in .env; refusing to use the default connection`);
    let url: URL;
    try { url = new URL(proxy); } catch { throw new Error(`Invalid HTTP(S) proxy in ${proxyEnv}`); }
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname) throw new Error(`Invalid HTTP(S) proxy in ${proxyEnv}; SOCKS is not supported`);
  }
  // Claude's saved settings.env wins over its launch environment. Refuse conflicting routing/auth overrides.
  const settingsFile = path.join(configDir, "settings.json");
  if (existsSync(settingsFile)) {
    let settings: unknown;
    try { settings = JSON.parse(readFileSync(settingsFile, "utf8")); } catch { throw new Error("Could not check Claude profile settings.json for connection overrides"); }
    if (isRecord(settings) && (settings.apiKeyHelper || (isRecord(settings.env) && Object.keys(settings.env).some((name) => PROFILE_OVERRIDE.test(name)))))
      throw new Error("Remove authentication/proxy overrides from this Claude profile's settings.json; the harness owns its connection");
  }
  // Don't inherit an API key, token, endpoint, profile or proxy bypass from another account.
  for (const name of Object.keys(env)) {
    if (PROFILE_OVERRIDE.test(name) || /PROXY/i.test(name)) delete env[name];
  }
  // On macOS, setting even ~/.claude selects a different Keychain entry from an unset selector.
  // Reuse the existing default login; custom directories still get their independent selector.
  const defaultDir = path.join(parentEnv.HOME ?? os.homedir(), ".claude");
  if (path.resolve(configDir) !== path.resolve(defaultDir)) env.CLAUDE_CONFIG_DIR = configDir;
  if (proxy) {
    env.HTTPS_PROXY = proxy;
    env.HTTP_PROXY = proxy;
  }
  return env;
}

function normalizeRel(p: string): string {
  return p.replace(/^\.?\/+/, "");
}

/**
 * Advisor models (Claude Code's server-side advisor tool, `--advisor <model>`, hidden from `--help` but present in
 * 2.1.282; https://code.claude.com/docs/en/advisor, read 2026-10-09). The main model consults the advisor at
 * decision points; the advisor reads the whole conversation at its own rates (subscription: counts toward the plan's
 * limits). An advisor must rank at or above the main model: the CLI exits at launch when the main model can't take
 * one, so each choice below lists the advisors it accepts. Haiku 4.5 can't advise.
 */
export const CLAUDE_ADVISOR_CHOICES: ModelChoice[] = [
  { id: "fable", label: "Fable (latest)", note: "alias; needs Fable access" },
  { id: "opus", label: "Opus (latest)", note: "alias" },
  { id: "sonnet", label: "Sonnet (latest)", note: "alias" },
  { id: "claude-fable-5-1", label: "Claude Fable 5.1", note: "needs Fable access" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "needs claude 2.1.284+" },
  { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "needs claude 2.1.293+" },
];
/** Advisor value that turns the advisor off for a run, even one saved in the user's Claude Code settings. */
export const ADVISOR_OFF = "off";
const ALL_ADVISORS = CLAUDE_ADVISOR_CHOICES.map((a) => a.id);
const SONNET_55_ADVISORS = ["fable", "claude-fable-5-1", "opus", "claude-opus-5-5", "sonnet", "claude-sonnet-5-5"];
const OPUS_ADVISORS = ["fable", "claude-fable-5-1", "opus", "claude-opus-5-5"];
const FABLE_ADVISORS = ["fable", "claude-fable-5-1"];

/**
 * Model ids and aliases accepted by claude 2.1.282 (verified in the installed binary on 2026-09-30), plus Sonnet 5.5
 * (claude 2.1.284+) and Haiku 5.5 (2.1.293+) from the docs on 2026-10-09: an older CLI runs them as unrecognized
 * models (no advisor attached, 32k output cap). Aliases follow the latest model of each family (from 2.1.293:
 * sonnet = Sonnet 5.5, haiku = Haiku 5.5); `[1m]` selects the 1M-token context window (the 5.x models have it by
 * default). `advisors` lists the advisors each one accepts (the docs' pairing table).
 */
export const CLAUDE_MODEL_CHOICES: ModelChoice[] = [
  { id: "opus", label: "Opus (latest)", note: "alias", advisors: OPUS_ADVISORS },
  { id: "opus[1m]", label: "Opus (latest), 1M context", note: "alias", advisors: OPUS_ADVISORS },
  { id: "sonnet", label: "Sonnet (latest)", note: "alias", advisors: SONNET_55_ADVISORS },
  { id: "sonnet[1m]", label: "Sonnet (latest), 1M context", note: "alias", advisors: SONNET_55_ADVISORS },
  { id: "fable", label: "Fable (latest)", note: "alias", advisors: FABLE_ADVISORS },
  { id: "fable[1m]", label: "Fable (latest), 1M context", note: "alias", advisors: FABLE_ADVISORS },
  { id: "haiku", label: "Haiku (latest)", note: "alias; fastest and cheapest (Haiku 4.5 before claude 2.1.293)", efforts: [], advisors: ALL_ADVISORS },
  { id: "opusplan", label: "Opus to plan, Sonnet to execute", note: "alias", advisors: OPUS_ADVISORS },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", advisors: OPUS_ADVISORS },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "needs claude 2.1.284+", defaultEffort: "medium", advisors: SONNET_55_ADVISORS },
  { id: "claude-sonnet-5", label: "Claude Sonnet 5", advisors: ALL_ADVISORS },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "needs claude 2.1.293+; fastest and cheapest", defaultEffort: "medium", advisors: ALL_ADVISORS },
  { id: "claude-fable-5-1", label: "Claude Fable 5.1", advisors: ["fable", "claude-fable-5-1"] },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", efforts: [], advisors: ALL_ADVISORS },
];
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export function buildClaudeArgs(req: RunRequest, opts: { model?: string; effort?: string; advisor?: string; extraArgs?: string[] } = {}): string[] {
  const { policy } = req;
  const tools = new Set<string>();
  const allowed: string[] = [];
  if (policy.web === "search_and_fetch" && policy.network !== "none") {
    tools.add("WebSearch");
    tools.add("WebFetch");
    allowed.push("WebSearch", "WebFetch");
  } else if (policy.web === "fetch_only" && policy.network !== "none") {
    tools.add("WebFetch");
    allowed.push("WebFetch");
  }
  if (policy.writePaths.length > 0) {
    tools.add("Read");
    tools.add("Write");
    tools.add("Edit");
    for (const p of policy.writePaths) allowed.push(`Edit(./${normalizeRel(p)})`);
  }
  if (policy.shell) {
    tools.add("Bash");
    // A limited shell (the film studio's ./film): only these commands are allowed; dontAsk denies every other one.
    // Claude Code matches a rule against each part of a compound command, so `./film x && cat y` is denied.
    if (policy.allowedCommands?.length) for (const c of policy.allowedCommands) allowed.push(`Bash(${c})`, `Bash(${c} *)`);
    else allowed.push("Bash");
  }
  const args = [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--restricted",
    "--safe-mode",
    "--no-session-persistence",
    "--permission-mode", "dontAsk",
    "--permission-prompts", "none",
    "--tools", [...tools].join(","),
  ];
  if (req.limits.maxTurns) args.push("--max-turns", String(req.limits.maxTurns));
  if (req.limits.maxUsd) args.push("--max-budget-usd", String(req.limits.maxUsd));
  const model = req.model ?? opts.model;
  if (model) args.push("--model", model);
  const effort = req.effort ?? opts.effort;
  if (effort) args.push("--effort", effort);
  const advisor = req.advisor ?? opts.advisor;
  if (advisor && advisor !== ADVISOR_OFF) args.push("--advisor", advisor);
  if (opts.extraArgs?.length) args.push(...opts.extraArgs);
  // Variadic option last so it cannot swallow other flags.
  if (allowed.length) args.push("--allowedTools", ...allowed);
  return args;
}

export function claudeCheckPolicy(policy: PermissionPolicy): PolicyReport {
  const gaps: string[] = [];
  if (policy.shell && !(policy.allowedCommands?.length && !policy.credentials.length)) {
    // The OS sandbox for Bash (settings.sandbox) is not mapped/verified yet; Build (M5) will add it. A shell limited to
    // given commands (permission rules, enforced by Claude Code) with no credentials in its environment needs none:
    // the film studio's ./film only hands requests to the worker. With credentials (Deploy) it stays a gap.
    gaps.push("shell is not sandboxed by this adapter yet (write paths and network are not enforced for shell commands)");
  }
  if (policy.web !== "none" && policy.network === "none") {
    gaps.push('policy asks for web access with network "none"; web tools are disabled');
  }
  return { enforced: gaps.length === 0, gaps };
}

interface ExitInfo {
  code: number | null;
  timedOut: boolean;
  aborted: boolean;
  spawnError?: string;
  stderrTail: string;
  timeoutSec?: number;
}

/** Pure parser for `--output-format stream-json` lines. Unit-tested against real captures. */
export class ClaudeStreamParser {
  model?: string;
  lastRateLimit?: RateLimitInfo;
  apiError?: { error?: string; status?: number; text?: string };
  result?: Record<string, unknown>;
  turns = 0;
  private toolNames = new Map<string, string>();
  private usage = new Map<string, { input: number; output: number; cached: number }>();

  constructor(
    private readonly workdir: string,
    private readonly patterns: readonly ErrorPattern[] = CLAUDE_CODE_ERROR_PATTERNS,
  ) {}

  push(line: string): RunEvent[] {
    const d = tryParseJson(line);
    if (!isRecord(d)) return [];
    const type = str(d.type);
    const events: RunEvent[] = [];

    if (type === "system" && d.subtype === "init") {
      this.model = str(d.model);
      events.push({ type: "meta", model: this.model, sessionId: str(d.session_id) });
    } else if (type === "rate_limit_event" && isRecord(d.rate_limit_info)) {
      this.lastRateLimit = toRateLimitInfo(d.rate_limit_info);
      events.push({ type: "meta", rateLimit: this.lastRateLimit });
    } else if (type === "assistant" && isRecord(d.message)) {
      const msg = d.message;
      const content = Array.isArray(msg.content) ? msg.content : [];
      const errorCode = str(d.error);
      if (errorCode || d.is_api_error_message === true || d.isApiErrorMessage === true) {
        const text = content.map((c) => (isRecord(c) ? str(c.text) : undefined)).filter(Boolean).join("\n");
        this.apiError = { error: errorCode, status: num(d.apiErrorStatus) ?? num(d.api_error_status), text };
        return events; // synthetic error message: reported once as an error event at the end
      }
      for (const c of content) {
        if (!isRecord(c)) continue;
        if (c.type === "text" && str(c.text)?.trim()) events.push({ type: "message", text: str(c.text)!.trim() });
        else if (c.type === "tool_use") {
          const name = str(c.name) ?? "tool";
          if (str(c.id)) this.toolNames.set(str(c.id)!, name);
          events.push({ type: "tool", name, summary: summarizeToolInput(c.input, this.workdir) });
        }
      }
      const id = str(msg.id);
      if (id && isRecord(msg.usage) && !this.usage.has(id)) {
        const u = msg.usage;
        const cached = num(u.cache_read_input_tokens) ?? 0;
        const input = (num(u.input_tokens) ?? 0) + (num(u.cache_creation_input_tokens) ?? 0) + cached;
        this.usage.set(id, { input, output: num(u.output_tokens) ?? 0, cached });
        this.turns = this.usage.size;
        events.push(this.cumulativeUsage());
      }
    } else if (type === "user" && isRecord(d.message) && Array.isArray(d.message.content)) {
      for (const c of d.message.content) {
        if (!isRecord(c) || c.type !== "tool_result" || c.is_error !== true) continue;
        const name = this.toolNames.get(str(c.tool_use_id) ?? "") ?? "tool";
        const text = typeof c.content === "string" ? c.content : JSON.stringify(c.content);
        events.push({ type: "tool", name, summary: `✗ ${truncate(relativize(text, this.workdir), 240)}` });
      }
    } else if (type === "result") {
      this.result = d;
      const u = isRecord(d.usage) ? d.usage : {};
      const cached = num(u.cache_read_input_tokens) ?? 0;
      events.push({
        type: "usage",
        inputTokens: (num(u.input_tokens) ?? 0) + (num(u.cache_creation_input_tokens) ?? 0) + cached,
        outputTokens: num(u.output_tokens) ?? 0,
        cachedInputTokens: cached,
        usd: num(d.total_cost_usd),
        turns: num(d.num_turns),
      });
    }
    return events;
  }

  private cumulativeUsage(): RunEvent {
    let input = 0;
    let output = 0;
    let cached = 0;
    for (const u of this.usage.values()) {
      input += u.input;
      output += u.output;
      cached += u.cached;
    }
    return { type: "usage", inputTokens: input, outputTokens: output, cachedInputTokens: cached, turns: this.turns };
  }

  /** Final events once the process has exited. The last event is always `result`. */
  finish(exit: ExitInfo, outputPath: string, now: Date = new Date()): RunEvent[] {
    const out: RunEvent[] = [];
    const fail = (kind: RunErrorKind, raw: string, extra: { retryAt?: string; code?: "max_turns" | "max_budget" | "aborted" | "spawn_failed" } = {}) => {
      out.push({ type: "error", kind, raw: truncate(raw, 4000), ...extra });
      out.push({ type: "result", ok: false, outputPath: existsSync(outputPath) ? outputPath : undefined });
      return out;
    };
    if (exit.aborted) return fail("unknown", "run aborted", { code: "aborted" });
    if (exit.timedOut) return fail("timeout", `timed out after ${exit.timeoutSec}s`);
    if (exit.spawnError) return fail("crash", `could not start claude: ${exit.spawnError}`, { code: "spawn_failed" });

    const r = this.result;
    if (r && r.is_error !== true && exit.code === 0) {
      out.push({ type: "result", ok: true, outputPath: existsSync(outputPath) ? outputPath : undefined });
      return out;
    }

    const errors = r && Array.isArray(r.errors) ? r.errors.filter((e) => typeof e === "string").join("\n") : "";
    const raw = [str(r?.result), errors, this.apiError?.text, exit.stderrTail].filter(Boolean).join("\n") || `claude exited with code ${exit.code}`;
    const subtype = str(r?.subtype) ?? "";
    const terminal = str(r?.terminal_reason) ?? "";
    if (subtype === "error_max_turns" || terminal === "max_turns") return fail("unknown", raw, { code: "max_turns" });
    if (subtype === "error_max_budget_usd" || terminal.includes("budget")) return fail("unknown", raw, { code: "max_budget" });

    if (this.lastRateLimit?.status === "rejected") {
      return fail("quota", raw, { retryAt: this.lastRateLimit.resetsAt ?? parseRetryAt(raw, now) });
    }
    const status = this.apiError?.status ?? num(r?.api_error_status);
    let kind: RunErrorKind | undefined;
    if (this.apiError?.error === "authentication_failed" || status === 401) kind = "auth";
    kind ??= matchErrorKind(raw, this.patterns);
    if (!kind && (status === 429 || status === 529)) kind = "rate_limit";
    kind ??= r ? "unknown" : "crash";
    return fail(kind, raw, { retryAt: kind === "quota" || kind === "rate_limit" ? parseRetryAt(raw, now) : undefined });
  }
}

function toRateLimitInfo(info: Record<string, unknown>): RateLimitInfo {
  const epochIso = (v: unknown) => (num(v) ? new Date(num(v)! * 1000).toISOString() : undefined);
  const windows: RateLimitInfo["windows"] = {};
  if (isRecord(info.unifiedWindows)) {
    for (const [name, w] of Object.entries(info.unifiedWindows)) {
      if (isRecord(w)) windows[name] = { utilization: num(w.utilization), resetsAt: epochIso(w.resetsAt) };
    }
  }
  return {
    status: str(info.status),
    type: str(info.rateLimitType),
    resetsAt: epochIso(info.resetsAt),
    windows: Object.keys(windows).length ? windows : undefined,
  };
}

/** Per-response output cap passed to the CLI (CLAUDE_CODE_MAX_OUTPUT_TOKENS, named in its own error message). */
export const CLAUDE_MAX_OUTPUT_TOKENS = "64000";

export class ClaudeCodeRunner implements AgentRunner {
  readonly id: string;
  readonly adapter = "claude-code" as const;
  private readonly command: string;
  private readonly patterns: ErrorPattern[];
  private readonly harnessEnv: string[];
  private version?: string;

  constructor(private readonly opts: ClaudeCodeOptions = {}) {
    this.id = opts.id ?? "claude-code";
    this.command = opts.command ?? "claude";
    this.patterns = opts.errorPatterns?.length ? opts.errorPatterns : CLAUDE_CODE_ERROR_PATTERNS;
    this.harnessEnv = opts.harnessEnv ?? DEFAULT_HARNESS_ENV;
  }

  private env(credentials: string[] = [], tmpDir?: string): Record<string, string> {
    return buildClaudeEnv({ ...this.opts, harnessEnv: this.harnessEnv }, credentials, tmpDir);
  }

  async detect(): Promise<DetectResult> {
    let env: Record<string, string>;
    try { env = this.env(); } catch (err) {
      return { installed: false, authenticated: false, detail: (err as Error).message };
    }
    const v = await runCapture(this.command, ["--version"], { cwd: os.tmpdir(), env, timeoutMs: 15_000 });
    if (v.spawnError || v.code !== 0) return { installed: false, authenticated: false, detail: v.spawnError ?? truncate(v.stderr, 200) };
    this.version = /(\d+\.\d+\.\d+)/.exec(v.stdout)?.[1] ?? v.stdout.trim();
    const a = await runCapture(this.command, ["auth", "status"], { cwd: os.tmpdir(), env, timeoutMs: 20_000 });
    const status = tryParseJson(a.stdout);
    if (!isRecord(status)) return { installed: true, authenticated: false, version: this.version, detail: "could not read `claude auth status`" };
    const loggedIn = status.loggedIn === true;
    const method = str(status.authMethod) ?? "unknown";
    const billing: Billing = method === "claude.ai" ? "subscription" : /api|console/i.test(method) ? "api" : "unknown";
    const plan = str(status.subscriptionType);
    // Deliberately drop email / org fields.
    return {
      installed: true,
      authenticated: loggedIn,
      version: this.version,
      billing,
      detail: loggedIn ? `logged in via ${method}${plan ? ` (${plan})` : ""}` : "not logged in — run `claude auth login`",
    };
  }

  capabilities(): Capabilities {
    return {
      webSearch: true,
      webFetch: true,
      shell: true,
      fileWrite: true,
      networkControl: false,
      sandboxEnforcement: true,
      streamingJson: true,
      nativeStructuredOutput: true,
      costReporting: true,
      tokenReporting: true,
    };
  }

  checkPolicy(policy: PermissionPolicy): PolicyReport {
    return claudeCheckPolicy(policy);
  }

  async modelOptions(): Promise<ModelOptions> {
    return { models: CLAUDE_MODEL_CHOICES, efforts: CLAUDE_EFFORTS, advisors: CLAUDE_ADVISOR_CHOICES, allowCustom: true, source: "claude 2.1.282; the 5.5 models from the docs" };
  }

  async *run(req: RunRequest): AsyncIterable<RunEvent> {
    const parser = new ClaudeStreamParser(req.workdir, this.patterns);
    const stderr = new TailBuffer(40);
    const args = buildClaudeArgs(req, { model: this.opts.model, effort: this.opts.effort, advisor: this.opts.advisor, extraArgs: this.opts.extraArgs });
    let env: Record<string, string>;
    try { env = this.env(req.policy.credentials, ensureRunTmp(req.workdir)); } catch (err) {
      yield { type: "error", kind: "auth", raw: (err as Error).message };
      yield { type: "result", ok: false };
      return;
    }
    // The CLI caps one response at 32k output tokens for models it doesn't know yet (seen with claude-haiku-5-5 on
    // 2.1.282: "exceeded the 32000 output token maximum", tagged unrecognized_model), and a run that hits it is lost
    // whole. Raise it unless you set it yourself.
    env.CLAUDE_CODE_MAX_OUTPUT_TOKENS ??= CLAUDE_MAX_OUTPUT_TOKENS;
    // "off" must also beat an `advisorModel` saved in the user's settings (the flag has no off value).
    if ((req.advisor ?? this.opts.advisor) === ADVISOR_OFF) env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL = "1";
    for await (const ev of spawnLines({
      command: this.command,
      args,
      cwd: req.workdir,
      env,
      stdin: req.prompt,
      timeoutMs: req.limits.timeoutSec === undefined ? undefined : req.limits.timeoutSec * 1000,
      signal: req.signal,
      onSpawn: req.onProcess,
    })) {
      if (ev.type === "stdout") yield* parser.push(ev.line);
      else if (ev.type === "stderr") stderr.push(ev.line);
      else {
        yield* parser.finish(
          { code: ev.code, timedOut: ev.timedOut, aborted: ev.aborted, spawnError: ev.spawnError, stderrTail: stderr.text(), timeoutSec: req.limits.timeoutSec },
          req.outputPath,
        );
      }
    }
  }
}
