import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { matchErrorKind, parseRetryAt } from "../classify";
import { buildAgentEnv } from "../env";
import { killProcessTree, runCapture, spawnLines } from "../spawn";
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
  RunErrorCode,
  RunErrorKind,
  RunEvent,
  RunRequest,
} from "../types";
import { TailBuffer, ensureRunTmp, isRecord, num, relativize, str, summarizeToolInput, truncate, tryParseJson } from "../util";

/**
 * OpenCode adapter (OpenCode Go and any other provider OpenCode can reach). Verified against opencode 2.0.20 (see
 * packages/runner/test/fixtures/opencode/):
 *   opencode run --standalone --format json --agent oe-run --title <t> --model <provider/model#variant>   (prompt on stdin)
 * with this environment on top of the allow-listed one:
 *   OPENCODE_CONFIG_CONTENT=<config from buildOpenCodeConfig()>  XDG_CONFIG_HOME=<workdir>/.tmp/opencode-config
 *   OPENCODE_DISABLE_PROJECT_CONFIG=1  OPENCODE_DISABLE_AUTOUPDATE=1
 * Findings from real runs:
 * - `--standalone` runs a private server with our environment. Without it the CLI starts or joins the user's shared
 *   background service, which has its own environment and config (guardrail 10 would not hold).
 * - Permissions are ordered rules, last match wins. A leading `* * deny` plus explicit allows means nothing ever
 *   resolves to "ask"; denied tools are either not offered (shell) or fail with "Permission denied: <action>".
 *   Reads outside the workdir fail on `external_directory`.
 * - The isolated XDG_CONFIG_HOME + OPENCODE_DISABLE_PROJECT_CONFIG keep the user's global/project config, AGENTS.md,
 *   plugins and MCP servers out of pipeline runs. Credentials live in the data dir (SQLite), which stays shared, so
 *   the user's `opencode auth login` is reused. Skills under ~/.claude/skills are still discovered but `skill` is denied.
 * - Web search needs a provider; TinyFish works keyless, so it is the default (`websearch.provider`).
 * - The agent's `steps` limit ends the run with exit 0 and a summary instead of an error: detected as max turns.
 * - The JSON stream omits the last step's `step_finish`, so exact totals come from `opencode session export`. The
 *   session is then deleted so pipeline runs don't fill the user's OpenCode history.
 * - Bun unpacks ~15 MB of native libraries into TMPDIR on every start; they are removed after the run.
 * - `opencode models --standalone` prints nothing on a cold server (the catalog loads lazily), so the model list is
 *   read from a short-lived `opencode serve` instead.
 */

/** Our own primary agent, defined in the injected config (never the user's `build` agent). */
export const OPENCODE_AGENT = "oe-run";

export const OPENCODE_ERROR_PATTERNS: ErrorPattern[] = [
  { kind: "auth", pattern: String.raw`provider\.auth|provider\.no-route|Invalid API key|Model unavailable|\b401\b|Unauthorized` },
  { kind: "quota", pattern: String.raw`provider\.quota|insufficient[-_\s]?quota|quota[-_\s]?exceeded|budget exceeded|usage limit|limit reached` },
  { kind: "rate_limit", pattern: String.raw`provider\.rate-limit|\b429\b|Too Many Requests|rate[-_\s]?limit` },
];

/** Fallback when the catalog can't be read. Each model lists its own variants. */
export const OPENCODE_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Providers whose billing we know: Go is a subscription with dollar-denominated limits, Zen is pay-as-you-go. */
const PROVIDER_BILLING: Record<string, Billing> = { "opencode-go": "subscription", opencode: "api" };

