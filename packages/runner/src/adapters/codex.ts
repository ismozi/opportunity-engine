import { existsSync } from "node:fs";
import os from "node:os";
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
  RunErrorKind,
  RunEvent,
  RunRequest,
} from "../types";
import { TailBuffer, ensureRunTmp, isRecord, num, relativize, str, truncate, tryParseJson } from "../util";

/**
 * Codex adapter. Verified against codex-cli 0.159.2 (see packages/runner/test/fixtures/codex/):
 *   codex exec --json --skip-git-repo-check --ephemeral --ignore-user-config --ignore-rules
 *              --sandbox workspace-write -C <workdir> -c web_search="live"|"disabled" -c project_doc_max_bytes=0
 *              -c sandbox_workspace_write.exclude_slash_tmp=true -c sandbox_workspace_write.exclude_tmpdir_env_var=true
 *              -c sandbox_workspace_write.network_access=<bool> --disable <feature>…  -      (prompt on stdin)
 * Findings from real runs:
 * - `--disable shell_tool --disable unified_exec` removes the shell entirely; file writes still work (apply_patch).
 * - workspace-write allows /tmp and $TMPDIR by default; the two `exclude_*` settings are required, after which a
 *   write outside the workdir is rejected ("patch rejected: writing outside of the project").
 * - Writes are confined to the workdir, not to individual files (reported as a policy gap).
 * - `--ignore-user-config` keeps the user's plugins/MCP servers/model settings out of pipeline runs.
 * - Transient `{"type":"error","message":"Reconnecting... n/5 (...)"}` lines are not terminal; `turn.failed` is.
 */

export const CODEX_ERROR_PATTERNS: ErrorPattern[] = [
  {
    kind: "auth",
    pattern: String.raw`401 Unauthorized|Missing bearer|Not logged in|codex login|refresh token|token (?:has )?expired|invalid_api_key|Incorrect API key`,
  },
  {
    kind: "quota",
    pattern: String.raw`You've hit your usage limit|usage_limit_exceeded|Quota exceeded|insufficient_quota|exceeded your current quota|Upgrade to (?:Plus|Pro)`,
  },
  { kind: "rate_limit", pattern: String.raw`\b429\b|Too Many Requests|rate[_ ]limit` },
];

/** Features that would give the agent reach beyond the policy (connectors, browser, computer use, plugins). */
const ALWAYS_DISABLED_FEATURES = [
  "apps",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "in_app_browser",
  "image_generation",
  "plugins",
  "hooks",
];
const SHELL_FEATURES = ["shell_tool", "unified_exec"];

export interface CodexOptions {
  id?: string;
  command?: string;
  model?: string;
  /** model_reasoning_effort, e.g. "low" … "ultra" (depends on the model). Unset = Codex default. */
  reasoningEffort?: string;
  errorPatterns?: ErrorPattern[];
  harnessEnv?: string[];
  extraArgs?: string[];
  parentEnv?: NodeJS.ProcessEnv;
}

const DEFAULT_HARNESS_ENV = ["CODEX_HOME", "OPENAI_API_KEY", "CODEX_API_KEY"];

export const CODEX_EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/** Parses `codex debug models` (the CLI's model catalog). Only models marked visible are offered. */
export function parseCodexCatalog(json: string): ModelChoice[] {
  const data = tryParseJson(json);
  const models = isRecord(data) && Array.isArray(data.models) ? data.models : [];
  const out: ModelChoice[] = [];
  for (const m of models) {
    if (!isRecord(m) || m.visibility !== "list" || !str(m.slug)) continue;
    const efforts = Array.isArray(m.supported_reasoning_levels)
      ? m.supported_reasoning_levels.map((e) => (isRecord(e) ? str(e.effort) : str(e))).filter((e): e is string => !!e)
      : undefined;
    out.push({ id: str(m.slug)!, label: str(m.display_name) ?? str(m.slug)!, efforts, defaultEffort: str(m.default_reasoning_level), note: str(m.description)?.slice(0, 120) });
  }
  return out;
}

