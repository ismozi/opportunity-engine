import type { ErrorPattern, RunErrorKind } from "./types";

/** First pattern (in order) that matches wins, so list `auth` before `quota` before `rate_limit`. */
export function matchErrorKind(text: string, patterns: readonly ErrorPattern[]): RunErrorKind | undefined {
  if (!text) return undefined;
  for (const p of patterns) {
    let re: RegExp;
    try {
      re = new RegExp(p.pattern, p.flags ?? "i");
    } catch {
      continue; // a bad user-edited pattern must not break classification
    }
    if (re.test(text)) return p.kind;
  }
  return undefined;
}

export function localTimeZone(): string {
  return process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function validTimeZone(tz: string | undefined): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

/** Offset (local − UTC, in ms) of `tz` at the instant `utcMs`. */
function tzOffsetMs(utcMs: number, tz: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Converts a wall-clock time in `tz` to a UTC instant (ms). Month is 1-based; overflowing days roll over. */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, tz: string): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const off1 = tzOffsetMs(guess, tz);
  let utc = guess - off1;
  const off2 = tzOffsetMs(utc, tz);
  if (off2 !== off1) utc = guess - off2;
  return utc;
}

function datePartsIn(tz: string, at: Date): { year: number; month: number; day: number } {
  const dtf = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(at)) parts[p.type] = p.value;
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function monthNumber(word: string): number | undefined {
  const w = word.toLowerCase().replace(/\.$/, "");
  return MONTHS[w] ?? MONTHS[w.slice(0, 3)] ?? undefined;
}

function to24h(hour: number, ampm: string | undefined): number {
  if (!ampm) return hour;
  const pm = ampm.toLowerCase().startsWith("p");
  if (hour === 12) return pm ? 12 : 0;
  return pm ? hour + 12 : hour;
}

const UNIT_MS: Array<[RegExp, number]> = [
  [/^d(ays?)?$/i, 86_400_000],
  [/^(h|hrs?|hours?)$/i, 3_600_000],
  [/^(m|mins?|minutes?)$/i, 60_000],
  [/^(s|secs?|seconds?)$/i, 1_000],
];

function durationMs(phrase: string): number | undefined {
  let total = 0;
  let found = false;
  for (const m of phrase.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)) {
    const unit = UNIT_MS.find(([re]) => re.test(m[2]!));
    if (!unit) continue;
    total += Number(m[1]) * unit[1];
    found = true;
  }
  return found ? total : undefined;
}

const TZ_SUFFIX = String.raw`(?:\s*\(\s*([A-Za-z_]+(?:\/[A-Za-z_+-]+)+|UTC|GMT)\s*\))?`;

/**
 * Extracts "when can I retry" from harness error text. Handles the formats seen in real CLI output:
 *  - Claude Code: rate_limit_event `resetsAt` epochs, "resets 6pm (America/Vancouver)", "resets 4:50pm (Europe/Kiev)",
 *    "resets Sep 23, 1 pm (Asia/Tokyo)", "resets in 6d", legacy "usage limit reached|1712345678"
 *  - Codex: "try again at Jul 12th, 2026 2:04 PM", "try again at 7:58 PM", "try again in 2 days 3 hours 4 minutes"
 *  - generic: ISO timestamps, "Retry-After: 30", "Please try again in 1.338s"
 * Returns an ISO-8601 UTC string, or undefined when nothing parseable is present.
 */
export function parseRetryAt(text: string, now: Date = new Date(), defaultTz: string = localTimeZone()): string | undefined {
  if (!text) return undefined;
  const nowMs = now.getTime();

  // 1. Unix epochs next to a reset marker.
  const epoch = /(?:resets?_?at"?\s*[:=]\s*|\|\s*)(\d{10}|\d{13})\b/i.exec(text);
  if (epoch) {
    const n = Number(epoch[1]);
    return new Date(epoch[1]!.length === 13 ? n : n * 1000).toISOString();
  }

  // 2. ISO timestamps after a reset/retry marker.
  const iso = /(?:reset|try again|retry|until|available)[^\d\n]{0,40}(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/i.exec(text);
  if (iso) {
    const t = Date.parse(iso[1]!);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }

  // 3. Relative durations: "resets in 6d", "try again in 2 days 3 hours", "Retry-After: 30".
  const rel = /(?:resets?|try again|retry)\s+(?:after|in)\s+((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?)+)/i.exec(text);
  if (rel) {
    const ms = durationMs(rel[1]!);
    if (ms !== undefined) return new Date(nowMs + ms).toISOString();
  }
  const retryAfter = /retry-after:?\s*(\d+)/i.exec(text);
  if (retryAfter) return new Date(nowMs + Number(retryAfter[1]) * 1000).toISOString();

  // 4. Month + day (+ optional year, time, zone): "Sep 23, 1 pm (Asia/Tokyo)", "Jul 12th, 2026 2:04 PM".
  const dated = new RegExp(
    String.raw`(?:resets?|try again at|until|available)\s+(?:at\s+|on\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?:,?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?)?` + TZ_SUFFIX,
    "i",
  ).exec(text);
  if (dated) {
    const month = monthNumber(dated[1]!);
    if (month) {
      const tz = validTimeZone(dated[7]) ?? defaultTz;
      const day = Number(dated[2]);
      const hour = dated[4] ? to24h(Number(dated[4]), dated[6]) : 0;
      const minute = dated[5] ? Number(dated[5]) : 0;
      let year = dated[3] ? Number(dated[3]) : datePartsIn(tz, now).year;
      let ms = zonedTimeToUtc(year, month, day, hour, minute, tz);
      if (!dated[3] && ms < nowMs - 86_400_000) {
        year += 1;
        ms = zonedTimeToUtc(year, month, day, hour, minute, tz);
      }
      return new Date(ms).toISOString();
    }
  }

  // 5. Time of day only: "resets 6pm (America/Vancouver)", "try again at 7:58 PM", "resets 19:25".
  const timeOnly = new RegExp(
    String.raw`(?:resets?|try again at|until)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?` + TZ_SUFFIX,
    "i",
  ).exec(text);
  if (timeOnly && (timeOnly[3] || timeOnly[2])) {
    const tz = validTimeZone(timeOnly[4]) ?? defaultTz;
    const hour = to24h(Number(timeOnly[1]), timeOnly[3]);
    const minute = timeOnly[2] ? Number(timeOnly[2]) : 0;
    if (hour < 24 && minute < 60) {
      const today = datePartsIn(tz, now);
      let ms = zonedTimeToUtc(today.year, today.month, today.day, hour, minute, tz);
      if (ms <= nowMs - 60_000) ms = zonedTimeToUtc(today.year, today.month, today.day + 1, hour, minute, tz);
      return new Date(ms).toISOString();
    }
  }

  return undefined;
}
