import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  appendEvent,
  checkGlobalSpend,
  completeJob,
  describeRunEvent,
  effectiveBilling,
  failJob,
  formatZodError,
  getHarnessState,
  getJob,
  getSettings,
  heartbeat,
  jsonSchemaFor,
  localYmd,
  modelFor,
  nowIso,
  pauseJob,
  recordRateLimit,
  redact,
  requeueJob,
  runUsdLimit,
  schema,
  setCooldown,
  systemEvent,
  type DB,
  type Job,
  type PageFiles,
  eq,
} from "@oe/core";
import type { AgentRunner, PermissionPolicy, RunEvent } from "@oe/runner";
import { STRICT_POLICY_STAGES, loadPrompt, renderPrompt, snapshotPrompt } from "./prompt";
import { BrowserMissingError } from "./landing/browser";
import type { PageCheckInput, PageCheckReport } from "./landing/checks";
import { readSiteDir } from "./landing/site-dir";
import { FfmpegMissingError } from "./video/render";
import { MediaServiceError } from "./video/media";
import { MusicServiceError } from "./video/music";
import { preludeOf } from "./prelude";
import { STAGES } from "./registry";
import type { PreludeModule, PreludeRecord, ReviewModule, ReviewRound, RunInfo, StageContext, StageModule, ValidateResult } from "./types";

export type AbortReason = "harness_disabled" | "kill_switch" | "shutdown";

export interface EngineDeps {
  db: DB;
  runners: ReadonlyMap<string, AgentRunner>;
  runsDir: string;
  promptsDir?: string;
  now?: () => Date;
  fetch?: typeof fetch;
  heartbeatMs?: number;
  /** The code checks on agent-written pages (default: real headless Chromium). Tests may pass a faster one. */
  checkPage?: (input: PageCheckInput) => Promise<PageCheckReport>;
  /** The video renderer (default: real headless Chromium + ffmpeg). Tests may pass a faster one. */
  renderVideo?: StageContext["renderVideo"];
}

export type JobOutcome =
  | { status: "done"; result: Record<string, unknown> }
  | { status: "requeued"; reason: string }
  | { status: "paused"; reason: string }
  | { status: "failed"; error: string };

type ErrorEvent = Extract<RunEvent, { type: "error" }>;

interface RunResult {
  runId: number;
  workdir: string;
  outputPath: string;
  ok: boolean;
  error?: ErrorEvent;
  lastMessage?: string;
  model: string | null;
}

const OUTPUT_FILE = "output.json";
const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.slice(0, 240) ?? s.slice(0, 240);

class PolicyRefusal extends Error {}

/** A prelude as a stage module, so it runs, checks and repairs exactly like the stage's own run (same workdir). */
function preludeStage(stage: StageModule<unknown>, prelude: PreludeModule): StageModule<unknown> {
  return {
    stage: stage.stage,
    promptName: prelude.promptName,
    schema: prelude.schema,
    policy: prelude.policy,
    promptVars: prelude.promptVars,
    setupWorkdir: stage.setupWorkdir,
    validate: prelude.validate,
    apply: () => ({}),
  };
}

/** One review round as a stage module: the stage's files, checks and policy, the review's prompt and schema. */
function reviewStage(stage: StageModule<unknown>, review: ReviewModule, round: ReviewRound): StageModule<unknown> {
  return {
    stage: stage.stage,
    promptName: review.promptName,
    schema: review.schema,
    policy: stage.policy,
    promptVars: (ctx) => review.promptVars(ctx, round),
    validate: stage.validate,
    writesPage: stage.writesPage,
    siteDir: stage.siteDir,
    validatingNote: stage.validatingNote,
    apply: () => ({}),
  };
}

/** Finds a JSON value in a final agent message (```json fences, or the outermost {...}). */
export function extractJson(text: string | undefined): unknown {
  if (!text) return undefined;
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/i.exec(text)?.[1];
  const candidates = [fenced, text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)].filter((c): c is string => !!c && c.trim().startsWith("{"));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      // try next
    }
  }
  return undefined;
}

function writeAtomic(file: string, body: string): void {
  writeFileSync(`${file}.tmp`, body);
  renameSync(`${file}.tmp`, file);
}

export type OutputCheck<T> = { ok: true; value: T; recovered: boolean } | { ok: false; errors: string; raw: string | null };

