/**
 * Harness abstraction (SPEC section 4). Everything here is harness-neutral.
 *
 * Extensions to the SPEC 4.1 interface (all optional / additive, see PROGRESS.md):
 * - `RunRequest.signal` lets the engine abort a run (harness disabled mid-run, kill switch).
 * - `AgentRunner.checkPolicy()` reports whether the adapter can enforce a policy (guardrail 9).
 * - `RunEvent` gains a `meta` variant (model, session id, harness quota windows) and an optional
 *   `code` on errors for finer classification (`max_turns`, `max_budget`, `aborted`).
 */

export type AdapterKind = "claude-code" | "codex" | "opencode" | "fake";

export interface DetectResult {
  installed: boolean;
  authenticated: boolean;
  version?: string;
  /** Billing inferred from how the harness is authenticated. */
  billing?: Billing;
  /** Short human-readable detail. Never contains secrets or account identifiers. */
  detail?: string;
}

export type Billing = "subscription" | "api" | "unknown";

export interface Capabilities {
  webSearch: boolean;
  webFetch: boolean;
  shell: boolean;
  fileWrite: boolean;
  /** Can turn network access on/off for the agent's own tools (shell commands). */
  networkControl: boolean;
  /** An OS-level sandbox enforces write paths. */
  sandboxEnforcement: boolean;
  streamingJson: boolean;
  nativeStructuredOutput: boolean;
  costReporting: boolean;
  tokenReporting: boolean;
}

export const CAPABILITY_LABELS: Record<keyof Capabilities, string> = {
  webSearch: "Web search",
  webFetch: "Web fetch",
  shell: "Shell",
  fileWrite: "File write",
  networkControl: "Network on/off",
  sandboxEnforcement: "Sandbox enforcement",
  streamingJson: "Streaming JSON events",
  nativeStructuredOutput: "Native structured output",
  costReporting: "Cost reporting",
  tokenReporting: "Token reporting",
};

export interface PermissionPolicy {
  /** "fetch_only": may open given pages (e.g. thread URLs) but not search (SPEC 4.3, Concept/Assets). */
  web: "none" | "fetch_only" | "search_and_fetch";
  shell: boolean;
  /** Relative to the workdir. May be glob patterns ("products/foo/**"). */
  writePaths: string[];
  network: "none" | "web_only" | "full";
  /** Env var names allowed through to the agent (task credentials). Default []. */
  credentials: string[];
  /** When set, shell may only run commands starting with one of these (e.g. Deploy: ["pnpm deploy"]). */
  allowedCommands?: string[];
}

export interface PolicyReport {
  /** True when every aspect of the policy is enforced by the harness itself. */
  enforced: boolean;
  /** What is weaker than requested, in plain words. Empty when enforced. */
  gaps: string[];
}

export interface RunLimits {
  maxTurns?: number;
  /** Unset = no time limit. */
  timeoutSec?: number;
  maxUsd?: number;
}

export interface RunRequest {
  stage: string;
  /** Harness-neutral prompt text (SPEC 4.4). */
  prompt: string;
  /** Isolated per run. Must already exist. */
  workdir: string;
  /** Absolute path inside `workdir` where the agent must write its JSON result. */
  outputPath: string;
  policy: PermissionPolicy;
  limits: RunLimits;
  /** Optional per-harness model override. */
  model?: string;
  /** Optional reasoning level, in the adapter's own vocabulary (see `modelOptions()`). */
  effort?: string;
  /** Optional advisor model (a stronger model the agent consults at decision points; Claude Code `--advisor`). */
  advisor?: string;
  /** Aborts the run (the adapter kills the subprocess and ends with an `aborted` error). */
  signal?: AbortSignal;
  /** Called with the agent process id once it starts (used to clean up orphans after a worker crash). */
  onProcess?: (pid: number) => void;
}

export type RunErrorKind = "quota" | "rate_limit" | "auth" | "timeout" | "crash" | "unknown";
export type RunErrorCode = "max_turns" | "max_budget" | "aborted" | "spawn_failed";

export interface RateLimitWindow {
  /** 0..1 */
  utilization?: number;
  resetsAt?: string;
}

export interface RateLimitInfo {
  /** e.g. "allowed", "allowed_warning", "rejected" (Claude Code). */
  status?: string;
  /** e.g. "five_hour", "seven_day". */
  type?: string;
  resetsAt?: string;
  windows?: Record<string, RateLimitWindow>;
}

export type RunEvent =
  | { type: "message"; text: string }
  | { type: "tool"; name: string; summary: string }
  /** Cumulative totals for the run so far; the latest one wins. */
  | { type: "usage"; inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; usd?: number; turns?: number }
  | { type: "error"; kind: RunErrorKind; retryAt?: string; raw: string; code?: RunErrorCode }
  | { type: "meta"; model?: string; sessionId?: string; rateLimit?: RateLimitInfo }
  | { type: "result"; ok: boolean; outputPath?: string };

export interface ModelChoice {
  id: string;
  label: string;
  /** Reasoning levels this model accepts (falls back to ModelOptions.efforts). */
  efforts?: string[];
  defaultEffort?: string;
  note?: string;
  /** Advisor ids (from ModelOptions.advisors) this model accepts. Unset = all of them. */
  advisors?: string[];
}

export interface ModelOptions {
  models: ModelChoice[];
  /** Reasoning levels the CLI accepts in general. Empty = the harness has no reasoning setting. */
  efforts: string[];
  /** Models that can advise the main model (Claude Code's advisor tool). Unset = the harness has no advisor. */
  advisors?: ModelChoice[];
  /** A model id not in the list may be typed in. */
  allowCustom: boolean;
  /** Where the list comes from (shown in the dashboard). */
  source: string;
}

export interface AgentRunner {
  /** "claude-code" | "codex" | "gemini-cli" | "opencode" | "fake" | ... */
  id: string;
  adapter: AdapterKind;
  detect(): Promise<DetectResult>;
  capabilities(): Capabilities;
  checkPolicy(policy: PermissionPolicy): PolicyReport;
  /** Models and reasoning levels the harness accepts (for the dashboard selectors). */
  modelOptions(): Promise<ModelOptions>;
  /** Streams normalized events; the final event is always `result`. */
  run(req: RunRequest): AsyncIterable<RunEvent>;
}

/** A regex (as source text) that classifies harness error output. Stored in settings, editable. */
export interface ErrorPattern {
  kind: RunErrorKind;
  pattern: string;
  flags?: string;
}
