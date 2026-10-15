import { z } from "zod";
import { FAMILY_KEYS, normalizeFamily } from "./families";
import { SHAPE_KEYS, normalizeShape } from "./shapes";

/** Accepts "YYYY-MM-DD" or a full ISO timestamp; normalizes to "YYYY-MM-DD" and rejects impossible dates. */
export const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/, "must be an ISO date (YYYY-MM-DD)")
  .transform((s) => s.slice(0, 10))
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "not a real calendar date");

const HttpUrl = z.url({ protocol: /^https?$/ });
const Score = z.number().min(1).max(5);

export const MechanismFamilyField = z
  .string()
  .min(1)
  .transform(normalizeFamily)
  .meta({ description: `One of: ${FAMILY_KEYS.join(", ")} — or "other:<short_name>" if none fits.` });

export const ProductShapeField = z
  .string()
  .min(1)
  .transform(normalizeShape)
  .meta({ description: `What the customer gets. One of: ${SHAPE_KEYS.join(", ")} — or "other:<short_name>" if none fits.` });

export const EvidenceSchema = z.object({
  url: HttpUrl,
  title: z.string(),
  published_at: IsoDate.meta({ description: "Publication date of the source (ISO YYYY-MM-DD). Required." }),
  kind: z.enum(["trigger", "demand"]),
  claim: z.string().meta({ description: "What this source is cited for." }),
  quote: z.string().optional(),
});

const Check = z.object({ pass: z.boolean(), note: z.string() });
/**
 * The constraints every opportunity must satisfy (SPEC section 1). "first_revenue" (first revenue within 90 days,
 * 30 days before 2026-10-04) was dropped on 2026-10-05: it held Scout to small tools that could sell in weeks.
 * "global" (global market, not local) was replaced on 2026-10-07 by "testable_market": a market can be one country or
 * city, as long as a landing page can reach its customers online. Verify applied "global" unevenly (US-only ideas that
 * argued "the app is downloadable worldwide" passed, the ones that said "US only" were killed).
 * "judge_it_myself" was added on 2026-10-12: Scout kept finding products for situations the user doesn't share (a
 * condition, a trade, a status), which they could never check before shipping. Outputs from before don't have it.
 */
export const CONSTRAINT_KEYS = [
  "capital_under_100",
  "testable_market",
  "no_sales",
  "mostly_automated",
  "no_b2b_calls_licenses_inventory",
  "not_dependent_on_bad_ai",
  "judge_it_myself",
] as const;
export type ConstraintKey = (typeof CONSTRAINT_KEYS)[number];
/** Constraints older outputs were checked against: still shown on those opportunities, under their own labels. */
export const LEGACY_CONSTRAINT_KEYS = ["global", "first_revenue", "revenue_30d"] as const;
type StoredCheck = { pass: boolean; note?: string };
/** Stored checks in display order: the current constraints, then any retired one the output was checked against. */
export function constraintRows(checks: Record<string, StoredCheck | undefined>): Array<{ key: string; check: StoredCheck | undefined }> {
  const legacy = LEGACY_CONSTRAINT_KEYS.filter((k) => checks[k]).map((k) => ({ key: k as string, check: checks[k] }));
  const current = CONSTRAINT_KEYS.filter((k) => k !== "judge_it_myself" || checks[k]);
  return [...current.map((k) => ({ key: k as string, check: checks[k] })), ...legacy];
}
export const ConstraintCheckSchema = z.object({
  capital_under_100: Check,
  testable_market: Check,
  no_sales: Check,
  mostly_automated: Check,
  no_b2b_calls_licenses_inventory: Check,
  not_dependent_on_bad_ai: Check,
  /** Optional here so stored outputs stay readable; new Scout research requires it (`ResearchedScoutOutputSchema`). */
  judge_it_myself: Check.optional(),
});
const JudgeItMyselfCheck = Check.extend({
  note: z.string().min(20).meta({
    description: "How I would try the product myself, with no special expertise or situation, and tell a good result from a bad one. Fail it when only a professional or someone in a specific condition, job, place or life event could tell.",
  }),
});

/**
 * How `revenue_ceiling` scores a monthly revenue estimate. Raised on 2026-10-05 (it topped out at "over $15k"), so a
 * consumer product with a large market can score above a niche tool; Scout and Verify get it from here.
 */
export const REVENUE_CEILING_SCALE = "1 = under $1k, 2 = $1k–5k, 3 = $5k–20k, 4 = $20k–100k, 5 = over $100k";