/** Reads and validates the agent's output file (falls back to JSON in its final message). */
export function readOutput<T>(stage: StageModule<T>, outputPath: string, lastMessage?: string): OutputCheck<T> {
  if (existsSync(outputPath)) {
    const raw = readFileSync(outputPath, "utf8");
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch (err) {
      return { ok: false, errors: `- (root): not valid JSON (${(err as Error).message})`, raw };
    }
    const parsed = stage.schema.safeParse(json);
    return parsed.success ? { ok: true, value: parsed.data, recovered: false } : { ok: false, errors: formatZodError(parsed.error), raw };
  }
  const fromMessage = extractJson(lastMessage);
  if (fromMessage !== undefined) {
    const parsed = stage.schema.safeParse(fromMessage);
    if (parsed.success) {
      writeAtomic(outputPath, JSON.stringify(fromMessage, null, 2));
      return { ok: true, value: parsed.data, recovered: true };
    }
    return { ok: false, errors: formatZodError(parsed.error), raw: JSON.stringify(fromMessage, null, 2) };
  }
  return { ok: false, errors: `- (root): no output file was written to ${OUTPUT_FILE}`, raw: null };
}

function setFailedOn(db: DB, job: Job, harnessId: string): void {
  // The current payload, not the one the job started with: the run may have added to it (a prelude, a music plan).
  const payload = { ...(getJob(db, job.id)?.payload ?? job.payload ?? {}) };
  const failedOn = new Set(Array.isArray(payload.failedOn) ? (payload.failedOn as string[]) : []);
  failedOn.add(harnessId);
  payload.failedOn = [...failedOn];
  db.update(schema.jobs).set({ payload }).where(eq(schema.jobs.id, job.id)).run();
}

/**
 * Runs one claimed job on one harness: the stage run (after its prelude run, if it has one), each with at most one
 * repair run on the same harness.
 * Every exit path leaves the job in a consistent state (done / queued for failover / paused / failed).
 */