export interface OpenCodeOptions {
  id?: string;
  command?: string;
  /** "provider/model". A bare model id gets `provider/` prepended. */
  model?: string;
  /** Model variant (OpenCode's reasoning level), appended as `#variant`. */
  effort?: string;
  /** e.g. "opencode-go": prefixes bare model ids, filters the model list, decides "authenticated". */
  provider?: string;
  /** Web search provider (exa, firecrawl, parallel, tavily, tinyfish, random). Default tinyfish (keyless). */
  websearch?: string;
  errorPatterns?: ErrorPattern[];
  harnessEnv?: string[];
  extraArgs?: string[];
  parentEnv?: NodeJS.ProcessEnv;
}

/** OPENCODE_API_KEY connects Go/Zen without a saved login; the search keys enable other web search providers. */
const DEFAULT_HARNESS_ENV = [
  "OPENCODE_API_KEY",
  "OPENCODE_DB",
  "XDG_DATA_HOME",
  "EXA_API_KEY",
  "FIRECRAWL_API_KEY",
  "PARALLEL_API_KEY",
  "TAVILY_API_KEY",
  "TINYFISH_API_KEY",
];

interface Rule {
  action: string;
  resource: string;
  effect: "allow" | "deny";
}

/** Policy write paths are relative globs; OpenCode's `*` already spans directories. */
function toPattern(p: string): string {
  return p.replace(/^\.?\/+/, "").replace(/\*\*\/?/g, "*").replace(/\*{2,}/g, "*");
}

function webAccess(policy: PermissionPolicy): { fetch: boolean; search: boolean } {
  const net = policy.network !== "none";
  return { fetch: net && policy.web !== "none", search: net && policy.web === "search_and_fetch" };
}

/** Maps the neutral policy to an OpenCode config (injected through OPENCODE_CONFIG_CONTENT). */
export function buildOpenCodeConfig(req: RunRequest, opts: { websearch?: string } = {}): Record<string, unknown> {
  const { policy } = req;
  const rules: Rule[] = [{ action: "*", resource: "*", effect: "deny" }];
  const allow = (action: string, resource = "*") => rules.push({ action, resource, effect: "allow" });
  // Reading stays inside the workdir: anything outside needs `external_directory`, which the first rule denies.
  allow("read");
  allow("glob");
  allow("grep");
  rules.push({ action: "read", resource: "*.env", effect: "deny" }, { action: "read", resource: "*.env.*", effect: "deny" });
  for (const p of policy.writePaths) allow("edit", toPattern(p));
  const web = webAccess(policy);
  if (web.fetch) allow("webfetch");
  if (web.search) allow("websearch");
  if (policy.shell) {
    if (policy.allowedCommands?.length) for (const c of policy.allowedCommands) allow("shell", `${c} *`);
    else allow("shell");
  }
  const agent: Record<string, unknown> = {
    description: "Opportunity Engine pipeline run",
    mode: "primary",
    permissions: rules,
  };
  if (req.limits.maxTurns) agent.steps = req.limits.maxTurns;
  return {
    $schema: "https://opencode.ai/config.json",
    default_agent: OPENCODE_AGENT,
    share: "disabled",
    snapshots: false,
    formatter: false,
    plugins: [],
    websearch: web.search ? { provider: opts.websearch ?? "tinyfish" } : false,
    // Top-level rules also bind OpenCode's helper agents (title, summary, compaction).
    permissions: [{ action: "*", resource: "*", effect: "deny" }],
    agents: { [OPENCODE_AGENT]: agent },
  };
}

/** `provider/model#variant`, or undefined to let OpenCode pick its default. */
export function openCodeModelArg(model: string | undefined, effort: string | undefined, provider?: string): string | undefined {
  if (!model) return undefined;
  let m = model.includes("/") || !provider ? model : `${provider}/${model}`;
  const variant = effort?.replace(/[^a-z0-9_-]/gi, "");
  if (variant && !m.includes("#")) m += `#${variant}`;
  return m;
}

