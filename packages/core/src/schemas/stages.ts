import { z } from "zod";
import { FAMILY_KEYS, normalizeFamily } from "./families";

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

export const EvidenceSchema = z.object({
  url: HttpUrl,
  title: z.string(),
  published_at: IsoDate.meta({ description: "Publication date of the source (ISO YYYY-MM-DD). Required." }),
  kind: z.enum(["trigger", "demand"]),
  claim: z.string().meta({ description: "What this source is cited for." }),
  quote: z.string().optional(),
});

const Check = z.object({ pass: z.boolean(), note: z.string() });
export const CONSTRAINT_KEYS = [
  "capital_under_100",
  "revenue_30d",
  "global",
  "no_sales",
  "mostly_automated",
  "no_b2b_calls_licenses_inventory",
  "not_dependent_on_bad_ai",
] as const;
export const ConstraintCheckSchema = z.object({
  capital_under_100: Check,
  revenue_30d: Check,
  global: Check,
  no_sales: Check,
  mostly_automated: Check,
  no_b2b_calls_licenses_inventory: Check,
  not_dependent_on_bad_ai: Check,
});

export const ScoresSchema = z.object({
  demand_visibility: Score,
  structural_reason: Score,
  why_now_strength: Score,
  competition_gap: Score,
  solo_feasibility: Score,
  obviousness_penalty: Score.meta({ description: "1 = non-obvious, 5 = the first thing anyone would think of (bad)." }),
});
export type Scores = z.infer<typeof ScoresSchema>;

/** Appendix B: Candidate. */
export const CandidateSchema = z.object({
  title: z.string().min(3),
  one_liner: z.string().min(3),
  mechanism_family: MechanismFamilyField,
  mechanism: z.string().meta({ description: "The structural reason it exists." }),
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
  scores: ScoresSchema,
  honest_verdict: z.enum(["strong", "good", "mediocre"]),
});
export type Candidate = z.infer<typeof CandidateSchema>;

/** Appendix B: ScoutOutput. */
export const ScoutOutputSchema = z.object({
  shortlist: z.array(
    z.object({ title: z.string(), mechanism_family: z.string(), status: z.enum(["chosen", "killed"]), reason: z.string() }),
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

export const VerifyOutputSchema = z.object({
  sources: z.array(VerifySourceSchema).min(1),
  additional_evidence: z
    .array(EvidenceSchema)
    .default([])
    .meta({ description: "New dated sources you found and fetched yourself (optional)." }),
  competition: z.array(
    z.object({ name: z.string(), url: z.string().optional(), pricing: z.string().optional(), gap: z.string(), found_via: z.string() }),
  ),
  competition_verdict: z.string().meta({ description: "Is the claimed gap real? Be specific." }),
  constraint_check: ConstraintCheckSchema,
  corrected_scores: ScoresSchema,
  verdict: z.enum(["pass", "kill"]),
  kill_reasons: z.array(z.string()).default([]),
  summary: z.string(),
});
export type VerifyOutput = z.infer<typeof VerifyOutputSchema>;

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

/** Overall 1–5 score: mean of the five positive scores and the inverted obviousness penalty. */
export function overallScore(s: Scores): number {
  const v = (s.demand_visibility + s.structural_reason + s.why_now_strength + s.competition_gap + s.solo_feasibility + (6 - s.obviousness_penalty)) / 6;
  return Math.round(v * 10) / 10;
}
