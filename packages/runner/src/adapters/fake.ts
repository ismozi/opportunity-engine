import { spawn } from "node:child_process";
import { cpSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type {
  AgentRunner,
  Billing,
  Capabilities,
  DetectResult,
  ModelOptions,
  PermissionPolicy,
  PolicyReport,
  RunErrorCode,
  RunErrorKind,
  RunEvent,
  RunRequest,
} from "../types";

/**
 * Fake adapter: replays recorded runs (normalized RunEvents + the output file) for tests, CI and demos.
 * No subprocess, no tokens. Recordings live in `fixtures/recordings/*.json`; `pnpm record:run` exports a real job.
 *
 * String values in recordings may contain date placeholders resolved at replay time:
 *   {{today}}, {{today-12d}}, {{today+3d}}  → YYYY-MM-DD      {{now}}, {{now+15m}} → ISO timestamp
 */

const RunEventSchema: z.ZodType<RunEvent> = z.union([
  z.object({ type: z.literal("message"), text: z.string() }),
  z.object({ type: z.literal("tool"), name: z.string(), summary: z.string() }),
  z.object({
    type: z.literal("usage"),
    inputTokens: z.number().optional(),
    outputTokens: z.number().optional(),
    cachedInputTokens: z.number().optional(),
    usd: z.number().optional(),
    turns: z.number().optional(),
  }),
  z.object({
    type: z.literal("error"),
    kind: z.enum(["quota", "rate_limit", "auth", "timeout", "crash", "unknown"]),
    retryAt: z.string().optional(),
    raw: z.string(),
    code: z.enum(["max_turns", "max_budget", "aborted", "spawn_failed"]).optional(),
  }),
  z.object({ type: z.literal("meta"), model: z.string().optional(), sessionId: z.string().optional() }),
  z.object({ type: z.literal("result"), ok: z.boolean(), outputPath: z.string().optional() }),
]) as z.ZodType<RunEvent>;

export const RecordingSchema = z.object({
  version: z.literal(1),
  /** Where it came from: "hand-authored demo data" or "recorded from job <id> (<harness>) on <date>". */
  source: z.string(),
  stage: z.string(),
  model: z.string().default("fake-model"),
  events: z.array(z.object({ delayMs: z.number().min(0).default(0), event: RunEventSchema })),
  /** JSON written to the output path at the end of the run. */
  output: z.unknown().optional(),
  /** Raw text written instead of `output` (e.g. invalid JSON for repair tests). */
  outputRaw: z.string().optional(),
  /** Output chosen by the first key found in the prompt (e.g. a candidate title for Verify). */
  outputsByKey: z.record(z.string(), z.unknown()).optional(),
  /**
   * A page the run writes into `site/` in its workdir, copied from a folder (relative to the recordings directory,
   * e.g. "../landing/trailshelf/site"), so sample pages live once in fixtures/landing. `siteDirByKey` picks by the same
   * rule as `outputsByKey` ("" for a run that writes no files).
   */
  siteDir: z.string().optional(),
  siteDirByKey: z.record(z.string(), z.string()).optional(),
  /** The workdir folder the files are copied into (default "site"; "video" for video compositions). */
  siteTarget: z.string().regex(/^[a-z]+$/).optional(),
  /**
   * Shell commands the run executes in its workdir after its files and output are written (the film studio's
   * `./film …`), in order; each becomes a `tool` event with its exit code and the start of its output.
   * `commandsByKey` picks by the same rule as `outputsByKey`.
   */
  commands: z.array(z.string()).optional(),
  commandsByKey: z.record(z.string(), z.array(z.string())).optional(),
});
export type Recording = z.infer<typeof RecordingSchema>;

export interface FakeFault {
  /** Only runs of this stage are affected (default: any stage). */
  stage?: string;
  /** Emit the fault after this many replayed events. */
  afterEvents: number;
  kind: RunErrorKind;
  raw: string;
  /** ISO timestamp, or relative like "+15m" / "+2h". */
  retryAt?: string;
  code?: RunErrorCode;
  /** How many runs it affects (default 1). */
  times?: number;
}

export interface FakeOptions {
  id?: string;
  recordingsDir: string;
  /** Where a recording's `siteDir` paths resolve (default: recordingsDir). Tests that copy recordings elsewhere keep the pages. */
  siteBase?: string;
  /** stage → recording name(s). With several names, successive runs of that stage use them in order (last repeats). */
  recordings: Record<string, string | string[]>;
  /** 1 = recorded delays, 0 = instant, 0.25 = 4× faster. */
  speed?: number;
  faults?: FakeFault[];
  enforcesPolicy?: boolean;
  billing?: Billing;
  model?: string;
  installed?: boolean;
  authenticated?: boolean;
  now?: () => Date;
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function resolvePlaceholders<T>(value: T, now: Date): T {
  if (typeof value === "string") {
    return value.replace(/\{\{(today|now)(?:([+-])(\d+)([dhm]))?\}\}/g, (_m, base: string, sign?: string, n?: string, unit?: string) => {
      const d = new Date(now.getTime());
      if (sign && n && unit) {
        const amount = Number(n) * (sign === "-" ? -1 : 1);
        if (unit === "d") d.setDate(d.getDate() + amount);
        else if (unit === "h") d.setTime(d.getTime() + amount * 3_600_000);
        else d.setTime(d.getTime() + amount * 60_000);
      }
      return base === "today" ? ymd(d) : d.toISOString();
    }) as T;
  }
  if (Array.isArray(value)) return value.map((v) => resolvePlaceholders(v, now)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolvePlaceholders(v, now);
    return out as T;
  }
  return value;
}

function resolveRetryAt(spec: string | undefined, now: Date): string | undefined {
  if (!spec) return undefined;
  const rel = /^\+(\d+)([smhd])$/.exec(spec);
  if (!rel) return spec;
  const ms = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[rel[2] as "s" | "m" | "h" | "d"];
  return new Date(now.getTime() + Number(rel[1]) * ms).toISOString();
}

/** Runs one recorded command in the workdir (asynchronously: the film studio answers it from this same process). */
function runCommand(command: string, cwd: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };
    // Cast: some frameworks declare required ProcessEnv keys.
    const child = spawn("/bin/sh", ["-c", command], { cwd, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d: Buffer) => (output += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (output += d.toString("utf8")));
    child.on("error", (err) => resolve({ code: 127, output: err.message }));
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}

export function loadRecording(dir: string, name: string): Recording {
  const file = path.join(dir, name.endsWith(".json") ? name : `${name}.json`);
  return RecordingSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

export class FakeRunner implements AgentRunner {
  readonly id: string;
  readonly adapter = "fake" as const;
  private runsByStage = new Map<string, number>();
  private faultUses = new Map<number, number>();

  constructor(private readonly opts: FakeOptions) {
    this.id = opts.id ?? "fake";
  }

  async detect(): Promise<DetectResult> {
    const installed = this.opts.installed ?? true;
    const authenticated = this.opts.authenticated ?? true;
    return { installed, authenticated: installed && authenticated, version: "fake-1", billing: this.opts.billing ?? "api", detail: "replays recorded runs" };
  }

  capabilities(): Capabilities {
    return {
      webSearch: true,
      webFetch: true,
      shell: false,
      fileWrite: true,
      networkControl: true,
      sandboxEnforcement: this.opts.enforcesPolicy ?? true,
      streamingJson: true,
      nativeStructuredOutput: false,
      costReporting: true,
      tokenReporting: true,
    };
  }

  async modelOptions(): Promise<ModelOptions> {
    return {
      models: [
        { id: "fake-model-a", label: "Fake model A" },
        { id: "fake-model-b", label: "Fake model B" },
      ],
      efforts: ["low", "high"],
      allowCustom: true,
      source: "fake adapter",
    };
  }

  checkPolicy(_policy: PermissionPolicy): PolicyReport {
    return this.opts.enforcesPolicy === false
      ? { enforced: false, gaps: ["fake adapter configured as non-enforcing (test)"] }
      : { enforced: true, gaps: [] };
  }

  private pickRecording(stage: string): Recording {
    const spec = this.opts.recordings[stage] ?? this.opts.recordings["*"];
    if (!spec) throw new Error(`fake adapter "${this.id}" has no recording for stage "${stage}"`);
    const names = Array.isArray(spec) ? spec : [spec];
    const n = this.runsByStage.get(stage) ?? 0;
    this.runsByStage.set(stage, n + 1);
    return loadRecording(this.opts.recordingsDir, names[Math.min(n, names.length - 1)]!);
  }

  private pickFault(stage: string): FakeFault | undefined {
    const faults = this.opts.faults ?? [];
    for (let i = 0; i < faults.length; i++) {
      const f = faults[i]!;
      if (f.stage && f.stage !== stage) continue;
      const used = this.faultUses.get(i) ?? 0;
      if (used >= (f.times ?? 1)) continue;
      this.faultUses.set(i, used + 1);
      return f;
    }
    return undefined;
  }

  async *run(req: RunRequest): AsyncIterable<RunEvent> {
    const now = this.opts.now?.() ?? new Date();
    const started = Date.now();
    const speed = this.opts.speed ?? 0;
    const rec = resolvePlaceholders(this.pickRecording(req.stage), now);
    const fault = this.pickFault(req.stage);

    yield { type: "meta", model: req.model ?? this.opts.model ?? rec.model, sessionId: `fake-${Date.now().toString(36)}` };

    let emitted = 0;
    for (const { delayMs, event } of rec.events) {
      if (fault && emitted >= fault.afterEvents) {
        yield { type: "error", kind: fault.kind, raw: fault.raw, retryAt: resolveRetryAt(fault.retryAt, now), code: fault.code };
        yield { type: "result", ok: false };
        return;
      }
      if (delayMs > 0 && speed > 0) {
        try {
          await sleep(delayMs * speed, undefined, { signal: req.signal });
        } catch {
          // aborted while sleeping
        }
      }
      if (req.signal?.aborted) {
        yield { type: "error", kind: "unknown", code: "aborted", raw: "run aborted" };
        yield { type: "result", ok: false };
        return;
      }
      if (req.limits.timeoutSec !== undefined && (Date.now() - started) / 1000 > req.limits.timeoutSec) {
        yield { type: "error", kind: "timeout", raw: `timed out after ${req.limits.timeoutSec}s` };
        yield { type: "result", ok: false };
        return;
      }
      if (event.type === "result") break;
      yield event;
      emitted++;
    }
    if (fault) {
      yield { type: "error", kind: fault.kind, raw: fault.raw, retryAt: resolveRetryAt(fault.retryAt, now), code: fault.code };
      yield { type: "result", ok: false };
      return;
    }

    let body: string | undefined;
    if (rec.outputRaw !== undefined) body = rec.outputRaw;
    else if (rec.outputsByKey) {
      const key = Object.keys(rec.outputsByKey).find((k) => req.prompt.includes(k));
      const chosen = key !== undefined ? rec.outputsByKey[key] : rec.output;
      if (chosen !== undefined) body = JSON.stringify(chosen, null, 2);
    } else if (rec.output !== undefined) body = JSON.stringify(rec.output, null, 2);

    const siteKey = rec.siteDirByKey ? Object.keys(rec.siteDirByKey).find((k) => req.prompt.includes(k)) : undefined;
    const site = siteKey !== undefined ? rec.siteDirByKey![siteKey] : rec.siteDir;
    if (site) {
      const from = path.resolve(this.opts.siteBase ?? this.opts.recordingsDir, site);
      cpSync(from, path.join(req.workdir, rec.siteTarget ?? "site"), { recursive: true });
    }
    if (body !== undefined) {
      const tmp = `${req.outputPath}.tmp`;
      writeFileSync(tmp, body);
      renameSync(tmp, req.outputPath);
    }
    const cmdKey = rec.commandsByKey ? Object.keys(rec.commandsByKey).find((k) => req.prompt.includes(k)) : undefined;
    const commands = cmdKey !== undefined ? rec.commandsByKey![cmdKey]! : (rec.commands ?? []);
    if (commands.length && !req.policy.shell) throw new Error(`fake adapter "${this.id}": the recording runs commands but the policy has no shell`);
    for (const command of commands) {
      const r = await runCommand(command, req.workdir);
      yield { type: "tool", name: "shell", summary: `${command} → exit ${r.code}: ${r.output.trim().slice(0, 600)}` };
    }
    yield { type: "result", ok: true, outputPath: existsSync(req.outputPath) ? req.outputPath : undefined };
  }
}