export const ScoresSchema = z.object({
  demand_visibility: Score,
  structural_reason: Score,
  why_now_strength: Score,
  competition_gap: Score,
  solo_feasibility: Score.meta({
    description: "Can one developer working with today's AI coding agents build it and run it? Score the work, not its size: a full app with accounts, payments and a mobile client is a few weeks of such work.",
  }),
  revenue_ceiling: Score.meta({ description: `What it could earn per month once it wins the buyers it can reach: ${REVENUE_CEILING_SCALE}.` }),
});
export type Scores = z.infer<typeof ScoresSchema>;
export const SCORE_KEYS = ["demand_visibility", "structural_reason", "why_now_strength", "competition_gap", "solo_feasibility", "revenue_ceiling"] as const;
export type ScoreKey = (typeof SCORE_KEYS)[number];
export const SCORE_LABELS: Record<ScoreKey, string> = {
  demand_visibility: "Visible demand",
  structural_reason: "Structural reason",
  why_now_strength: "Why now",
  competition_gap: "Competition gap",
  solo_feasibility: "Solo feasibility",
  revenue_ceiling: "Revenue ceiling",
};
/** Scored before 2026-10-04 (replaced by revenue_ceiling): 1 = non-obvious, 5 = the first thing anyone would think of. */
export const LEGACY_SCORE_LABELS: Record<string, string> = { obviousness_penalty: "Obviousness (old score)" };
export const scoreLabel = (key: string): string => SCORE_LABELS[key as ScoreKey] ?? LEGACY_SCORE_LABELS[key] ?? key;

/** Scout's estimate of the size of the prize, so a tiny niche can't score like a real market. */
export const RevenueCeilingSchema = z.object({
  buyers: z.string().meta({ description: "How many people could plausibly buy, and how you counted them (users of a product, members of a community, searches)." }),
  price: z.string().meta({ description: "What they would pay and how often (one-off, monthly, yearly)." }),
  monthly_usd: z.number().min(0).meta({ description: "Monthly revenue once it wins the buyers it can reach (within about two years), in USD." }),
  basis: z.string().meta({ description: "The sources or numbers behind the estimate." }),
});

/**
 * Where a candidate starts. Added 2026-10-07: every real run started from a gap (a shutdown, a rule, a letter to
 * answer), which produced repair products nobody gets excited about. Scout must also start from what AI can newly do.
 */
export const LENSES = ["capability", "need"] as const;

/** Appendix B: Candidate. */
export const CandidateSchema = z.object({
  title: z.string().min(3),
  one_liner: z.string().min(3),
  mechanism_family: MechanismFamilyField,
  product_shape: ProductShapeField,
  community: z.string().min(2).meta({
    description: "The one product, platform or community most of its customers are found through, by name (\"Affinity\", \"Foundry VTT\", \"r/sewing\", \"Shopify sellers\"), or \"general search\" when no single one dominates.",
  }),
  lens: z.enum(LENSES).meta({
    description: '"capability": it starts from something AI can newly do that people will want. "need": it starts from a problem people have that is served badly.',
  }),
  mechanism: z.string().meta({ description: "The structural reason it exists." }),
  wedge: z.string().min(10).meta({
    description: "In one sentence, the one thing it does for its customers that nothing they can get today does. A combination of features other products each offer is not a wedge.",
  }),
  why_now: z.string().meta({ description: "What recently changed." }),
  first_principle: z.string().meta({ description: "2-3 sentences." }),
  evidence: z.array(EvidenceSchema).min(1),
  competition: z.array(z.object({ name: z.string(), url: z.string().optional(), pricing: z.string().optional(), gap: z.string() })),
  customers_self_identify: z.array(
    z.object({ channel: z.enum(["search", "thread", "marketplace", "owned_product"]), detail: z.string(), url: z.string().optional() }),
  ),
  machine: z.object({ radar: z.string(), engine: z.string(), front_door: z.string(), monetization: z.string() }),
  live_targets: z.array(z.object({ name: z.string(), evidence_url: z.string().optional(), note: z.string() })),
  constraint_check: ConstraintCheckSchema,
  risks: z.array(z.string()),
  guardrails: z.array(z.string()),
  failure_modes: z.array(z.string()),
  first_step_this_week: z.string(),
  revenue_ceiling: RevenueCeilingSchema,
  scores: ScoresSchema,
  honest_verdict: z.enum(["strong", "good", "mediocre"]),
});
export type Candidate = z.infer<typeof CandidateSchema>;

/** Appendix B: ScoutOutput. */
export const ScoutOutputSchema = z.object({
  shortlist: z.array(
    z.object({ title: z.string(), mechanism_family: z.string(), product_shape: z.string(), status: z.enum(["chosen", "killed"]), reason: z.string() }),
  ),
  candidates: z.array(CandidateSchema).min(3).max(5),
});
export type ScoutOutput = z.infer<typeof ScoutOutputSchema>;

export const VerifySourceSchema = z.object({
  url: HttpUrl.meta({ description: "The source URL exactly as listed in the opportunity's evidence." }),
  exists: z.boolean().meta({ description: "The page loaded and is the page described." }),
  actual_published_at: IsoDate.nullable().meta({ description: "Publication date shown on the page (YYYY-MM-DD), or null if none found." }),
  date_evidence: z.string().meta({ description: "Where on the page the date comes from." }),
  supports_claim: z.boolean(),
  note: z.string(),
  quote: z.string().optional().meta({ description: "Sentence from the page that supports (or contradicts) the claim." }),
});