export function buildOpenCodeArgs(req: RunRequest, opts: { model?: string; effort?: string; provider?: string; extraArgs?: string[] } = {}): string[] {
  const args = ["run", "--standalone", "--format", "json", "--agent", OPENCODE_AGENT, "--title", `Opportunity Engine: ${req.stage}`];
  const model = openCodeModelArg(req.model ?? opts.model, req.effort ?? opts.effort, opts.provider);
  if (model) args.push("--model", model);
  if (opts.extraArgs?.length) args.push(...opts.extraArgs);
  return args; // prompt on stdin
}

export function openCodeCheckPolicy(policy: PermissionPolicy): PolicyReport {
  const gaps: string[] = [];
  if (policy.writePaths.some((p) => p.includes(".."))) gaps.push("write paths outside the workdir cannot be granted");
  if (policy.web !== "none" && policy.network === "none") {
    gaps.push('policy asks for web access with network "none"; web tools are disabled');
  }
  if (policy.shell) {
    // Shell runs with the user's own file and network access; permission rules only filter the command text.
    gaps.push(
      policy.allowedCommands?.length
        ? `shell is limited to ${policy.allowedCommands.join(", ")} by a text pattern only, and is not sandboxed`
        : "shell is not sandboxed (write paths and network are not enforced for shell commands)",
    );
  }
  return { enforced: gaps.length === 0, gaps };
}

/** Reads `opencode auth list --format json`. Never returns labels or credential ids. */
export function parseOpenCodeAuth(json: string, provider?: string): { authenticated: boolean; billing?: Billing; detail: string } {
  const data = tryParseJson(json);
  const list = Array.isArray(data) ? data.filter(isRecord) : [];
  const connected = list.filter((i) => Array.isArray(i.connections) && i.connections.length > 0);
  const match = provider ? connected.find((i) => i.id === provider) : connected[0];
  if (!match) {
    return {
      authenticated: false,
      detail: provider ? `not connected to ${provider} — run \`opencode auth login ${provider}\`` : "no provider connected — run `opencode auth login`",
    };
  }
  const id = str(match.id) ?? "";
  const conn = (match.connections as unknown[]).find(isRecord) ?? {};
  const method = str(conn.method) ?? str(conn.type) ?? "unknown";
  const billing: Billing = PROVIDER_BILLING[id] ?? (method === "oauth" ? "subscription" : method === "key" || method === "environment" || conn.type === "environment" ? "api" : "unknown");
  const how = conn.type === "environment" ? "environment variable" : method === "key" ? "API key" : method;
  return { authenticated: true, billing, detail: `connected to ${str(match.name) ?? id} (${how})` };
}

