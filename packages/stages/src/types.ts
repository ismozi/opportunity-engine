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

/**
 * An agent run before the stage's own (the video's treatment): its own prompt and schema, validated like a stage
 * output (one repair run), then `produce` does the non-agent work between the two runs (paid generation). Its output
 * and what `produce` returned are kept in the job's payload (`prelude`), so a requeued job never runs it again.
 */
export interface PreludeModule<P = unknown> {
  promptName: string;
  schema: z.ZodType<P>;
  policy(outputFile: string): PermissionPolicy;
  promptVars(ctx: StageContext): Record<string, string>;
  validate?(ctx: StageContext, output: P, input: ValidateInput): ValidateResult | Promise<ValidateResult>;
  /** The progress line shown while `produce` runs. */
  producingNote: string;
  /** Non-agent work on the valid output (it may throw the machine's errors: a service that fails fails the job). */
  produce(ctx: StageContext, output: P, input: { workdir: string }): Promise<Record<string, unknown>>;
}

/** A prelude's result as the job's payload keeps it. */
export interface PreludeRecord {
  output: unknown;
  produced: Record<string, unknown>;
  runId: number;
}

/** What one review round knows: its number, the cap, the workdir, and what the earlier rounds answered. */
export interface ReviewRound {
  round: number;
  maxRounds: number;
  workdir: string;
  previous: unknown[];
}

/**
 * Review rounds after a valid output (the video's self-review): the agent looks at what it made, as it really came
 * out, and improves it round after round until it says it is satisfied, or `maxRounds`. Each round runs in the same
 * workdir on the same harness and is checked like the stage's output (one repair run). A round that fails or errors
 * ends the review without failing the job: the last good output is applied.
 */
export interface ReviewModule<T = unknown> {
  promptName: string;
  /** The stage's output plus the round's verdict. */
  schema: z.ZodType<T>;
  maxRounds(ctx: StageContext): number;
  promptVars(ctx: StageContext, round: ReviewRound): Record<string, string>;
  /** The agent says the work is done: no more rounds. */
  satisfied(output: T): boolean;
  /** One line for the job's log: what the round saw and changed. */
  summary(output: T): string;
  /** Before each round, with the last good run: keep what lives outside the workdir (the rendered video). */
  keep?(ctx: StageContext, run: RunInfo, workdir: string): void;
  /** After a failed round: put it back. */
  restore?(ctx: StageContext, run: RunInfo, workdir: string): void;
}

/**
 * One module per stage. A stage builds its prompt, declares its permission policy and output schema, and applies
 * the validated output. It never imports a specific adapter; the engine hands it whatever runner was selected.
 */
export interface StageModule<T = unknown> {
  /** Review rounds after the output is valid (see ReviewModule). */
  review?: ReviewModule;
  /** An agent run before this stage's own, for this job (null: none). See PreludeModule. */
  prelude?(ctx: StageContext): PreludeModule | null;
  stage: string;
  /** File name in prompts/ (without .md). */
  promptName: string;
  /** The prompt for this job when it isn't always `promptName` (the video's production run after its treatment). */
  promptFor?(ctx: StageContext): string;
  schema: z.ZodType<T>;
  policy(outputFile: string): PermissionPolicy;
  /** Optional non-agent work before the first run (e.g. the worker's own HTTP check of sources). */
  prepare?(ctx: StageContext, deps: PrepareDeps): Promise<void>;
  promptVars(ctx: StageContext): Record<string, string>;
  /** Optional: files the agent works from, written into its workdir before the first run (e.g. a page to audit). */
  setupWorkdir?(ctx: StageContext, workdir: string): void;
  /**
   * Checks beyond the schema (honesty, trademarks…). Errors make the output invalid: one repair run on the same
   * harness (the errors are in the repair prompt), then failover — exactly like schema errors.
   */
  validate?(ctx: StageContext, output: T, input: ValidateInput): ValidateResult | Promise<ValidateResult>;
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
