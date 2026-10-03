import { z } from "zod";
import { LandingDesignSchema, type LandingDesign } from "./design";
import { IsoDate } from "./stages";

const HttpUrl = z.url({ protocol: /^https?$/ });
const Rate = z.number().min(0).max(1);

export const ThreadRefSchema = z.object({
  url: HttpUrl,
  title: z.string(),
  platform: z.string().meta({ description: 'Where it is, e.g. "Garmin Forums", "r/Garmin", "UKGSER forum".' }),
  published_at: IsoDate.meta({ description: "Date of the thread or of its latest relevant post (YYYY-MM-DD)." }),
  why: z.string().meta({ description: "Why people in this thread are the target customer." }),
});

export const TestPlanSchema = z.object({
  channels: z.array(z.string()).min(1),
  min_visitors: z.number().int().min(1),
  duration_days: z.number().int().min(1).max(60),
  success: z.object({ signup_rate: Rate, preorders: z.number().int().min(0) }),
  kill: z.object({ signup_rate_below: Rate, after_visitors: z.number().int().min(1) }),
});
export type TestPlan = z.infer<typeof TestPlanSchema>;

/** SPEC stage 3: one product concept. */
export const ConceptSchema = z.object({
  name: z.string().min(2).max(40).meta({ description: "Product name. Never contains a third-party brand or product name." }),
  promise: z.string().min(5).meta({ description: "One-line promise." }),
  target_customer: z.string(),
  where_customers_are: z.object({
    threads: z.array(ThreadRefSchema).min(1).meta({ description: "Exact thread URLs with dates, only ones you have seen." }),
    search_queries: z.array(z.string()).min(1).meta({ description: "What customers type into a search engine." }),
    marketplaces: z.array(z.object({ name: z.string(), url: z.string().optional(), note: z.string() })),
  }),
  pricing: z.object({
    model: z.enum(["one_time", "subscription", "usage", "free_plus_paid"]),
    price_usd: z.number().positive(),
    rationale: z.string(),
  }),
  mvp: z.object({
    features: z.array(z.string()).min(1),
    out_of_scope: z.array(z.string()),
    dev_days: z.number().positive().max(10).meta({ description: "Buildable in 10 dev-days or less." }),
  }),
  riskiest_assumption: z.object({ assumption: z.string(), derisk_in_one_day: z.string() }),
  test_plan: TestPlanSchema,
  differentiation: z.string(),
});
export type ConceptData = z.infer<typeof ConceptSchema>;

export const ConceptOutputSchema = z.object({ concepts: z.array(ConceptSchema).min(1).max(3) });
export type ConceptOutput = z.infer<typeof ConceptOutputSchema>;

/** SPEC stage 4: landing page copy (rendered by our honest template, never raw HTML). */
export const LandingCopySchema = z.object({
  product_name: z.string().min(2).max(40),
  headline: z.string().min(5).max(110),
  headline_b: z.string().min(5).max(110).optional().meta({ description: "Optional second headline for an A/B test." }),
  subheadline: z.string().min(5).max(260),
  problem: z.string().min(10).max(700),
  benefits: z.array(z.object({ title: z.string().max(80), body: z.string().max(400) })).min(3).max(5),
  how_it_works: z.array(z.string().max(240)).min(3).max(5),
  faq: z.array(z.object({ q: z.string().max(160), a: z.string().max(700) })).min(3).max(6),
  works_with: z.array(z.string().max(120)).max(6).meta({ description: 'Factual compatibility notes, e.g. "Imports files exported from X". Nominative use only.' }),
  price: z.object({ amount_usd: z.number().positive(), label: z.string().max(60).meta({ description: 'e.g. "$39 one-time". Planned launch price.' }) }),
  fake_door: z.object({
    enabled: z.boolean(),
    button_label: z.string().max(40).meta({ description: 'e.g. "Reserve launch pricing". Never "Buy now" or "Download".' }),
  }),
  waitlist_cta: z.string().max(40),
  survey: z.tuple([z.string().max(200), z.string().max(200), z.string().max(200)]).meta({ description: "Exactly 3 questions shown after signup." }),
  meta_description: z.string().max(170),
  design: LandingDesignSchema.meta({ description: "Art direction: how the template should look for this audience and product." }),
});
export type LandingCopy = z.infer<typeof LandingCopySchema>;
/** A stored bundle's landing copy: bundles written before art direction existed have no `design`. */
export type LandingInput = Omit<LandingCopy, "design"> & { design?: LandingDesign | null };

export const KitThreadSchema = z.object({
  url: HttpUrl,
  title: z.string(),
  platform: z.string(),
  published_at: IsoDate,
  why_relevant: z.string(),
  reply_draft: z
    .string()
    .min(40)
    .max(2500)
    .meta({ description: "Answers the question first, then discloses that you are building a tool. Use {link} where the page link goes (at most once)." }),
});

export const DistributionKitSchema = z.object({
  threads: z.array(KitThreadSchema).min(1).max(10),
  seo_article: z.object({
    title: z.string().max(110),
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    target_queries: z.array(z.string()).min(1).max(10),
    meta_description: z.string().max(170),
    markdown: z.string().min(200).max(20_000).meta({ description: "Plain Markdown: headings, paragraphs, lists, links. No HTML." }),
  }),
});
export type DistributionKit = z.infer<typeof DistributionKitSchema>;

export const AssetsOutputSchema = z.object({ landing: LandingCopySchema, distribution: DistributionKitSchema });
export type AssetsOutput = z.infer<typeof AssetsOutputSchema>;

/** A design-only run on an existing landing page: new art direction, and optionally tighter headlines. */
export const DesignOutputSchema = z.object({
  headline: z.string().min(5).max(110).optional().meta({ description: "Only if the current headline is longer than about 10 words: a tighter one in the same voice. Omit to keep it." }),
  headline_b: z.string().min(5).max(110).optional().meta({ description: "The same for the second headline. Omit to keep it." }),
  design: LandingDesignSchema,
});
export type DesignOutput = z.infer<typeof DesignOutputSchema>;
