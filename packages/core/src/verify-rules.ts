/**
 * Guardrails on the verifier's judgment. An adversarial reviewer can always find *a* reason to kill, so a kill only
 * stands when every reason is anchored in text that can be pointed at: a quote from a page the verifier reported,
 * or a quote that is literally in the opportunity. Soft worries go to `concerns` and never kill.
 */
import { normalizeUrl } from "./evidence";
import type { KillReason, VerifyOutput } from "./schemas/stages";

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

/** Structural problems worth one repair run (the agent didn't follow the contract at all). */
export function verifyContractErrors(output: VerifyOutput): string[] {
  const errors: string[] = [];
  if (output.verdict === "kill" && output.kill_reasons.length === 0) errors.push('verdict is "kill" but kill_reasons is empty: give each reason with the quote that proves it, or use "borderline"');
  if (output.verdict !== "kill" && output.kill_reasons.length > 0) errors.push(`verdict is "${output.verdict}" but kill_reasons is not empty: move soft points to concerns, or say "kill"`);
  return errors;
}
