/**
 * Evidence rule (guardrail 7): an opportunity needs at least `minSources` verified sources dated within the last
 * `maxAgeDays` days, or it is auto-killed with a logged reason.
 * A source counts when: the worker's own HTTP check did not prove it missing, the verifier loaded it, the page
 * supports the claim, and its real publication date is within the window (not in the future).
 */

export interface EvidenceInput {
  url: string;
  origin: string;
  claimedPublishedAt?: string | null;
  httpStatus?: number | null;
  httpError?: string | null;
  agentExists?: boolean | null;
  agentSupportsClaim?: boolean | null;
  agentPublishedAt?: string | null;
}

export interface SourceVerdict {
  url: string;
  counted: boolean;
  reason: string;
  date?: string;
}

export interface EvidenceRuleResult {
  pass: boolean;
  count: number;
  verdicts: SourceVerdict[];
  /** Set when the rule fails; used as the KILLED reason. */
  killReason?: string;
}

/** Local calendar date as YYYY-MM-DD. */
export function localYmd(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86_400_000);
}

/** HTTP results that prove a URL does not exist (as opposed to bot blocking or timeouts). */
export function isDefinitiveMiss(httpStatus?: number | null, httpError?: string | null): boolean {
  if (httpStatus === 404 || httpStatus === 410) return true;
  return !!httpError && /ENOTFOUND|EAI_NONAME|getaddrinfo|invalid url/i.test(httpError);
}

export function evaluateSource(src: EvidenceInput, today: string, maxAgeDays: number): SourceVerdict {
  const base = { url: src.url };
  if (isDefinitiveMiss(src.httpStatus, src.httpError)) {
    return { ...base, counted: false, reason: `URL does not exist (${src.httpStatus ? `HTTP ${src.httpStatus}` : src.httpError})` };
  }
  if (src.agentExists !== true) return { ...base, counted: false, reason: "verifier could not load the page" };
  if (src.agentSupportsClaim !== true) return { ...base, counted: false, reason: "page does not support the claim" };
  const date = src.agentPublishedAt ?? null;
  if (!date) return { ...base, counted: false, reason: "no publication date found on the page" };
  const age = daysBetween(date, today);
  if (age < -1) return { ...base, counted: false, reason: `publication date ${date} is in the future`, date };
  if (age > maxAgeDays) return { ...base, counted: false, reason: `published ${date}, ${age} days ago (older than ${maxAgeDays})`, date };
  return { ...base, counted: true, reason: `verified: published ${date} (${Math.max(age, 0)} days ago)`, date };
}

export function applyEvidenceRule(
  sources: EvidenceInput[],
  today: string,
  rule: { minSources: number; maxAgeDays: number },
): EvidenceRuleResult {
  // The same URL cited twice counts once.
  const seen = new Set<string>();
  const verdicts: SourceVerdict[] = [];
  let count = 0;
  for (const s of sources) {
    const v = evaluateSource(s, today, rule.maxAgeDays);
    const key = normalizeUrl(s.url);
    if (v.counted && seen.has(key)) {
      verdicts.push({ ...v, counted: false, reason: "duplicate of another counted source" });
      continue;
    }
    if (v.counted) {
      seen.add(key);
      count++;
    }
    verdicts.push(v);
  }
  const pass = count >= rule.minSources;
  return {
    pass,
    count,
    verdicts,
    killReason: pass
      ? undefined
      : `Evidence rule: ${count} verified source${count === 1 ? "" : "s"} dated within ${rule.maxAgeDays} days (need ${rule.minSources}).`,
  };
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const p of [...u.searchParams.keys()]) if (/^utm_/i.test(p)) u.searchParams.delete(p);
    const s = u.toString();
    return s.endsWith("/") ? s.slice(0, -1) : s;
  } catch {
    return url.trim();
  }
}