/** A piece of text a kill reason stands on: a quote from a page the verifier fetched, or from the opportunity itself. */
export const KillEvidenceSchema = z.object({
  from: z.enum(["page", "opportunity"]).meta({ description: '"page": a page you fetched (give its url). "opportunity": text quoted from the opportunity JSON above.' }),
  url: HttpUrl.optional().meta({ description: "Required when from is \"page\": the page the quote is on. It must also appear in sources, additional_evidence or competition." }),
  quote: z.string().min(12).meta({ description: "The exact words, copied, that prove the failure." }),
});
export type KillEvidence = z.infer<typeof KillEvidenceSchema>;

/** A hard, checkable reason to kill. Anything softer belongs in `concerns`. */
export const KillReasonSchema = z.object({
  criterion: z.enum(["constraint", "already_served", "no_live_demand"]).meta({
    description: '"constraint": it fails one of the constraints (name it in `constraint`). "already_served": a named product already does the same job for the same customer. "no_live_demand": the demand evidence does not hold.',
  }),
  constraint: z.enum(CONSTRAINT_KEYS).optional(),
  reason: z.string().min(10),
  evidence: z.array(KillEvidenceSchema).min(1),
});
export type KillReason = z.infer<typeof KillReasonSchema>;

export const VerifyOutputSchema = z.object({
  case_for: z.string().min(40).meta({ description: "The strongest honest case FOR this opportunity, written before you look for reasons to kill it." }),
  sources: z.array(VerifySourceSchema).min(1),
  additional_evidence: z
    .array(EvidenceSchema)
    .default([])
    .meta({ description: "New dated sources you found and fetched yourself (optional)." }),
  competition: z.array(
    z.object({ name: z.string(), url: z.string().optional(), pricing: z.string().optional(), gap: z.string(), found_via: z.string() }),
  ),
  competition_verdict: z.string().meta({ description: "Is the claimed gap real? Be specific." }),
  wedge_check: z
    .object({
      holds: z.boolean().meta({ description: "False when an established product you found (real traction: many reviews or ratings, a known brand, a built-in platform feature) already does that one thing well for these people, or the wedge is only a combination of features other products each offer. Small, new or clumsy attempts at it do not break the wedge." }),
      note: z.string().min(10).meta({ description: "Why, naming the product that already does it when it doesn't hold, or the small attempts and why you would beat them when it does." }),
    })
    .meta({ description: "Does the researcher's `wedge` survive your competition search?" }),
  duplicate: z
    .object({ id: z.number().int(), why: z.string().min(10) })
    .nullable()
    .default(null)
    .meta({ description: "When this is the same product for the same people as one of the earlier opportunities you were shown: its id and why. Otherwise null." }),
  constraint_check: ConstraintCheckSchema,
  corrected_scores: ScoresSchema,
  score_changes: z
    .array(z.object({ score: z.enum(SCORE_KEYS), why: z.string().min(10) }))
    .default([])
    .meta({ description: "One entry per score you changed from the researcher's, with the evidence. A change without an entry is ignored." }),
  verdict: z.enum(["pass", "kill"]).meta({ description: '"kill" only for a hard failure proven in kill_reasons; otherwise "pass". Weakness goes in the scores.' }),
  kill_reasons: z.array(KillReasonSchema).default([]),
  concerns: z.array(z.string()).default([]).meta({ description: "Real but soft worries (risks, doubts). They never kill on their own." }),
  summary: z.string(),
});
export type VerifyOutput = z.infer<typeof VerifyOutputSchema>;

/** One researcher discovers and checks the idea. Stored legacy candidates keep their original contract. */
export const ScoutResearchSchema = VerifyOutputSchema.pick({
  case_for: true,
  competition_verdict: true,
  wedge_check: true,
  concerns: true,
}).extend({
  sources: z.array(VerifySourceSchema.extend({
    quote: z.string().min(12).nullable().meta({ description: "Exact supporting or contradicting sentence, or null when the page could not be read." }),
  })).min(1),
});
export const ResearchedScoutOutputSchema = ScoutOutputSchema.extend({
  candidates: z.array(CandidateSchema.extend({
    constraint_check: ConstraintCheckSchema.extend({ judge_it_myself: JudgeItMyselfCheck }),
    research: ScoutResearchSchema,
  })).min(1).max(5),
});
export type ResearchedScoutOutput = z.infer<typeof ResearchedScoutOutputSchema>;

export const TestConnectionOutputSchema = z.object({ ok: z.literal(true) });

/** JSON Schema used in prompt output contracts and for native structured output. */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
}

/** Human-readable zod issues for repair prompts and logs. */
export function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 30)
    .map((i) => `- ${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`)
    .join("\n");
}

/**
 * Overall 1–5 score: the mean of the six scores. Scores from before revenue_ceiling existed count their inverted
 * obviousness penalty in its place, so stored overalls don't move.
 */
export function overallScore(s: Scores | Partial<Record<string, number>>): number {
  const x = s as Partial<Record<string, number>>;
  const values = SCORE_KEYS.map((k) => (k === "revenue_ceiling" && x[k] == null && x.obviousness_penalty != null ? 6 - x.obviousness_penalty : x[k])).filter(
    (v): v is number => typeof v === "number",
  );
  if (!values.length) return 0;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}
