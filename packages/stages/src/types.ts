import type { DB, Job, Settings, Tx } from "@oe/core";
import type { PermissionPolicy } from "@oe/runner";
import type { z } from "zod";

export interface StageContext {
  db: DB;
  job: Job;
  settings: Settings;
  now: Date;
  /** Local calendar date, YYYY-MM-DD. */
  today: string;
}

export interface RunInfo {
  runId: number;
  harnessId: string;
  model: string | null;
}

export interface PrepareDeps {
  fetch?: typeof fetch;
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
  /** Optional non-agent work before the first run (e.g. the worker's own HTTP check of sources). */
  prepare?(ctx: StageContext, deps: PrepareDeps): Promise<void>;
  promptVars(ctx: StageContext): Record<string, string>;
  /** Optional: files the agent works from, written into its workdir before the first run (e.g. a page to audit). */
  setupWorkdir?(ctx: StageContext, workdir: string): void;
  /**
   * Checks beyond the schema (honesty, trademarks…). Errors make the output invalid: one repair run on the same
   * harness (the errors are in the repair prompt), then failover — exactly like schema errors.
   */
  validate?(ctx: StageContext, output: T): { errors: string[]; warnings: string[] };
  /** Applies the output inside a DB transaction. Must be idempotent. Returns the job result summary. */
  apply(tx: Tx, ctx: StageContext, output: T, run: RunInfo): Record<string, unknown>;
}