export function buildCodexArgs(
  req: RunRequest,
  opts: { model?: string; reasoningEffort?: string; extraArgs?: string[]; knownFeatures?: ReadonlySet<string> } = {},
): string[] {
  const { policy } = req;
  // Codex's web tool always offers search and page opening together; fetch_only maps to it (reported as a gap).
  const web = policy.web !== "none" && policy.network !== "none";
  const args = [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--sandbox", "workspace-write",
    "-C", req.workdir,
    "-c", `web_search="${web ? "live" : "disabled"}"`,
    "-c", "project_doc_max_bytes=0",
    "-c", "sandbox_workspace_write.exclude_slash_tmp=true",
    "-c", "sandbox_workspace_write.exclude_tmpdir_env_var=true",
    "-c", `sandbox_workspace_write.network_access=${policy.network === "full"}`,
  ];
  const disable = [...ALWAYS_DISABLED_FEATURES, ...(policy.shell ? [] : SHELL_FEATURES)];
  for (const f of disable) {
    if (!opts.knownFeatures || opts.knownFeatures.has(f)) args.push("--disable", f);
  }
  const model = req.model ?? opts.model;
  if (model) args.push("-m", model);
  const effort = req.effort ?? opts.reasoningEffort;
  if (effort) args.push("-c", `model_reasoning_effort="${effort.replace(/[^a-z]/gi, "")}"`);
  if (opts.extraArgs?.length) args.push(...opts.extraArgs);
  args.push("-"); // prompt from stdin
  return args;
}

