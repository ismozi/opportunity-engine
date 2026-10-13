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
import { STAGES } from "./registry";
import type { StageContext, StageModule, StageToolServer, ValidateResult } from "./types";

export type AbortReason = "harness_disabled" | "kill_switch" | "shutdown" | "chat_stopped";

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
  | { status: "cancelled" }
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

/**
 * A model choice pinned on one job (`payload.modelOverride`: harness + model/effort/advisor), for comparing models on
 * the same input without touching Settings (`scripts/film-ab.ts`). Applies only on that harness: a failover elsewhere
 * runs with that harness's own choice.
 */
export function jobModelOverride(job: { payload?: Record<string, unknown> | null }, harnessId: string): { model?: string; effort?: string; advisor?: string } {
  const o = job.payload?.modelOverride as { harness?: unknown; model?: unknown; effort?: unknown; advisor?: unknown } | undefined;
  if (!o || typeof o !== "object" || o.harness !== harnessId) return {};
  const out: { model?: string; effort?: string; advisor?: string } = {};
  for (const k of ["model", "effort", "advisor"] as const) if (typeof o[k] === "string" && o[k]) out[k] = o[k] as string;
  return out;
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
  // The current payload, not the one the job started with: the run may have added to it (the film studio's state).
  const payload = { ...(getJob(db, job.id)?.payload ?? job.payload ?? {}) };
  const failedOn = new Set(Array.isArray(payload.failedOn) ? (payload.failedOn as string[]) : []);
  failedOn.add(harnessId);
  payload.failedOn = [...failedOn];
  db.update(schema.jobs).set({ payload }).where(eq(schema.jobs.id, job.id)).run();
}

/**
 * Runs one claimed job on one harness: the stage run, with at most one repair run on the same harness.
 * Every exit path leaves the job in a consistent state (done / queued for failover / paused / failed).
 */
