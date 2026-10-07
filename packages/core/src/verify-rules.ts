/**
 * Guardrails on the verifier's judgment. An adversarial reviewer can always find *a* reason to kill, so a kill only
 * stands when every reason is anchored in text that can be pointed at: a quote from a page the verifier reported,
 * or a quote that is literally in the opportunity. Soft worries go to `concerns` and never kill.
 */
import { normalizeUrl } from "./evidence";
import { overallScore, SCORE_KEYS, SCORE_LABELS, type KillReason, type ScoreKey, type Scores, type VerifyOutput } from "./schemas/stages";

export interface UnsupportedKill {
  reason: KillReason;
  why: string[];
}

export interface KillAssessment {
  /** Kill reasons whose every quote checks out. */
  supported: KillReason[];
  unsupported: UnsupportedKill[];
  /** Constraints marked as failed in constraint_check with no supported kill reason behind them. */
  unbackedConstraints: string[];
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[“”„"‘’'`]/g, "")
    .replace(/\s+/g, " ")
    .trim();

function strings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === "object") return Object.values(v).flatMap(strings);
  return [];
}

export function assessKillReasons(output: VerifyOutput, candidate: unknown): KillAssessment {
  const cited = new Set(
    [...output.sources.map((s) => s.url), ...output.additional_evidence.map((e) => e.url), ...output.competition.flatMap((c) => (c.url ? [c.url] : []))].map(normalizeUrl),
  );
  const candidateText = norm(strings(candidate).join("\n"));
  const supported: KillReason[] = [];
  const unsupported: UnsupportedKill[] = [];
  for (const r of output.kill_reasons) {
    const why: string[] = [];
    if (r.criterion === "constraint" && !r.constraint) why.push("it names no constraint");
    if (r.criterion === "already_served" && !r.evidence.some((e) => e.from === "page")) why.push("a competitor has to be shown on a page, with its URL");
    for (const e of r.evidence) {
      if (e.from === "page") {
        if (!e.url) why.push("a page quote without the page's URL");
        else if (!cited.has(normalizeUrl(e.url))) why.push(`${e.url} is not among the pages it reported`);
      } else if (!candidateText.includes(norm(e.quote))) {
        why.push(`“${e.quote.length > 70 ? `${e.quote.slice(0, 70)}…` : e.quote}” is not in the opportunity`);
      }
    }
    if (why.length) unsupported.push({ reason: r, why });
    else supported.push(r);
  }
  const backed = new Set(supported.filter((r) => r.criterion === "constraint").map((r) => r.constraint));
  const unbackedConstraints = Object.entries(output.constraint_check)
    .filter(([k, v]) => !v.pass && !backed.has(k as KillReason["constraint"]))
    .map(([k]) => k);
  return { supported, unsupported, unbackedConstraints };
}

export interface ScoreChange {
  key: ScoreKey;
  from: number;
  to: number;
  why: string | null;
  /** False when the verifier gave no reason: the researcher's score is kept for the bar. */
  counted: boolean;
}

/**
 * The gap gate (2026-10-07): an idea needs a wedge, one thing it does that nothing else does, and a competition gap of
 * at least this much, however good its other scores. Averaging let strong demand and timing carry ideas Verify itself
 * called crowded: 44 of the first 57 it passed had a competition gap of 2 and about eleven named competitors.
 */
export const MIN_COMPETITION_GAP = 3;
/** When the wedge doesn't hold, the competition gap counts as at most this. */
export const NO_WEDGE_GAP = 2;

export interface WedgeCheck {
  holds: boolean;
  note: string;
}

export interface ScoreBarAssessment {
  /** Overall score of the counted scores (what the bar is compared with). */
  score: number;
  bar: number;
  /** Overall at or above the bar and, when the gap gate applies, the gap gate passed. */
  pass: boolean;
  /** Set when the gap gate applied (outputs with a wedge check): whether the counted competition gap cleared it. */
  gap?: { floor: number; value: number; pass: boolean; wedge: WedgeCheck };
  /** Corrected scores, except changes without a reason, which keep the researcher's value. */
  counted: Scores;
  changes: ScoreChange[];
}

