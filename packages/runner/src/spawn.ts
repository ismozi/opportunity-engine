import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

export interface SpawnSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Written to stdin, then stdin is closed. */
  stdin?: string;
  /** Unset = no time limit. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Time between SIGTERM and SIGKILL. */
  killGraceMs?: number;
  /** Called once the child has a pid (the engine records it to clean up orphans after a crash). */
  onSpawn?: (pid: number) => void;
}

export type ProcEvent =
  | { type: "stdout"; line: string }
  | { type: "stderr"; line: string }
  | {
      type: "exit";
      code: number | null;
      signal: string | null;
      timedOut: boolean;
      aborted: boolean;
      /** Set when the process could not be started at all (e.g. command not found). */
      spawnError?: string;
    };

/** Minimal unbounded async queue used to bridge event emitters to an async iterator. */
export class AsyncQueue<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private waiters: Array<(r: IteratorResult<T>) => void> = [];
  private ended = false;

  push(item: T): void {
    if (this.ended) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value: item, done: false });
    else this.items.push(item);
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length > 0) return Promise.resolve({ value: this.items.shift() as T, done: false });
        if (this.ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}

/** Kills a detached child's whole process group (the agent CLI and anything it spawned). */
export function killProcessTree(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // already gone
    }
  }
}

/**
 * Spawns a process in its own process group and yields its stdout/stderr line by line, then one `exit` event.
 * Timeout and abort kill the whole group (SIGTERM, then SIGKILL after a grace period).
 */
export async function* spawnLines(spec: SpawnSpec): AsyncGenerator<ProcEvent> {
  const queue = new AsyncQueue<ProcEvent>();
  const grace = spec.killGraceMs ?? 5_000;
  let timedOut = false;
  let aborted = false;
  let exited = false;
  let spawnError: string | undefined;
  let killTimer: NodeJS.Timeout | undefined;

  let child: ChildProcess;
  try {
    child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      // A fresh allow-listed env, never the parent's (cast: some frameworks declare required ProcessEnv keys).
      env: spec.env as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
  } catch (err) {
    yield { type: "exit", code: null, signal: null, timedOut: false, aborted: false, spawnError: String(err) };
    return;
  }

  const terminate = () => {
    if (exited || child.pid === undefined) return;
    killProcessTree(child.pid, "SIGTERM");
    killTimer = setTimeout(() => {
      if (!exited && child.pid !== undefined) killProcessTree(child.pid, "SIGKILL");
    }, grace);
  };

  const timer =
    spec.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          terminate();
        }, spec.timeoutMs);

  const onAbort = () => {
    aborted = true;
    terminate();
  };
  if (spec.signal) {
    if (spec.signal.aborted) onAbort();
    else spec.signal.addEventListener("abort", onAbort, { once: true });
  }

  const finish = (code: number | null, signal: string | null) => {
    if (exited) return;
    exited = true;
    clearTimeout(timer);
    if (killTimer) clearTimeout(killTimer);
    spec.signal?.removeEventListener("abort", onAbort);
    queue.push({ type: "exit", code, signal, timedOut, aborted, spawnError });
    queue.end();
  };

  child.on("error", (err) => {
    spawnError = err.message;
    // If the process never started there will be no 'close' event carrying useful info.
    if (child.pid === undefined) finish(null, null);
  });
  if (child.pid !== undefined) spec.onSpawn?.(child.pid);

  if (child.stdout) createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", (line) => queue.push({ type: "stdout", line }));
  if (child.stderr) createInterface({ input: child.stderr, crlfDelay: Infinity }).on("line", (line) => queue.push({ type: "stderr", line }));
  child.on("close", (code, signal) => finish(code, signal));

  if (child.stdin) {
    child.stdin.on("error", () => {
      // The child may exit before reading stdin (e.g. bad flags); that surfaces via the exit code.
    });
    child.stdin.end(spec.stdin ?? "");
  }

  try {
    for await (const ev of queue) yield ev;
  } finally {
    // Consumer stopped early (or threw): never leave the agent running.
    if (!exited && child.pid !== undefined) killProcessTree(child.pid, "SIGKILL");
    clearTimeout(timer);
    if (killTimer) clearTimeout(killTimer);
  }
}

/** Runs a short command to completion and returns its output (used by detect()). */
export async function runCapture(
  command: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string>; timeoutMs?: number },
): Promise<{ code: number | null; stdout: string; stderr: string; spawnError?: string; timedOut: boolean }> {
  const out: string[] = [];
  const err: string[] = [];
  let result = { code: null as number | null, spawnError: undefined as string | undefined, timedOut: false };
  for await (const ev of spawnLines({ command, args, cwd: opts.cwd, env: opts.env, timeoutMs: opts.timeoutMs ?? 15_000 })) {
    if (ev.type === "stdout") out.push(ev.line);
    else if (ev.type === "stderr") err.push(ev.line);
    else result = { code: ev.code, spawnError: ev.spawnError, timedOut: ev.timedOut };
  }
  return { ...result, stdout: out.join("\n"), stderr: err.join("\n") };
}
