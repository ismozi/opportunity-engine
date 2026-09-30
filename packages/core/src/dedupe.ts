/**
 * Dedupe new Scout candidates against prior opportunities by title / one-liner similarity (SPEC stage 1),
 * and match the kill list.
 */

const STOPWORDS = new Set(
  "a an the and or for of to in on with by from via into your my our their its is are be as at it this that tool tools app apps software service platform using use based new native".split(
    " ",
  ),
);

function stem(w: string): string {
  if (w.length <= 4) return w;
  for (const [suffix, repl] of [
    ["ations", "at"],
    ["ation", "at"],
    ["ions", ""],
    ["ion", ""],
    ["ings", ""],
    ["ing", ""],
    ["ers", ""],
    ["er", ""],
    ["ies", "y"],
    ["es", ""],
    ["ed", ""],
    ["s", ""],
    ["e", ""],
  ] as const) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) return w.slice(0, -suffix.length) + repl;
  }
  return w;
}

export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().normalize("NFKD").split(/[^a-z0-9]+/)) {
    if (!raw || STOPWORDS.has(raw)) continue;
    out.add(stem(raw));
  }
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

export interface Comparable {
  title: string;
  oneLiner: string;
  mechanismFamily?: string;
}

/** 0..1. Titles dominate; the one-liner catches rephrased titles; a shared family adds a little. */
export function similarity(a: Comparable, b: Comparable): number {
  const title = jaccard(tokens(a.title), tokens(b.title));
  const full = jaccard(tokens(`${a.title} ${a.oneLiner}`), tokens(`${b.title} ${b.oneLiner}`));
  const family = a.mechanismFamily && a.mechanismFamily === b.mechanismFamily ? 0.1 : 0;
  return Math.min(1, Math.max(title, full * 1.2) + family);
}

export function findDuplicate<T extends Comparable>(candidate: Comparable, existing: T[], threshold: number): { match: T; score: number } | undefined {
  let best: { match: T; score: number } | undefined;
  for (const e of existing) {
    const score = similarity(candidate, e);
    if (score >= threshold && (!best || score > best.score)) best = { match: e, score };
  }
  return best;
}

/** A kill-list entry matches when all of its (stemmed) words appear in the candidate's title / one-liner / mechanism. */
export function matchKillList(candidate: Comparable & { mechanism?: string }, killList: string[]): string | undefined {
  const hay = tokens(`${candidate.title} ${candidate.oneLiner} ${candidate.mechanism ?? ""}`);
  for (const entry of killList) {
    const need = tokens(entry);
    if (need.size > 0 && [...need].every((t) => hay.has(t))) return entry;
  }
  return undefined;
}
