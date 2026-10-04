import { z } from "zod";

/**
 * The agent audit of a test page, before your approval: a second agent reads the page's files (read-only, no web)
 * and reports what the code checks can't judge. Advisory: its notes sit next to the approve button; a high-severity
 * issue asks you to confirm before you approve. Pitches are never audited (they are never published).
 */

export const AUDIT_AREAS = ["honesty", "trademark", "disclosure", "privacy", "code", "design", "other"] as const;
export const AUDIT_SEVERITIES = ["high", "medium", "low"] as const;
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

const text = (max: number, description: string) => z.string().trim().min(1).max(max).meta({ description });

export const AuditIssueSchema = z.object({
  severity: z.enum(AUDIT_SEVERITIES).meta({
    description:
      "high: must not be published as is (a dishonest or misleading claim, a disclosure that doesn't do its job, code that does something it shouldn't). medium: should be fixed first. low: worth knowing.",
  }),
  area: z.enum(AUDIT_AREAS),
  quote: text(400, "Exact text copied from the page or from one of its files (the words a visitor sees, or the line of code). Never paraphrased."),
  file: z.string().max(80).nullish().meta({ description: "The file the quote is from, e.g. index.html or app.js." }),
  problem: text(500, "What is wrong, in one or two plain sentences."),
  notes: text(600, "For the developer: why it matters and what to change."),
});
export type AuditIssue = z.infer<typeof AuditIssueSchema>;

export const AuditOutputSchema = z.object({
  summary: text(600, "Two or three sentences: is this page honest and clear enough to publish, and what stands out."),
  design_fit: z.object({
    verdict: z.enum(["made_for_it", "adequate", "generic"]).meta({
      description: "made_for_it: the page looks designed for this product and these people. adequate: fine but could be anyone's. generic: a stock SaaS layout.",
    }),
    notes: text(500, "Why, concretely: what in the page fits or doesn't fit the audience and the product."),
  }),
  issues: z.array(AuditIssueSchema).max(30).meta({ description: "One entry per issue, most severe first. Empty if you found none." }),
});
export type AuditOutput = z.infer<typeof AuditOutputSchema>;

/** A stored audit: the output, plus whether each issue's quote was found in the page. */
export type StoredAudit = Omit<AuditOutput, "issues"> & { issues: Array<AuditIssue & { quoteFound: boolean }> };