/** Reads the `/api/model` list of a running server. */
export function parseOpenCodeModels(json: unknown, provider?: string): ModelChoice[] {
  const data = isRecord(json) && Array.isArray(json.data) ? json.data : [];
  const out: ModelChoice[] = [];
  for (const m of data) {
    if (!isRecord(m) || m.enabled === false || !str(m.id) || !str(m.providerID)) continue;
    if (provider && m.providerID !== provider) continue;
    const variants = Array.isArray(m.variants) ? m.variants.map((v) => (isRecord(v) ? str(v.id) : str(v))).filter((v): v is string => !!v) : [];
    const cost = Array.isArray(m.cost) && isRecord(m.cost[0]) ? m.cost[0] : undefined;
    const price = cost ? (num(cost.input) === 0 && num(cost.output) === 0 ? "free" : `$${num(cost.input) ?? "?"} / $${num(cost.output) ?? "?"} per M tokens`) : undefined;
    const status = str(m.status) && m.status !== "active" ? str(m.status) : undefined;
    out.push({
      id: `${m.providerID}/${m.id}`,
      label: provider ? (str(m.name) ?? str(m.id)!) : `${str(m.name) ?? m.id} (${m.providerID})`,
      efforts: variants,
      note: [price, status].filter(Boolean).join(", ") || undefined,
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

interface ExitInfo {
  code: number | null;
  timedOut: boolean;
  aborted: boolean;
  spawnError?: string;
  stderrTail: string;
  timeoutSec?: number;
  maxTurns?: number;
  /** Set when we stopped the run because its cost passed limits.maxUsd. */
  budgetHit?: number;
}

/** Pure parser for `opencode run --format json` lines. Unit-tested against real captures. */
export class OpenCodeStreamParser {
  sessionId?: string;
  steps = 0;
  toolCalls = 0;
  usd = 0;
  error?: Record<string, unknown>;
  private tokens = { input: 0, output: 0, cached: 0 };

  constructor(
    private readonly workdir: string,
    private readonly patterns: readonly ErrorPattern[] = OPENCODE_ERROR_PATTERNS,
    private readonly requestedModel?: string,
  ) {}

  push(line: string): RunEvent[] {
    const d = tryParseJson(line);
    if (!isRecord(d)) return [];
    const events: RunEvent[] = [];
    const sid = str(d.sessionID);
    if (sid && !this.sessionId) {
      this.sessionId = sid;
      events.push({ type: "meta", sessionId: sid, model: this.requestedModel });
    }
    const part = isRecord(d.part) ? d.part : {};
    switch (str(d.type)) {
      case "step_start":
        this.steps++;
        break;
      case "text": {
        const text = str(part.text)?.trim();
        if (text) events.push({ type: "message", text });
        break;
      }
      case "tool_use": {
        this.toolCalls++;
        const st = isRecord(part.state) ? part.state : {};
        const name = str(part.tool) ?? "tool";
        const target = summarizeToolInput(st.input, this.workdir);
        if (st.status === "error") {
          const why = truncate(relativize(str(st.error) ?? "failed", this.workdir), 200);
          events.push({ type: "tool", name, summary: `✗ ${why}${target ? ` · ${target}` : ""}` });
        } else events.push({ type: "tool", name, summary: target });
        break;
      }
      case "step_finish": {
        const t = isRecord(part.tokens) ? part.tokens : {};
        const cache = isRecord(t.cache) ? t.cache : {};
        const cached = num(cache.read) ?? 0;
        this.tokens.input += (num(t.input) ?? 0) + cached + (num(cache.write) ?? 0);
        this.tokens.output += (num(t.output) ?? 0) + (num(t.reasoning) ?? 0);
        this.tokens.cached += cached;
        this.usd += num(part.cost) ?? 0;
        events.push(this.usage());
        break;
      }
      case "error":
        this.error = isRecord(d.error) ? d.error : { message: String(d.error ?? "error") };
        break;
    }
    return events;
  }

  private usage(): RunEvent {
    return { type: "usage", inputTokens: this.tokens.input, outputTokens: this.tokens.output, cachedInputTokens: this.tokens.cached, usd: this.usd, turns: this.steps };
  }

  /** Exact totals from `opencode session export` (the stream misses the last step). */
  applyExport(json: string): RunEvent[] {
    const d = tryParseJson(json);
    const info = isRecord(d) && isRecord(d.info) ? d.info : undefined;
    if (!info) return [];
    const events: RunEvent[] = [];
    const m = isRecord(info.model) ? info.model : undefined;
    if (m && str(m.providerID) && str(m.id)) {
      const variant = str(m.variant) && m.variant !== "default" ? `#${m.variant}` : "";
      events.push({ type: "meta", model: `${m.providerID}/${m.id}${variant}` });
    }
    const t = isRecord(info.tokens) ? info.tokens : undefined;
    if (t) {
      const cache = isRecord(t.cache) ? t.cache : {};
      const cached = num(cache.read) ?? 0;
      this.tokens = {
        input: (num(t.input) ?? 0) + cached + (num(cache.write) ?? 0),
        output: (num(t.output) ?? 0) + (num(t.reasoning) ?? 0),
        cached,
      };
      this.usd = num(info.cost) ?? this.usd;
      events.push(this.usage());
    }
    return events;
  }

  finish(exit: ExitInfo, outputPath: string, now: Date = new Date()): RunEvent[] {
    const out: RunEvent[] = [];
    const fail = (kind: RunErrorKind, raw: string, extra: { retryAt?: string; code?: RunErrorCode } = {}) => {
      out.push({ type: "error", kind, raw: truncate(raw, 4000), ...extra });
      out.push({ type: "result", ok: false, outputPath: existsSync(outputPath) ? outputPath : undefined });
      return out;
    };
    if (exit.budgetHit !== undefined) return fail("unknown", `stopped at $${this.usd.toFixed(4)} (max budget $${exit.budgetHit})`, { code: "max_budget" });
    if (exit.aborted) return fail("unknown", "run aborted", { code: "aborted" });
    if (exit.timedOut) return fail("timeout", `timed out after ${exit.timeoutSec}s`);
    if (exit.spawnError) return fail("crash", `could not start opencode: ${exit.spawnError}`, { code: "spawn_failed" });
    if (this.error) {
      const type = str(this.error.type) ?? "";
      const status = num(this.error.status);
      const body = isRecord(this.error.response) ? str(this.error.response.body) : undefined;
      const raw = [`${type || "error"}: ${str(this.error.message) ?? ""}`, status ? `HTTP ${status}` : "", body, exit.stderrTail].filter(Boolean).join("\n");
      let kind: RunErrorKind | undefined;
      // A model that can't be routed is either a provider that isn't connected or a wrong model id: neither is fixed
      // by retrying on this harness, so it cools down like an auth failure.
      if (type === "provider.auth" || type === "provider.no-route") kind = "auth";
      else if (type === "provider.quota") kind = "quota";
      else if (type === "provider.rate-limit") kind = "rate_limit";
      else if (type === "provider.timeout") kind = "timeout";
      kind ??= matchErrorKind(raw, this.patterns) ?? "unknown";
      return fail(kind, raw, { retryAt: kind === "quota" || kind === "rate_limit" ? parseRetryAt(raw, now) : undefined });
    }
    if (exit.code === 0) {
      if (exit.maxTurns && this.steps >= exit.maxTurns && !existsSync(outputPath)) {
        return fail("unknown", `stopped after ${this.steps} steps (max turns) without writing the output`, { code: "max_turns" });
      }
      out.push({ type: "result", ok: true, outputPath: existsSync(outputPath) ? outputPath : undefined });
      return out;
    }
    const raw = exit.stderrTail || `opencode exited with code ${exit.code}`;
    const kind = matchErrorKind(raw, this.patterns) ?? "crash";
    return fail(kind, raw, { retryAt: kind === "quota" || kind === "rate_limit" ? parseRetryAt(raw, now) : undefined });
  }
}

/** Removes the native libraries Bun unpacks into TMPDIR on every start (~15 MB per run). */
function removeBunExtracts(dir: string): void {
  try {
    for (const name of readdirSync(dir)) if (name.startsWith(".bun-")) rmSync(path.join(dir, name), { force: true });
  } catch {
    // best effort
  }
}

/**
 * Starts `opencode serve` on a random loopback port with a one-time password, reads the model list once the catalog
 * has loaded, and stops the server.
 */
async function readCatalog(command: string, env: Record<string, string>, cwd: string, timeoutMs = 15_000): Promise<unknown> {
  const password = randomBytes(24).toString("base64url");
  const child = spawn(command, ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd,
    // Cast as in spawnLines: some frameworks declare required ProcessEnv keys.
    env: { ...env, OPENCODE_SERVER_PASSWORD: password } as unknown as NodeJS.ProcessEnv,
    stdio: ["ignore", "pipe", "ignore"],
    detached: true,
  });
  const deadline = Date.now() + timeoutMs;
  try {
    const url = await new Promise<string | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), timeoutMs);
      child.on("error", () => resolve(undefined));
      child.on("exit", () => resolve(undefined));
      if (child.stdout) {
        createInterface({ input: child.stdout }).on("line", (line) => {
          const m = /listening on (http:\/\/[^\s]+)/.exec(line);
          if (m) {
            clearTimeout(timer);
            resolve(m[1]);
          }
        });
      }
    });
    if (!url) return undefined;
    const headers = { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` };
    const endpoint = `${url}/api/model?${encodeURIComponent("location[directory]")}=${encodeURIComponent(cwd)}`;
    while (Date.now() < deadline) {
      const res = await fetch(endpoint, { headers, signal: AbortSignal.timeout(5_000) }).catch(() => undefined);
      const body: unknown = res?.ok ? await res.json().catch(() => undefined) : undefined;
      if (isRecord(body) && Array.isArray(body.data) && body.data.length > 0) return body;
      await new Promise((r) => setTimeout(r, 300));
    }
    return undefined;
  } finally {
    if (child.pid !== undefined && child.exitCode === null) killProcessTree(child.pid, "SIGTERM");
  }
}

/** Model lists by command + provider. Module-level: the dashboard builds new runners on every page render. */
const catalogs = new Map<string, { at: number; models: ModelChoice[] }>();

export class OpenCodeRunner implements AgentRunner {
  readonly id: string;
  readonly adapter = "opencode" as const;
  private readonly command: string;
  private readonly patterns: ErrorPattern[];
  private readonly harnessEnv: string[];

  constructor(private readonly opts: OpenCodeOptions = {}) {
    this.id = opts.id ?? "opencode";
    this.command = opts.command ?? "opencode";
    this.patterns = opts.errorPatterns?.length ? opts.errorPatterns : OPENCODE_ERROR_PATTERNS;
    this.harnessEnv = opts.harnessEnv ?? DEFAULT_HARNESS_ENV;
  }

  /** The provider of the configured model ("opencode-go/x" → "opencode-go"), unless set explicitly. */
  private get provider(): string | undefined {
    return this.opts.provider ?? (this.opts.model?.includes("/") ? this.opts.model.split("/")[0] : undefined);
  }

  /** Allow-listed env + an empty config home, so the user's OpenCode config, plugins and MCP servers never load. */
  private env(credentials: string[], tmpDir: string): Record<string, string> {
    const env = buildAgentEnv({ parentEnv: this.opts.parentEnv ?? process.env, harnessEnv: this.harnessEnv, credentials, tmpDir });
    env.XDG_CONFIG_HOME = path.join(tmpDir, "opencode-config");
    env.OPENCODE_DISABLE_PROJECT_CONFIG = "1";
    env.OPENCODE_DISABLE_AUTOUPDATE = "1";
    return env;
  }

  /** Scratch dir for detect() and the model list (outside any run). */
  private toolEnv(): { cwd: string; env: Record<string, string> } {
    const cwd = path.join(os.tmpdir(), "oe-opencode");
    const tmp = path.join(cwd, ".tmp");
    mkdirSync(tmp, { recursive: true });
    return { cwd, env: this.env([], tmp) };
  }

  async detect(): Promise<DetectResult> {
    const { cwd, env } = this.toolEnv();
    const v = await runCapture(this.command, ["--version"], { cwd, env, timeoutMs: 15_000 });
    if (v.spawnError || v.code !== 0) return { installed: false, authenticated: false, detail: v.spawnError ?? truncate(v.stderr, 200) };
    const version = /(\d+\.\d+\.\d+)/.exec(v.stdout)?.[1] ?? v.stdout.trim();
    if (Number(version.split(".")[0]) < 2) {
      return { installed: true, authenticated: false, version, detail: `OpenCode ${version} found; this adapter needs OpenCode 2 (\`brew upgrade opencode\`)` };
    }
    const a = await runCapture(this.command, ["auth", "list", "--standalone", "--format", "json"], { cwd, env, timeoutMs: 30_000 });
    removeBunExtracts(env.TMPDIR!);
    if (a.code !== 0) return { installed: true, authenticated: false, version, detail: truncate(a.stderr || "could not read `opencode auth list`", 200) };
    const auth = parseOpenCodeAuth(a.stdout, this.provider);
    return { installed: true, version, ...auth };
  }

  capabilities(): Capabilities {
    return {
      webSearch: true,
      webFetch: true,
      shell: true,
      fileWrite: true,
      networkControl: false,
      sandboxEnforcement: false, // permission rules, not an OS sandbox
      streamingJson: true,
      nativeStructuredOutput: false,
      costReporting: true,
      tokenReporting: true,
    };
  }

  checkPolicy(policy: PermissionPolicy): PolicyReport {
    return openCodeCheckPolicy(policy);
  }

  async modelOptions(): Promise<ModelOptions> {
    const key = `${this.command}|${this.provider ?? ""}`;
    let catalog = catalogs.get(key);
    if (!catalog || Date.now() - catalog.at > 10 * 60_000) {
      const { cwd, env } = this.toolEnv();
      const body = await readCatalog(this.command, env, cwd).catch(() => undefined);
      removeBunExtracts(env.TMPDIR!);
      const models = parseOpenCodeModels(body, this.provider);
      if (models.length) catalogs.set(key, (catalog = { at: Date.now(), models }));
    }
    const models = catalog?.models ?? [];
    const variants = [...new Set(models.flatMap((m) => m.efforts ?? []))];
    return {
      models,
      efforts: variants.length ? OPENCODE_EFFORTS.filter((e) => variants.includes(e)).concat(variants.filter((v) => !OPENCODE_EFFORTS.includes(v))) : OPENCODE_EFFORTS,
      allowCustom: true,
      source: catalog ? "live from the opencode model catalog" : "catalog unavailable (is opencode 2 installed?)",
    };
  }

  async *run(req: RunRequest): AsyncIterable<RunEvent> {
    const tmp = ensureRunTmp(req.workdir);
    const model = openCodeModelArg(req.model ?? this.opts.model, req.effort ?? this.opts.effort, this.provider);
    const parser = new OpenCodeStreamParser(req.workdir, this.patterns, model);
    const stderr = new TailBuffer(40);
    const args = buildOpenCodeArgs(req, { model: this.opts.model, effort: this.opts.effort, provider: this.provider, extraArgs: this.opts.extraArgs });
    const env = this.env(req.policy.credentials, tmp);
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify(buildOpenCodeConfig(req, { websearch: this.opts.websearch }));
    // OpenCode has no spend limit: stop the process ourselves once the reported cost passes maxUsd.
    const budgetAbort = new AbortController();
    const signal = req.signal ? AbortSignal.any([req.signal, budgetAbort.signal]) : budgetAbort.signal;
    let budgetHit: number | undefined;
    let exit: ExitInfo | undefined;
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
        if (req.limits.maxUsd && parser.usd > req.limits.maxUsd && budgetHit === undefined) {
          budgetHit = req.limits.maxUsd;
          budgetAbort.abort();
        }
      } else if (ev.type === "stderr") stderr.push(ev.line);
      else {
        exit = {
          code: ev.code,
          timedOut: ev.timedOut,
          aborted: ev.aborted && budgetHit === undefined,
          spawnError: ev.spawnError,
          stderrTail: stderr.text(),
          timeoutSec: req.limits.timeoutSec,
          maxTurns: req.limits.maxTurns,
          budgetHit,
        };
      }
    }
    if (parser.sessionId) {
      const session = { cwd: req.workdir, env, timeoutMs: 30_000 };
      const exported = await runCapture(this.command, ["session", "export", parser.sessionId, "--standalone"], session);
      if (exported.code === 0) yield* parser.applyExport(exported.stdout);
      await runCapture(this.command, ["session", "delete", parser.sessionId, "--standalone"], session);
    }
    removeBunExtracts(tmp);
    yield* parser.finish(exit ?? { code: null, timedOut: false, aborted: false, stderrTail: stderr.text(), timeoutSec: req.limits.timeoutSec }, req.outputPath);
  }
}
