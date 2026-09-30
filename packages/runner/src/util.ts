import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export function tryParseJson(line: string): unknown {
  const s = line.trim();
  if (!s.startsWith("{") && !s.startsWith("[")) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Keeps the last N lines of text for error reporting. */
export class TailBuffer {
  private lines: string[] = [];
  constructor(private readonly max = 40) {}
  push(line: string): void {
    this.lines.push(line);
    if (this.lines.length > this.max) this.lines.shift();
  }
  text(): string {
    return this.lines.join("\n");
  }
}

/** Per-run temp dir inside the isolated workdir, so agents don't write into the shared system temp. */
export function ensureRunTmp(workdir: string): string {
  const dir = path.join(workdir, ".tmp");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/** Shortens absolute paths inside the workdir for readable tool summaries. */
export function relativize(text: string, workdir: string): string {
  if (!workdir) return text;
  const prefixes = [workdir.endsWith("/") ? workdir : `${workdir}/`];
  if (workdir.startsWith("/var/")) prefixes.push(`/private${prefixes[0]}`);
  let out = text;
  for (const p of prefixes) out = out.split(p).join("./");
  return out;
}

export function summarizeToolInput(input: unknown, workdir: string): string {
  if (!isRecord(input)) return "";
  for (const key of ["query", "url", "file_path", "path", "command", "pattern", "description", "prompt"]) {
    const v = input[key];
    if (typeof v === "string" && v) return truncate(relativize(v, workdir), 240);
  }
  return truncate(relativize(JSON.stringify(input), workdir), 240);
}