export async function executeJob(deps: EngineDeps, jobId: number, harnessId: string, signal: AbortSignal): Promise<JobOutcome> {
  const { db } = deps;
  const job = getJob(db, jobId);
  if (!job) return { status: "failed", error: `job ${jobId} not found` };
  if (job.stage === "verify") {
    const error = "Verify is retired. Scout checks its research; the human reviews the idea.";
    failJob(db, jobId, error);
    return { status: "failed", error };
  }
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
  const ctx: StageContext = { db, job, settings: getSettings(db), now, today: localYmd(now), checkPage: deps.checkPage, renderVideo: deps.renderVideo, fetch: deps.fetch };
  const beat = setInterval(() => heartbeat(db, jobId), deps.heartbeatMs ?? 5_000);

  const onAbort = (): JobOutcome => {
    if (getJob(db, jobId)?.status === "cancelled") return { status: "cancelled" };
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
    if (getJob(db, jobId)?.status === "cancelled") return { status: "cancelled" };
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
  type Attempt = Good | { ok: false; outcome: JobOutcome };

  /** One agent run of `module` and its checks, plus at most one repair run on the same harness. */
  const attempt = async (module: StageModule<unknown>): Promise<Attempt> => {
    let result = await runOnce(deps, ctx, module, runner, signal, {});
    for (let repairUsed = false; ; repairUsed = true) {
      // A run that finished before the abort landed still counts; only an interrupted run is abandoned.
      if (result.error && (result.error.code === "aborted" || signal.aborted)) return { ok: false, outcome: onAbort() };

      if (getJob(db, jobId)?.status === "cancelled") return { ok: false, outcome: { status: "cancelled" } };
      if (result.error) {
        const { kind, retryAt, raw, code } = result.error;
        if (kind === "quota" || kind === "rate_limit" || kind === "auth") {
          const hs = ctx.settings.harnesses[harnessId];
          const minutes = kind === "rate_limit" ? (hs?.rateLimitCooldownMin ?? 5) : (hs?.defaultCooldownMin ?? 60);
          const until = retryAt && Date.parse(retryAt) > Date.now() ? retryAt : new Date(Date.now() + minutes * 60_000).toISOString();
          setCooldown(db, harnessId, until, kind, redact(firstLine(raw)));
          requeueJob(db, jobId, { error: `${harnessId}: ${kind}` });
          systemEvent(
            db,
            jobId,
            `${harnessId} hit a ${kind.replace("_", " ")} error → cooling down until ${until}${retryAt ? "" : " (default cooldown, no reset time given)"}. Job requeued; the stage restarts from the beginning on the next available harness.`,
            "warn",
          );
          return { ok: false, outcome: { status: "requeued", reason: kind } };
        }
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
      let noted: { skipRepair?: string } | void = undefined;
      try {
        noted = module.onInvalidOutput?.(ctx, check.raw);
      } catch (err) {
        systemEvent(db, jobId, `Could not keep notes from the invalid output: ${redact(firstLine((err as Error).message))}`, "warn", result.runId);
      }
      if (noted?.skipRepair) return { ok: false, outcome: countFailure(noted.skipRepair) };
      if (repairUsed) return { ok: false, outcome: countFailure(`output from ${harnessId} is still invalid after one repair run:\n${redact(check.errors)}`) };
      if (signal.aborted) return { ok: false, outcome: onAbort() };
      systemEvent(db, jobId, `Output does not match the schema:\n${check.errors}\nOne repair run on ${harnessId}.`, "warn", result.runId);
      result = await runOnce(deps, ctx, module, runner, signal, {
        repair: check.raw === null ? { missing: true, workdir: result.workdir } : { errors: check.errors, previous: check.raw, workdir: result.workdir },
      });
    }
  };

  try {
    if (stage.prepare) {
      systemEvent(db, jobId, "Checking sources over HTTP (independent of any agent)…");
      await stage.prepare(ctx, { fetch: deps.fetch });
    }
    if (signal.aborted) return onAbort();

    const main = await attempt(stage);
    if (!main.ok) return main.outcome;
    const { value, files, extra, result } = main;
    if (getJob(db, jobId)?.status === "cancelled") return { status: "cancelled" };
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
}

async function runOnce(deps: EngineDeps, ctx: StageContext, stage: StageModule<unknown>, runner: AgentRunner, signal: AbortSignal, opts: RunOptions): Promise<RunResult> {
  const { db } = deps;
  const job = getJob(db, ctx.job.id)!;
  const harnessId = runner.id;
  const repair = opts.repair;
  const dir = repair?.workdir ?? path.join(deps.runsDir, `job-${job.id}`, `attempt-${job.attempts}-${harnessId}`);
  mkdirSync(dir, { recursive: true });
  // The canonical path (macOS /var → /private/var) is what the agent sees as its cwd. OpenCode compares written paths
  // against it and refused the output file as "outside the workdir" when the prompt named the symlinked path.
  const workdir = realpathSync(dir);
  const outputPath = path.join(workdir, OUTPUT_FILE);
  if (existsSync(outputPath) && (!repair || "missing" in repair)) rmSync(outputPath);
  if (!repair) stage.setupWorkdir?.(ctx, workdir);

  const base = stage.policy(OUTPUT_FILE);
  const isFix = repair && !("missing" in repair);
  let policy: PermissionPolicy = isFix ? stage.repair?.policy(OUTPUT_FILE) ?? { ...base, web: "none", network: "none" } : base;
  const report = runner.checkPolicy(policy);
  if (!report.enforced) {
    if (STRICT_POLICY_STAGES.has(job.stage)) throw new PolicyRefusal(`${harnessId} cannot enforce the ${job.stage} policy: ${report.gaps.join("; ")}`);
    policy = { ...policy, credentials: [] };
    systemEvent(db, job.id, `${harnessId} cannot fully enforce this stage's policy (${report.gaps.join("; ")}). Guardrail 9: running in an isolated workdir with no credentials.`, "warn");
  }

  const template = loadPrompt(isFix ? stage.repair?.promptName ?? "repair" : stage.promptName, deps.promptsDir);
  snapshotPrompt(db, template);
  let taskPrompt = "";
  if (isFix && stage.repair) {
    const task = loadPrompt(stage.promptName, deps.promptsDir);
    snapshotPrompt(db, task);
    // The continuation's own contract carries the schema; don't repeat that large schema in the task context.
    const instructions = task.content.replace(/\n[^\n]*Write exactly one JSON file[\s\S]*$/, "");
    taskPrompt = renderPrompt(instructions, {
      ...stage.promptVars(ctx), output_path: outputPath,
      output_schema: JSON.stringify(jsonSchemaFor(stage.schema), null, 2),
    });
  }
  const vars: Record<string, string> = isFix
    ? { validation_errors: repair.errors, previous_output: repair.previous, task_prompt: taskPrompt }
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
  const override = jobModelOverride(job, harnessId);
  // An explicit chat model uses its own default reasoning/advisor, avoiding an incompatible stage pairing.
  const choice = job.stage === "idea_chat" && override.model ? override : { ...modelFor(hs, job.stage), ...override };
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

  let tools: StageToolServer | undefined;
  try {
    tools = stage.serveTools?.(ctx, { workdir, runId: run.id });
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
  } finally {
    await tools?.close();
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