export async function executeJob(deps: EngineDeps, jobId: number, harnessId: string, signal: AbortSignal): Promise<JobOutcome> {
  const { db } = deps;
  const job = getJob(db, jobId);
  if (!job) return { status: "failed", error: `job ${jobId} not found` };
  const stage = STAGES[job.stage] as StageModule<unknown> | undefined;
  const runner = deps.runners.get(harnessId);
  if (!stage) {
    failJob(db, jobId, `unknown stage "${job.stage}"`);
    return { status: "failed", error: `unknown stage "${job.stage}"` };
  }
  if (!runner) {
    requeueJob(db, jobId, { error: `no runner for ${harnessId}` });
    return { status: "requeued", reason: `no runner for ${harnessId}` };
  }
  const now = deps.now?.() ?? new Date();
  const ctx: StageContext = { db, job, settings: getSettings(db), now, today: localYmd(now), checkPage: deps.checkPage, renderVideo: deps.renderVideo };
  const beat = setInterval(() => heartbeat(db, jobId), deps.heartbeatMs ?? 5_000);

  const onAbort = (): JobOutcome => {
    const reason = (signal.reason as AbortReason | undefined) ?? "shutdown";
    if (reason === "kill_switch") {
      pauseJob(db, jobId);
      systemEvent(db, jobId, "Kill switch engaged: run stopped, job paused.", "warn");
      return { status: "paused", reason };
    }
    const why = reason === "harness_disabled" ? `${harnessId} was disabled in the dashboard` : "the worker is stopping";
    requeueJob(db, jobId, { error: why });
    systemEvent(db, jobId, `${why}: run stopped, job requeued. It restarts from the beginning on the next available harness.`, "warn");
    return { status: "requeued", reason };
  };

  const countFailure = (message: string): JobOutcome => {
    setFailedOn(db, job, harnessId);
    const updated = requeueJob(db, jobId, { error: message, countFailure: true });
    if (updated.failures >= updated.maxFailures) {
      failJob(db, jobId, message);
      systemEvent(db, jobId, `Job failed after ${updated.failures} failed attempts: ${message}`, "error");
      return { status: "failed", error: message };
    }
    systemEvent(db, jobId, `${message} (failure ${updated.failures}/${updated.maxFailures}). Requeued; another harness is preferred next.`, "warn");
    return { status: "requeued", reason: message };
  };

  /** The machine's problems (a missing browser or ffmpeg, a paid service that fails): no repair run, no failover. */
  const machineFailure = (err: unknown): JobOutcome | null => {
    if (!(err instanceof BrowserMissingError || err instanceof FfmpegMissingError || err instanceof MusicServiceError || err instanceof MediaServiceError)) return null;
    failJob(db, jobId, err.message);
    systemEvent(db, jobId, err.message, "error");
    return { status: "failed", error: err.message };
  };

  type Good = { ok: true; value: unknown; files?: PageFiles; extra?: Record<string, unknown>; result: RunResult; recovered: boolean };
  /** `soft`: a review round that didn't work out (the job goes on with the last good output); `outcome` ends the job's run. */
  type Attempt = Good | { ok: false; outcome: JobOutcome; soft?: undefined } | { ok: false; soft: string; outcome?: undefined };

  /**
   * One agent run of `module` and its checks, plus at most one repair run on the same harness. With `soft` (a review
   * round), a failure ends only the round: no failover, no failure counted, no requeue (a cooldown is still recorded).
   */
  const attempt = async (module: StageModule<unknown>, first: RunOptions = {}, soft = false): Promise<Attempt> => {
    let result = await runOnce(deps, ctx, module, runner, signal, first);
    for (let repairUsed = false; ; repairUsed = true) {
      // A run that finished before the abort landed still counts; only an interrupted run is abandoned.
      if (result.error && (result.error.code === "aborted" || signal.aborted)) return { ok: false, outcome: onAbort() };

      if (result.error) {
        const { kind, retryAt, raw, code } = result.error;
        if (kind === "quota" || kind === "rate_limit" || kind === "auth") {
          const hs = ctx.settings.harnesses[harnessId];
          const minutes = kind === "rate_limit" ? (hs?.rateLimitCooldownMin ?? 5) : (hs?.defaultCooldownMin ?? 60);
          const until = retryAt && Date.parse(retryAt) > Date.now() ? retryAt : new Date(Date.now() + minutes * 60_000).toISOString();
          setCooldown(db, harnessId, until, kind, redact(firstLine(raw)));
          if (soft) return { ok: false, soft: `${harnessId} hit a ${kind.replace("_", " ")} error (cooling down until ${until})` };
          requeueJob(db, jobId, { error: `${harnessId}: ${kind}` });
          systemEvent(
            db,
            jobId,
            `${harnessId} hit a ${kind.replace("_", " ")} error → cooling down until ${until}${retryAt ? "" : " (default cooldown, no reset time given)"}. Job requeued; the stage restarts from the beginning on the next available harness.`,
            "warn",
          );
          return { ok: false, outcome: { status: "requeued", reason: kind } };
        }
        if (soft) return { ok: false, soft: `${harnessId} run ended with ${kind}${code ? ` (${code})` : ""}: ${redact(firstLine(raw))}` };
        if (code === "max_budget") {
          const msg = `${harnessId} stopped at the per-run USD cap`;
          failJob(db, jobId, msg);
          systemEvent(db, jobId, `${msg}. Not retried elsewhere (that would spend more); use "Retry" to run it again.`, "error");
          return { ok: false, outcome: { status: "failed", error: msg } };
        }
        return { ok: false, outcome: countFailure(`${harnessId} run ended with ${kind}${code ? ` (${code})` : ""}: ${redact(firstLine(raw))}`) };
      }

      let check = readOutput(module, result.outputPath, result.lastMessage);
      let files: PageFiles | undefined;
      let extra: Record<string, unknown> | undefined;
      if (check.ok && module.writesPage) {
        const site = readSiteDir(path.join(result.workdir, module.siteDir ?? "site"));
        files = site.files;
        if (site.errors.length) check = { ok: false, errors: site.errors.map((e) => `- ${e}`).join("\n"), raw: readFileSync(result.outputPath, "utf8") };
      }
      if (check.ok && module.validate) {
        if (module.writesPage) systemEvent(db, jobId, module.validatingNote ?? "Running the code checks on the page (headless Chromium, local edge)…", "info", result.runId);
        let findings: ValidateResult;
        try {
          findings = await module.validate(ctx, check.value, { files, workdir: result.workdir });
        } catch (err) {
          if (soft && (err instanceof BrowserMissingError || err instanceof FfmpegMissingError || err instanceof MusicServiceError || err instanceof MediaServiceError)) {
            return { ok: false, soft: redact(firstLine((err as Error).message)) };
          }
          const failed = machineFailure(err);
          if (failed) return { ok: false, outcome: failed };
          // Anything else thrown while checking the agent's files (its script crashing the renderer, say) is a finding
          // for the repair run on the same workdir, not a reason to throw the whole run away and start over.
          findings = { errors: [`checking your files failed: ${redact(firstLine((err as Error).message))}`], warnings: [] };
        }
        extra = findings.extra;
        if (findings.errors.length) {
          check = { ok: false, errors: findings.errors.map((e) => `- ${e}`).join("\n"), raw: readFileSync(result.outputPath, "utf8") };
        }
      }
      if (check.ok) return { ok: true, value: check.value, files, extra, result, recovered: check.recovered };

      db.update(schema.runs).set({ outputValid: false, status: "invalid_output" }).where(eq(schema.runs.id, result.runId)).run();
      if (repairUsed && soft) return { ok: false, soft: `still invalid after one repair run` };
      if (repairUsed) return { ok: false, outcome: countFailure(`output from ${harnessId} is still invalid after one repair run`) };
      if (signal.aborted) return { ok: false, outcome: onAbort() };
      systemEvent(db, jobId, `Output does not match the schema:\n${check.errors}\nOne repair run on ${harnessId}.`, "warn", result.runId);
      result = await runOnce(deps, ctx, module, runner, signal, {
        repair: check.raw === null ? { missing: true, workdir: result.workdir } : { errors: check.errors, previous: check.raw, workdir: result.workdir },
      });
    }
  };

  /**
   * The stage's review rounds (if it has any): the agent looks at what it made and improves it until it says it is
   * satisfied or the cap is reached. A round that fails ends the review and the last good output stands.
   */
  const reviewRounds = async (start: Good): Promise<Good | JobOutcome> => {
    const review = stage.review;
    const maxRounds = review ? review.maxRounds(ctx) : 0;
    if (!review || maxRounds <= 0) return start;
    let good = start;
    const previous: unknown[] = [];
    const infoOf = (g: Good): RunInfo => ({ runId: g.result.runId, harnessId, model: g.result.model, files: g.files, extra: g.extra });
    for (let round = 1; round <= maxRounds; round++) {
      if (signal.aborted) return onAbort();
      const workdir = good.result.workdir;
      db.update(schema.runs).set({ outputValid: true }).where(eq(schema.runs.id, good.result.runId)).run();
      review.keep?.(ctx, infoOf(good), workdir);
      systemEvent(db, jobId, `Review round ${round}/${maxRounds}: the agent looks at what it made, as it rendered, and improves it.`, "info", good.result.runId);
      const r = await attempt(reviewStage(stage, review, { round, maxRounds, workdir, previous: [...previous] }), { continueIn: workdir }, true);
      if (!r.ok) {
        if (r.outcome) return r.outcome;
        review.restore?.(ctx, infoOf(good), workdir);
        systemEvent(db, jobId, `Review round ${round} ended without a valid result (${r.soft}): the version before it is kept.`, "warn");
        return good;
      }
      previous.push(r.value);
      good = r;
      const done = review.satisfied(r.value);
      systemEvent(db, jobId, `Review round ${round}${done ? " (satisfied)" : ""}: ${review.summary(r.value)}`, "info", r.result.runId);
      if (done) return good;
    }
    systemEvent(db, jobId, `Review stopped at the ${maxRounds}-round limit (Settings); the last version is kept.`, "warn");
    return good;
  };

  try {
    if (stage.prepare) {
      systemEvent(db, jobId, "Checking sources over HTTP (independent of any agent)…");
      await stage.prepare(ctx, { fetch: deps.fetch });
    }
    if (signal.aborted) return onAbort();

    const prelude = stage.prelude?.(ctx) ?? null;
    if (prelude && !preludeOf(ctx.job)) {
      const pre = await attempt(preludeStage(stage, prelude));
      if (!pre.ok) return pre.outcome!;
      db.update(schema.runs).set({ outputValid: true }).where(eq(schema.runs.id, pre.result.runId)).run();
      systemEvent(db, jobId, `First run's output valid${pre.recovered ? " (recovered from the final message)" : ""}. ${prelude.producingNote}`, "info", pre.result.runId);
      let produced: Record<string, unknown>;
      try {
        produced = await prelude.produce(ctx, pre.value, { workdir: pre.result.workdir });
      } catch (err) {
        const failed = machineFailure(err);
        if (failed) return failed;
        throw err;
      }
      const record: PreludeRecord = { output: pre.value, produced, runId: pre.result.runId };
      const payload = { ...(getJob(db, jobId)?.payload ?? ctx.job.payload ?? {}), prelude: record };
      db.update(schema.jobs).set({ payload }).where(eq(schema.jobs.id, jobId)).run();
      ctx.job = { ...ctx.job, payload };
      if (signal.aborted) return onAbort();
    }

    const first = await attempt(stage);
    if (!first.ok) return first.outcome!;
    const main = await reviewRounds(first);
    if ("status" in main) return main;
    const { value, files, extra, result } = main;
    const applied = db.transaction((tx) => {
      tx.update(schema.runs).set({ outputValid: true }).where(eq(schema.runs.id, result.runId)).run();
      const res = stage.apply(tx, ctx, value, { runId: result.runId, harnessId, model: result.model, files, extra });
      completeJob(tx, jobId, res);
      return res;
    });
    systemEvent(db, jobId, `Output valid${main.recovered ? " (recovered from the final message)" : ""}. Applied.`, "info", result.runId);
    return { status: "done", result: applied };
  } catch (err) {
    if (err instanceof PolicyRefusal) {
      failJob(db, jobId, err.message);
      systemEvent(db, jobId, err.message, "error");
      return { status: "failed", error: err.message };
    }
    if (signal.aborted) return onAbort();
    return countFailure(`engine error: ${redact((err as Error).message)}`);
  } finally {
    clearInterval(beat);
  }
}