export function codexCheckPolicy(policy: PermissionPolicy): PolicyReport {
  const gaps: string[] = [];
  const onlyWorkdir = policy.writePaths.every((p) => !p.includes(".."));
  if (policy.writePaths.length > 0) {
    gaps.push("writes are confined to the whole workdir, not to the listed paths");
  }
  if (!onlyWorkdir) gaps.push("write paths outside the workdir cannot be granted");
  if (policy.web !== "none" && policy.network === "none") {
    gaps.push('policy asks for web access with network "none"; web search is disabled');
  }
  if (policy.web === "fetch_only") {
    gaps.push("cannot limit the web to opening pages: the web tool can also search");
  }
  if (policy.shell && policy.network === "web_only") {
    gaps.push("shell commands get no network (web_only is enforced as no network for shell)");
  }
  if (policy.shell && policy.allowedCommands?.length) {
    gaps.push(`cannot limit the shell to specific commands (${policy.allowedCommands.join(", ")})`);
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
  maxTurnsHit?: number;
}

/** Pure parser for `codex exec --json` JSONL. Unit-tested against real captures. */
export class CodexStreamParser {
  failed?: string;
  lastError?: string;
  lastTransient?: string;
  completedTurn = false;
  toolCalls = 0;

  constructor(
    private readonly workdir: string,
    private readonly patterns: readonly ErrorPattern[] = CODEX_ERROR_PATTERNS,
  ) {}

  push(line: string): RunEvent[] {
    const d = tryParseJson(line);
    if (!isRecord(d)) return [];
    const type = str(d.type);
    const events: RunEvent[] = [];
    if (type === "thread.started") {
      events.push({ type: "meta", sessionId: str(d.thread_id) });
    } else if (type === "item.completed" && isRecord(d.item)) {
      const it = d.item;
      const itemType = str(it.type);
      if (itemType === "agent_message" && str(it.text)?.trim()) {
        events.push({ type: "message", text: str(it.text)!.trim() });
      } else if (itemType === "web_search") {
        this.toolCalls++;
        const action = isRecord(it.action) ? it.action : {};
        const what = str(action.query) ?? str(action.url) ?? str(it.query) ?? str(action.type) ?? "";
        events.push({ type: "tool", name: "web_search", summary: truncate(`${str(action.type) ?? "search"}: ${what}`, 240) });
      } else if (itemType === "file_change") {
        this.toolCalls++;
        const changes = Array.isArray(it.changes) ? it.changes : [];
        const summary = changes
          .map((c) => (isRecord(c) ? `${str(c.kind) ?? "change"} ${relativize(str(c.path) ?? "", this.workdir)}` : ""))
          .join(", ");
        events.push({ type: "tool", name: "file_change", summary: truncate(`${summary} (${str(it.status) ?? "?"})`, 240) });
      } else if (itemType === "command_execution") {
        this.toolCalls++;
        const cmd = relativize(str(it.command) ?? "", this.workdir);
        events.push({ type: "tool", name: "shell", summary: truncate(`${cmd} → exit ${num(it.exit_code) ?? "?"}`, 240) });
      } else if (itemType === "mcp_tool_call") {
        this.toolCalls++;
        events.push({ type: "tool", name: `${str(it.server) ?? "mcp"}.${str(it.tool) ?? "tool"}`, summary: str(it.status) ?? "" });
      }
    } else if (type === "error") {
      const message = str(d.message) ?? "";
      if (/^Reconnecting\.\.\./.test(message)) this.lastTransient = message;
      else this.lastError = message;
    } else if (type === "turn.completed") {
      this.completedTurn = true;
      const u = isRecord(d.usage) ? d.usage : {};
      events.push({
        type: "usage",
        inputTokens: num(u.input_tokens),
        cachedInputTokens: num(u.cached_input_tokens),
        outputTokens: num(u.output_tokens),
        turns: this.toolCalls,
      });
    } else if (type === "turn.failed") {
      const err = isRecord(d.error) ? str(d.error.message) : undefined;
      this.failed = err ?? "turn failed";
    }
    return events;
  }

  finish(exit: ExitInfo, outputPath: string, now: Date = new Date()): RunEvent[] {
    const out: RunEvent[] = [];
    const fail = (kind: RunErrorKind, raw: string, extra: { retryAt?: string; code?: "max_turns" | "max_budget" | "aborted" | "spawn_failed" } = {}) => {
      out.push({ type: "error", kind, raw: truncate(raw, 4000), ...extra });
      out.push({ type: "result", ok: false, outputPath: existsSync(outputPath) ? outputPath : undefined });
      return out;
    };
    if (exit.maxTurnsHit) return fail("unknown", `stopped after ${exit.maxTurnsHit} tool calls (max turns)`, { code: "max_turns" });
    if (exit.aborted) return fail("unknown", "run aborted", { code: "aborted" });
    if (exit.timedOut) return fail("timeout", `timed out after ${exit.timeoutSec}s`);
    if (exit.spawnError) return fail("crash", `could not start codex: ${exit.spawnError}`, { code: "spawn_failed" });
    if (!this.failed && exit.code === 0 && this.completedTurn) {
      out.push({ type: "result", ok: true, outputPath: existsSync(outputPath) ? outputPath : undefined });
      return out;
    }
    const raw = [this.failed, this.lastError, exit.stderrTail].filter(Boolean).join("\n") || `codex exited with code ${exit.code}`;
    const kind = matchErrorKind(raw, this.patterns) ?? (this.failed || this.lastError ? "unknown" : "crash");
    return fail(kind, raw, { retryAt: kind === "quota" || kind === "rate_limit" ? parseRetryAt(raw, now) : undefined });
  }
}

export class CodexRunner implements AgentRunner {
  readonly id: string;
  readonly adapter = "codex" as const;
  private readonly command: string;
  private readonly patterns: ErrorPattern[];
  private readonly harnessEnv: string[];
  private knownFeatures?: Set<string>;
  private catalog?: { at: number; models: ModelChoice[] };

  constructor(private readonly opts: CodexOptions = {}) {
    this.id = opts.id ?? "codex";
    this.command = opts.command ?? "codex";
    this.patterns = opts.errorPatterns?.length ? opts.errorPatterns : CODEX_ERROR_PATTERNS;
    this.harnessEnv = opts.harnessEnv ?? DEFAULT_HARNESS_ENV;
  }

  private env(credentials: string[] = [], tmpDir?: string): Record<string, string> {
    return buildAgentEnv({ parentEnv: this.opts.parentEnv ?? process.env, harnessEnv: this.harnessEnv, credentials, tmpDir });
  }

  async detect(): Promise<DetectResult> {
    const env = this.env();
    const cwd = os.tmpdir();
    const v = await runCapture(this.command, ["--version"], { cwd, env, timeoutMs: 15_000 });
    if (v.spawnError || v.code !== 0) return { installed: false, authenticated: false, detail: v.spawnError ?? truncate(v.stderr, 200) };
    const version = /(\d+\.\d+\.\d+)/.exec(v.stdout)?.[1] ?? v.stdout.trim();
    const features = await runCapture(this.command, ["features", "list"], { cwd, env, timeoutMs: 20_000 });
    if (features.code === 0) {
      this.knownFeatures = new Set(features.stdout.split("\n").map((l) => l.trim().split(/\s+/)[0]!).filter(Boolean));
    }
    const s = await runCapture(this.command, ["login", "status"], { cwd, env, timeoutMs: 20_000 });
    const text = `${s.stdout}\n${s.stderr}`;
    const loggedIn = s.code === 0 && /logged in/i.test(text);
    const billing: Billing = /chatgpt/i.test(text) ? "subscription" : /api key/i.test(text) ? "api" : "unknown";
    return {
      installed: true,
      authenticated: loggedIn,
      version,
      billing: loggedIn ? billing : undefined,
      detail: loggedIn ? truncate(s.stdout.trim().split("\n")[0] ?? "logged in", 120) : "not logged in — run `codex login`",
    };
  }

  capabilities(): Capabilities {
    return {
      webSearch: true,
      webFetch: true, // the web_search tool can open pages
      shell: true,
      fileWrite: true,
      networkControl: true,
      sandboxEnforcement: true,
      streamingJson: true,
      nativeStructuredOutput: true, // --output-schema
      costReporting: false,
      tokenReporting: true,
    };
  }

  checkPolicy(policy: PermissionPolicy): PolicyReport {
    return codexCheckPolicy(policy);
  }

  async modelOptions(): Promise<ModelOptions> {
    if (!this.catalog || Date.now() - this.catalog.at > 10 * 60_000) {
      const r = await runCapture(this.command, ["debug", "models"], { cwd: os.tmpdir(), env: this.env(), timeoutMs: 20_000 });
      const models = r.code === 0 ? parseCodexCatalog(r.stdout) : [];
      if (models.length) this.catalog = { at: Date.now(), models };
    }
    return {
      models: this.catalog?.models ?? [],
      efforts: CODEX_EFFORTS,
      allowCustom: true,
      source: this.catalog ? "live from `codex debug models`" : "catalog unavailable (is codex installed?)",
    };
  }

  async *run(req: RunRequest): AsyncIterable<RunEvent> {
    if (!this.knownFeatures) await this.detect().catch(() => undefined);
    const parser = new CodexStreamParser(req.workdir, this.patterns);
    const stderr = new TailBuffer(40);
    const args = buildCodexArgs(req, {
      model: this.opts.model,
      reasoningEffort: this.opts.reasoningEffort,
      extraArgs: this.opts.extraArgs,
      knownFeatures: this.knownFeatures,
    });
    // Codex has no max-turns flag: count tool calls and stop the process ourselves.
    const turnsAbort = new AbortController();
    const signal = req.signal ? AbortSignal.any([req.signal, turnsAbort.signal]) : turnsAbort.signal;
    let maxTurnsHit: number | undefined;
    const env = this.env(req.policy.credentials, ensureRunTmp(req.workdir));
    for await (const ev of spawnLines({
      command: this.command,
      args,
      cwd: req.workdir,
      env,
      stdin: req.prompt,
      timeoutMs: req.limits.timeoutSec === undefined ? undefined : req.limits.timeoutSec * 1000,
      signal,
      onSpawn: req.onProcess,
    })) {
      if (ev.type === "stdout") {
        yield* parser.push(ev.line);
        if (req.limits.maxTurns && parser.toolCalls > req.limits.maxTurns && !maxTurnsHit) {
          maxTurnsHit = req.limits.maxTurns;
          turnsAbort.abort();
        }
      } else if (ev.type === "stderr") stderr.push(ev.line);
      else {
        yield* parser.finish(
          {
            code: ev.code,
            timedOut: ev.timedOut,
            aborted: ev.aborted && !maxTurnsHit,
            spawnError: ev.spawnError,
            stderrTail: stderr.text(),
            timeoutSec: req.limits.timeoutSec,
            maxTurnsHit,
          },
          req.outputPath,
        );
      }
    }
  }
}
