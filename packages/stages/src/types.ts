import type { DB, Job, PageFiles, Settings, Tx } from "@oe/core";
import type { PermissionPolicy } from "@oe/runner";
import type { z } from "zod";

export interface StageContext {
  db: DB;
  job: Job;
  settings: Settings;
  now: Date;
  /** Local calendar date, YYYY-MM-DD. */
  today: string;
  /** The code checks for agent-written pages, when the engine was given another implementation (tests). */
  checkPage?: (input: import("./landing/checks").PageCheckInput) => Promise<import("./landing/checks").PageCheckReport>;
  /** The video renderer, when the engine was given another implementation (tests). */
  renderVideo?: (input: import("./video/render").RenderVideoInput) => Promise<import("./video/render").VideoReport>;
  /** Worker-owned HTTP source checks (tests and demos substitute a fetch with no network). */
  fetch?: typeof fetch;
}

export interface RunInfo {
  runId: number;
  harnessId: string;
  model: string | null;
  /** The page the agent wrote into `site/` (stages with `writesPage`). */
  files?: PageFiles;
  /** What `validate` handed on (e.g. the code-check report), for `apply` to store. */
  extra?: Record<string, unknown>;
}

/** Findings beyond the schema. Errors make the output invalid (repair run, then failover). */
export interface ValidateResult {
  errors: string[];
  warnings: string[];
  extra?: Record<string, unknown>;
}

/** What `validate` sees besides the output: the page files, when the stage writes a page. */
export interface ValidateInput {
  files?: PageFiles;
  /** The run's working directory (the repair run works in the same one): where a check can leave files for it. */
  workdir?: string;
}

export interface PrepareDeps {
  fetch?: typeof fetch;
}

/** Tools a stage serves to its agent while a run lasts (the video's film studio). The engine closes them when it ends. */
export interface StageToolServer {
  close(): Promise<void>;
}

/**
 * One module per stage. A stage builds its prompt, declares its permission policy and output schema, and applies
 * the validated output. It never imports a specific adapter; the engine hands it whatever runner was selected.
 */
export interface StageModule<T = unknown> {
  stage: string;
  /** File name in prompts/ (without .md). */
  promptName: string;
  schema: z.ZodType<T>;
  policy(outputFile: string): PermissionPolicy;
  /** Optional stage-specific repair, with the original task context and its own permission policy. */
  repair?: { promptName: string; policy(outputFile: string): PermissionPolicy };
  /** Optional non-agent work before the first run (e.g. the worker's own HTTP check of sources). */
  prepare?(ctx: StageContext, deps: PrepareDeps): Promise<void>;
  promptVars(ctx: StageContext): Record<string, string>;
  /** Optional: files the agent works from, written into its workdir before the first run (e.g. a page to audit). */
  setupWorkdir?(ctx: StageContext, workdir: string): void;
  /**
   * Optional: tools the agent calls during each of its runs (the repair run included), served from the worker for as
   * long as the run lasts, in its workdir. They do what the agent must not do itself (paid calls, rendering).
   */
  serveTools?(ctx: StageContext, run: { workdir: string; runId: number }): StageToolServer;
  /**
   * Checks beyond the schema (honesty, trademarks…). Errors make the output invalid: one repair run on the same
   * harness (the errors are in the repair prompt), then failover — exactly like schema errors.
   */
  validate?(ctx: StageContext, output: T, input: ValidateInput): ValidateResult | Promise<ValidateResult>;
  /**
   * Optional: sees every invalid output (raw JSON text, or null when none was written) before the repair run or the
   * failure. Scout keeps the ideas it rejected for its next attempt, and an honest empty batch skips the repair run:
   * `skipRepair` is the failure message, and the job's next attempt starts fresh with that memory.
   */
  onInvalidOutput?(ctx: StageContext, raw: string | null): { skipRepair?: string } | void;
  /**
   * The agent writes a page into `site/` in its workdir (next to output.json). The engine reads and checks the
   * folder (bundle format, never following links) and hands the files to `validate` and `apply`; the policy must let
   * the agent write `site/**`.
   */
  writesPage?: boolean;
  /** The folder the agent writes its files into (default "site"; the video stage uses "video"). */
  siteDir?: string;
  /** The progress line shown while `validate` runs on the files. */
  validatingNote?: string;
  /** Applies the output inside a DB transaction. Must be idempotent. Returns the job result summary. */
  apply(tx: Tx, ctx: StageContext, output: T, run: RunInfo): Record<string, unknown>;
}