interface RunOptions {
  repair?: { errors: string; previous: string; workdir: string } | { missing: true; workdir: string };
  /** A follow-up run (a review round) in this workdir: its files and output.json stay as they are. */
  continueIn?: string;
}

async function runOnce(deps: EngineDeps, ctx: StageContext, stage: StageModule<unknown>, runner: AgentRunner, signal: AbortSignal, opts: RunOptions): Promise<RunResult> {
  const { db } = deps;
  const job = getJob(db, ctx.job.id)!;
  const harnessId = runner.id;
  const repair = opts.repair;
  const dir = repair?.workdir ?? opts.continueIn ?? path.join(deps.runsDir, `job-${job.id}`, `attempt-${job.attempts}-${harnessId}`);
  mkdirSync(dir, { recursive: true });
  // The canonical path (macOS /var → /private/var) is what the agent sees as its cwd. OpenCode compares written paths
  // against it and refused the output file as "outside the workdir" when the prompt named the symlinked path.
  const workdir = realpathSync(dir);
  const outputPath = path.join(workdir, OUTPUT_FILE);
  if (existsSync(outputPath) && !opts.continueIn && (!repair || "missing" in repair)) rmSync(outputPath);
  if (!repair && !opts.continueIn) stage.setupWorkdir?.(ctx, workdir);

  const base = stage.policy(OUTPUT_FILE);
  let policy: PermissionPolicy = repair && !("missing" in repair) ? { ...base, web: "none", network: "none" } : base;
  const report = runner.checkPolicy(policy);
  if (!report.enforced) {
    if (STRICT_POLICY_STAGES.has(job.stage)) throw new PolicyRefusal(`${harnessId} cannot enforce the ${job.stage} policy: ${report.gaps.join("; ")}`);
    policy = { ...policy, credentials: [] };
    systemEvent(db, job.id, `${harnessId} cannot fully enforce this stage's policy (${report.gaps.join("; ")}). Guardrail 9: running in an isolated workdir with no credentials.`, "warn");
  }

  const isFix = repair && !("missing" in repair);
  const template = loadPrompt(isFix ? "repair" : (stage.promptFor?.(ctx) ?? stage.promptName), deps.promptsDir);
  snapshotPrompt(db, template);
  const vars: Record<string, string> = isFix
    ? { validation_errors: repair.errors, previous_output: repair.previous }
    : stage.promptVars(ctx);
  let prompt = renderPrompt(template.content, {
    ...vars,
    output_path: outputPath,
    output_schema: JSON.stringify(jsonSchemaFor(stage.schema), null, 2),
  });
  if (repair && "missing" in repair) {
    prompt = `Important: a previous attempt at this task finished without writing ${outputPath}. You must write that file.\n\n${prompt}`;
  }

  const hs = ctx.settings.harnesses[harnessId];
  const choice = modelFor(hs, job.stage);
  const state = getHarnessState(db, harnessId);
  const billing = effectiveBilling(hs, state);
  const limitsCfg = ctx.settings.stageLimits[job.stage] ?? { maxTurns: 40, timeoutSec: 900 };
  const maxUsd = runUsdLimit(ctx.settings, limitsCfg.maxUsd, billing, checkGlobalSpend(db, ctx.settings));
  const limits = { maxTurns: limitsCfg.maxTurns, timeoutSec: limitsCfg.timeoutSec, maxUsd };
  const started = Date.now();
  const run = db
    .insert(schema.runs)
    .values({
      jobId: job.id,
      stage: job.stage,
      attempt: job.attempts,
      isRepair: !!repair,
      harnessId,
      adapter: runner.adapter,
      harnessVersion: state?.version ?? null,
      model: choice.model ?? null,
      effort: choice.effort ?? null,
      promptVersion: template.version,
      workdir,
      outputPath,
      status: "running",
      policy: policy as unknown as Record<string, unknown>,
      policyGaps: report.gaps,
      enforced: report.enforced,
      billing,
      startedAt: new Date(started).toISOString(),
    })
    .returning()
    .get();
  systemEvent(
    db,
    job.id,
    `▶ ${repair ? "Repair run" : "Run"} #${run.id} on ${harnessId}${state?.version ? ` ${state.version}` : ""} · model ${choice.model ?? "CLI default"}${choice.effort ? ` (${choice.effort})` : ""}${choice.advisor ? ` · advisor ${choice.advisor}` : ""} · prompt ${template.version} · limits ${limits.maxTurns} turns, ${limits.timeoutSec === undefined ? "no time limit" : `${Math.round(limits.timeoutSec / 60)} min`}${maxUsd ? `, $${maxUsd}` : ""} · billing ${billing}`,
    "info",
    run.id,
  );

  let model: string | null = run.model;
  let lastMessage: string | undefined;
  let error: ErrorEvent | undefined;
  let ok = false;
  const usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; usd?: number; turns?: number } = {};
  let lastUsageWrite = 0;

  try {
    for await (const ev of runner.run({
      stage: job.stage,
      prompt,
      workdir,
      outputPath,
      policy,
      limits,
      model: choice.model,
      effort: choice.effort,
      advisor: choice.advisor,
      signal,
      onProcess: (pid) => db.update(schema.runs).set({ pid }).where(eq(schema.runs.id, run.id)).run(),
    })) {
      const d = describeRunEvent(ev);
      appendEvent(db, { jobId: job.id, runId: run.id, type: ev.type, text: d.text, level: d.level, data: ev as unknown as Record<string, unknown> });
      if (ev.type === "message") lastMessage = ev.text;
      else if (ev.type === "meta") {
        if (ev.model) {
          model = ev.model;
          db.update(schema.runs).set({ model }).where(eq(schema.runs.id, run.id)).run();
        }
        if (ev.rateLimit) recordRateLimit(db, harnessId, ev.rateLimit);
      } else if (ev.type === "usage") {
        Object.assign(usage, Object.fromEntries(Object.entries(ev).filter(([k, v]) => k !== "type" && v !== undefined)));
        if (Date.now() - lastUsageWrite > 1_000) {
          lastUsageWrite = Date.now();
          db.update(schema.runs).set({ inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cachedInputTokens: usage.cachedInputTokens, usd: usage.usd, turns: usage.turns }).where(eq(schema.runs.id, run.id)).run();
        }
      } else if (ev.type === "error") error = ev;
      else if (ev.type === "result") ok = ev.ok;
    }
  } catch (err) {
    error = { type: "error", kind: "crash", raw: `adapter threw: ${(err as Error).message}` };
  }

  if (!ok && !error) error = { type: "error", kind: "unknown", raw: "run ended without a result" };
  db.update(schema.runs)
    .set({
      status: error ? (error.code === "aborted" ? "aborted" : "error") : "ok",
      errorKind: error?.kind ?? null,
      errorCode: error?.code ?? null,
      errorRaw: error ? redact(error.raw).slice(0, 8_000) : null,
      retryAt: error?.retryAt ?? null,
      inputTokens: usage.inputTokens ?? null,
      outputTokens: usage.outputTokens ?? null,
      cachedInputTokens: usage.cachedInputTokens ?? null,
      usd: usage.usd ?? null,
      turns: usage.turns ?? null,
      model,
      durationMs: Date.now() - started,
      endedAt: nowIso(),
    })
    .where(eq(schema.runs.id, run.id))
    .run();
  return { runId: run.id, workdir, outputPath, ok: ok && !error, error: ok ? undefined : error, lastMessage, model };
}
