/** Builders for valid stage outputs, shared by tests across packages (`@oe/core/testing`). */
import { SHAPE_KEYS } from "./schemas/shapes";
import type { Candidate, ScoutOutput, VerifyOutput } from "./schemas/stages";

type CandidateInput = Omit<Candidate, "mechanism_family" | "product_shape"> & { mechanism_family: string; product_shape: string };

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
    product_shape: "file_conversion",
    community: `${title} users`,
    lens: "need",
    wedge: `${title} imports the old format, which nothing else does.`,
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
      testable_market: pass(),
      no_sales: pass(),
      mostly_automated: pass(),
      no_b2b_calls_licenses_inventory: pass(),
      not_dependent_on_bad_ai: pass(),
      judge_it_myself: pass("I can try it on my own data in ten minutes and see whether the result is right."),
    },
    risks: ["vendor ships an update"],
    guardrails: ["nominative use only"],
    failure_modes: ["too few users"],
    first_step_this_week: "Post a helpful answer in the main thread.",
    revenue_ceiling: { buyers: "about 4,000 active forum members", price: "$19 one-off", monthly_usd: 3000, basis: "forum member count" },
    scores: { demand_visibility: 4, structural_reason: 4, why_now_strength: 4, competition_gap: 3, solo_feasibility: 4, revenue_ceiling: 4 },
    honest_verdict: "good",
    ...overrides,
  };
}

export function makeScoutOutput(titles: string[]): ScoutOutput {
  // Spread like a real run has to be (scoutBreadthErrors): at least half consumer products, the rest one shape each;
  // communities differ by title; a third start from a capability.
  const others = SHAPE_KEYS.filter((k) => k !== "consumer_app");
  const consumer = Math.ceil(titles.length / 2);
  const capability = Math.ceil(titles.length / 3);
  const candidates = titles.map((t, i) =>
    makeCandidate(t, { product_shape: i < consumer ? "consumer_app" : others[(i - consumer) % others.length]!, lens: i < capability ? "capability" : "need" }),
  );
  return {
    shortlist: [
      ...candidates.map((c) => ({ title: c.title, mechanism_family: "abandoned_tool", product_shape: c.product_shape, status: "chosen" as const, reason: "strong evidence" })),
      { title: "Generic AI chatbot for dentists", mechanism_family: "other:generic", product_shape: "web_tool", status: "killed", reason: "generic, needs sales" },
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
    wedge?: VerifyOutput["wedge_check"];
    duplicate?: VerifyOutput["duplicate"];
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
    wedge_check: opts.wedge ?? { holds: true, note: "No product found imports the old format." },
    duplicate: opts.duplicate ?? null,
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
