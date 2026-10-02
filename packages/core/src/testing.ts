/** Builders for valid stage outputs, shared by tests across packages (`@oe/core/testing`). */
import type { Candidate, ScoutOutput, VerifyOutput } from "./schemas/stages";

type CandidateInput = Omit<Candidate, "mechanism_family"> & { mechanism_family: string };

const pass = (note = "ok") => ({ pass: true, note });

export function daysAgo(n: number, from: Date = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function makeCandidate(title: string, overrides: Partial<CandidateInput> = {}): CandidateInput {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return {
    title,
    one_liner: `${title}: a small tool for a specific audience`,
    mechanism_family: "abandoned_tool",
    mechanism: "The vendor stopped maintaining it while users still depend on it.",
    why_now: "A platform change broke the old tool this quarter.",
    first_principle: "Users with sunk data need a way out. Incumbents have no incentive. One developer can bridge the format.",
    evidence: [
      { url: `https://example.com/${slug}/announcement`, title: "Announcement", published_at: daysAgo(10), kind: "trigger", claim: "The platform change was announced." },
      { url: `https://forum.example.org/${slug}/thread`, title: "User thread", published_at: daysAgo(20), kind: "demand", claim: "Users are asking for a replacement." },
    ],
    competition: [{ name: "Generic Alternative", pricing: "free", gap: "does not import the old format" }],
    customers_self_identify: [{ channel: "thread", detail: "vendor forum threads", url: `https://forum.example.org/${slug}` }],
    machine: { radar: "watch the forum", engine: "converter app", front_door: "forum replies + search", monetization: "one-time purchase" },
    live_targets: [{ name: "forum thread", evidence_url: `https://forum.example.org/${slug}/thread`, note: "active this month" }],
    constraint_check: {
      capital_under_100: pass(),
      revenue_30d: pass(),
      global: pass(),
      no_sales: pass(),
      mostly_automated: pass(),
      no_b2b_calls_licenses_inventory: pass(),
      not_dependent_on_bad_ai: pass(),
    },
    risks: ["vendor ships an update"],
    guardrails: ["nominative use only"],
    failure_modes: ["too few users"],
    first_step_this_week: "Post a helpful answer in the main thread.",
    scores: { demand_visibility: 4, structural_reason: 4, why_now_strength: 4, competition_gap: 3, solo_feasibility: 4, obviousness_penalty: 2 },
    honest_verdict: "good",
    ...overrides,
  };
}

export function makeScoutOutput(titles: string[]): ScoutOutput {
  const candidates = titles.map((t) => makeCandidate(t));
  return {
    shortlist: [
      ...titles.map((t) => ({ title: t, mechanism_family: "abandoned_tool", status: "chosen" as const, reason: "strong evidence" })),
      { title: "Generic AI chatbot for dentists", mechanism_family: "other:generic", status: "killed", reason: "generic, needs sales" },
    ],
    candidates: candidates as ScoutOutput["candidates"],
  };
}

export function makeVerifyOutput(
  candidate: CandidateInput,
  opts: {
    verdict?: "pass" | "kill";
    dates?: Array<string | null>;
    supports?: boolean[];
    exists?: boolean[];
    killReasons?: VerifyOutput["kill_reasons"];
    /** Corrected scores (default: the candidate's); give a reason for each change in scoreChanges. */
    scores?: Partial<VerifyOutput["corrected_scores"]>;
    scoreChanges?: VerifyOutput["score_changes"];
  } = {},
): VerifyOutput {
  const competitor = "https://alternative.example.com/pricing";
  return {
    case_for: "People ask for this every week in public threads, and nothing they can buy does the whole job.",
    sources: candidate.evidence.map((e, i) => ({
      url: e.url,
      exists: opts.exists?.[i] ?? true,
      actual_published_at: opts.dates ? (opts.dates[i] ?? null) : e.published_at,
      date_evidence: "byline",
      supports_claim: opts.supports?.[i] ?? true,
      note: "checked",
    })),
    additional_evidence: [],
    competition: [{ name: "Generic Alternative", url: competitor, pricing: "free", gap: "no import", found_via: "search: tool alternative" }],
    competition_verdict: "The gap is real.",
    constraint_check: candidate.constraint_check,
    corrected_scores: { ...candidate.scores, ...opts.scores },
    score_changes: opts.scoreChanges ?? [],
    verdict: opts.verdict ?? "pass",
    kill_reasons:
      opts.killReasons ??
      (opts.verdict === "kill"
        ? [{ criterion: "already_served", reason: "A free tool already does the same job for the same people.", evidence: [{ from: "page", url: competitor, quote: "Import everything, free forever." }] }]
        : []),
    concerns: [],
    summary: opts.verdict === "kill" ? "Killed: already well served." : "Survives review.",
  };
}
