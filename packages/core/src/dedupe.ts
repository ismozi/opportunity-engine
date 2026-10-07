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

/**
 * "Beacon — personal shutdown radar for…" → "personal shutdown radar for…". Scout names products, and a made-up name
 * shared by nothing else made two versions of the same idea look different. Only a one- or two-word name before the
 * dash is taken for a brand ("Public Charge Readiness - …" keeps its words), and only when a description follows.
 */
export function stripBrand(title: string): string {
  const m = /^\s*([^—–:|]{1,40}?)\s*(?:[—–:|]|\s-\s)\s*(.+)$/.exec(title);
  if (!m || m[1]!.trim().split(/\s+/).length > 2 || m[2]!.trim().split(/\s+/).length < 3) return title;
  return m[2]!.trim();
}

/** 0..1. Titles dominate; the one-liner catches rephrased titles; a shared family adds a little. */
export function similarity(a: Comparable, b: Comparable): number {
  const [ta, tb] = [stripBrand(a.title), stripBrand(b.title)];
  const title = jaccard(tokens(ta), tokens(tb));
  const full = jaccard(tokens(`${ta} ${a.oneLiner}`), tokens(`${tb} ${b.oneLiner}`));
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

/**
 * The earlier ideas closest to `target`, most similar first: cosine over title (brand stripped) + one-liner words,
 * each weighted by how rare it is among all of them, so "companion" or "co-pilot" count for little and "CPAP" or
 * "cloud" for a lot. Used to show Verify the few ideas this one might repeat: on real runs no single threshold
 * separated rephrased duplicates from neighbours, so a reviewer decides, from this short list.
 */
export function nearest<T extends Comparable>(target: Comparable, pool: T[], n: number): Array<{ item: T; score: number }> {
  const docOf = (c: Comparable) => [...tokens(`${stripBrand(c.title)} ${c.oneLiner}`)];
  const docs = pool.map(docOf);
  const mine = docOf(target);
  const df = new Map<string, number>();
  for (const d of [...docs, mine]) for (const t of d) df.set(t, (df.get(t) ?? 0) + 1);
  const N = docs.length + 1;
  const vec = (d: string[]) => new Map(d.map((t) => [t, Math.log((N + 1) / ((df.get(t) ?? 0) + 1)) + 1]));
  const norm = (v: Map<string, number>) => Math.sqrt([...v.values()].reduce((a, x) => a + x * x, 0));
  const tv = vec(mine);
  const tn = norm(tv);
  if (!tn) return [];
  return docs
    .map((d, i) => {
      const v = vec(d);
      let dot = 0;
      for (const [k, w] of tv) dot += w * (v.get(k) ?? 0);
      const vn = norm(v);
      return { item: pool[i]!, score: vn ? dot / (tn * vn) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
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
