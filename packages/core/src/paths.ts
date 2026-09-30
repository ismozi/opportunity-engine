import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let cachedRoot: string | undefined;

/** Walks up from cwd to the workspace root (the dir with pnpm-workspace.yaml + SPEC.md). */
export function repoRoot(): string {
  if (cachedRoot) return cachedRoot;
  if (process.env.OE_ROOT) return (cachedRoot = path.resolve(process.env.OE_ROOT));
  let dir = process.cwd();
  for (;;) {
    if (existsSync(path.join(dir, "pnpm-workspace.yaml")) && existsSync(path.join(dir, "SPEC.md"))) return (cachedRoot = dir);
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("Could not find the opportunity-engine repo root (set OE_ROOT)");
    dir = parent;
  }
}

/** Loads the repo-root `.env` into process.env (existing variables win). Safe to call repeatedly. */
export function loadRootEnv(): string[] {
  const file = path.join(repoRoot(), ".env");
  if (!existsSync(file)) return [];
  const before = new Set(Object.keys(process.env));
  process.loadEnvFile(file);
  // process.loadEnvFile does not override existing keys; report which names came from .env for redaction.
  return Object.keys(process.env).filter((k) => !before.has(k));
}

// turbopackIgnore: runtime paths, not imports (the dashboard is never deployed, so no bundle tracing is needed).
export function resolveFromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.join(/*turbopackIgnore: true*/ repoRoot(), p);
}

export function dbPath(): string {
  return resolveFromRoot(process.env.OE_DB_PATH || "data/oe.sqlite");
}

/** Agent workdirs. Deliberately outside the repo so agents never auto-load its AGENTS.md / CLAUDE.md. */
export function runsDir(): string {
  const raw = process.env.OE_RUNS_DIR || path.join(os.homedir(), ".opportunity-engine", "runs");
  const dir = raw.startsWith("~/") ? path.join(os.homedir(), raw.slice(2)) : raw;
  const abs = path.resolve(/*turbopackIgnore: true*/ dir);
  const root = repoRoot();
  if (abs === root || abs.startsWith(root + path.sep)) {
    throw new Error(`OE_RUNS_DIR must be outside the repo (${root}); agents would pick up this repo's instructions`);
  }
  return abs;
}

export const promptsDir = () => path.join(repoRoot(), "prompts");
export const recordingsDir = () => path.join(repoRoot(), "fixtures", "recordings");
export const migrationsDir = () => path.join(repoRoot(), "packages", "core", "drizzle");