/**
 * The score bar: weak-but-not-fatal ideas are decided by the verifier's corrected scores, not by a free-form verdict.
 * Like a kill reason without a quote, a score change without a reason doesn't count. `reasons` undefined means an
 * output from before score_changes existed (its changes are explained in prose and all count). With a `wedge` check
 * (outputs from 2026-10-07 on) the gap gate applies too: a wedge that doesn't hold caps the competition gap at
 * NO_WEDGE_GAP, and a gap under MIN_COMPETITION_GAP fails whatever the overall.
 */
export function assessScoreBar(
  corrected: Scores,
  scout: Partial<Record<string, number>> | null | undefined,
  reasons: Array<{ score: ScoreKey; why: string }> | undefined,
  bar: number,
  wedge?: WedgeCheck,
): ScoreBarAssessment {
  const counted = { ...corrected };
  const changes: ScoreChange[] = [];
  if (scout) {
    for (const key of SCORE_KEYS) {
      const from = scout[key];
      if (from == null || from === corrected[key]) continue;
      const why = reasons?.find((r) => r.score === key)?.why ?? null;
      const ok = reasons === undefined || why !== null;
      if (!ok) counted[key] = from;
      changes.push({ key, from, to: corrected[key], why, counted: ok });
    }
  }
  if (wedge && !wedge.holds && counted.competition_gap > NO_WEDGE_GAP) counted.competition_gap = NO_WEDGE_GAP;
  const score = overallScore(counted);
  const gap = wedge ? { floor: MIN_COMPETITION_GAP, value: counted.competition_gap, pass: counted.competition_gap >= MIN_COMPETITION_GAP, wedge } : undefined;
  return { score, bar, pass: score >= bar && (gap?.pass ?? true), counted, changes, ...(gap ? { gap } : {}) };
}

const clip = (s: string, n: number) => {
  const t = s.trim().replace(/[.;\s]+$/, "");
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/**
 * "Below the bar: 2.3 after Verify (needs 3.0). Competition gap 2→1: …" — the counted changes that hurt most first.
 * A failed gap gate leads: "No wedge: … (competition gap 2, needs 3)".
 */
export function belowBarReason(bar: ScoreBarAssessment): string {
  if (bar.gap && !bar.gap.pass) {
    const head = bar.gap.wedge.holds ? "Crowded" : "No wedge";
    return `${head}: ${clip(bar.gap.wedge.note, 220)} (competition gap ${bar.gap.value}, needs ${bar.gap.floor}; overall ${bar.score.toFixed(1)}).`;
  }
  const hurt = bar.changes
    .filter((c) => c.counted && c.to < c.from)
    .sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from))
    .slice(0, 3)
    .map((c) => {
      const why = c.why?.trim().replace(/[.;\s]+$/, "");
      return `${SCORE_LABELS[c.key]} ${c.from}→${c.to}${why ? `: ${why.length > 160 ? `${why.slice(0, 160)}…` : why}` : ""}`;
    });
  return `Below the bar: ${bar.score.toFixed(1)} after Verify (needs ${bar.bar.toFixed(1)}).${hurt.length ? ` ${hurt.join("; ")}` : ""}`;
}

/** Structural problems worth one repair run (the agent didn't follow the contract at all). */
export function verifyContractErrors(output: VerifyOutput): string[] {
  const errors: string[] = [];
  if (output.verdict === "kill" && output.kill_reasons.length === 0) errors.push('verdict is "kill" but kill_reasons is empty: give each reason with the quote that proves it, or use "borderline"');
  if (output.verdict !== "kill" && output.kill_reasons.length > 0) errors.push(`verdict is "${output.verdict}" but kill_reasons is not empty: move soft points to concerns, or say "kill"`);
  return errors;
}
