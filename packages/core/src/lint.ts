/**
 * Honesty and trademark checks for generated assets (guardrails 4 and 5). Findings with severity "error" make the
 * output invalid (the engine runs one repair, then fails over); "warning"s are shown next to the approval button.
 */
import type { AssetsOutput, ConceptOutput, DistributionKit, LandingCopy } from "./schemas/concept-assets";
import { DIRECTIONS, designPageText, isLandingIcon, type LandingDesign } from "./schemas/design";
import type { PageLanding } from "./schemas/page";

export interface LintResult {
  errors: string[];
  warnings: string[];
}

/** Social proof, scarcity and "it already exists" claims a test page must never make. */
const DISHONEST: Array<[RegExp, string]> = [
  [/\btestimonials?\b/i, "testimonials"],
  [/\b(customers|users|people|teams|pilots|riders|members) (love|trust|rely on|swear by)\b/i, "social proof"],
  [/\b(trusted|used|loved|chosen) by\b/i, "social proof"],
  [/\bjoin(ing)? (over |more than )?[\d,.]+\s*k?\+?\s*(users|customers|people|others|members|riders|pilots)\b/i, "user counts"],
  [/\b[\d,.]+\s*k?\+\s*(users|customers|people|downloads|installs)\b/i, "user counts"],
  [/\bas (seen|featured) (on|in)\b/i, "press logos / 'as seen on'"],
  [/\baward[- ]winning\b|\b#1\b|\bnumber one\b|\bbest[- ]selling\b/i, "unverifiable superlatives"],
  [/\blimited (time|spots|seats|offer|availability)\b|\bonly \d+ (left|spots|seats|copies)\b|\bspots? (are )?(left|filling)\b|\bhurry\b|\bselling fast\b|\bwhile (supplies|spots) last\b/i, "scarcity"],
  [/\b(buy|order|download|install|get) (it )?now\b|\bavailable (now|today)\b|\bin stock\b|\bships? (today|now)\b/i, "implies the product already exists"],
  [/\bstart (your )?free trial\b|\b(log|sign) ?in\b|\bcreate (your )?account\b/i, "implies the product already exists"],
  [/\b(5|five)[- ]stars?\b|\brated \d(\.\d)?\b/i, "ratings"],
];

/**
 * A release date or timeframe next to a release word ("available within the next 1-2 months", "launching in March",
 * "In two months it will ship"). The product is not built and the test may kill it, so any timeframe is a promise
 * the page cannot keep. Past tense ("released in 2019") and timeframes far from a release word are not flagged.
 */
const RELEASE_WORD = String.raw`(?:launch(?:es|ing)?|release|releases|releasing|ships?|shipping|available|availability|ready|go(?:es)? live|coming|beta|early access)`;
const TIMEFRAME = String.raw`(?:(?:within|in|by|before|around)\s+(?:about\s+)?(?:the\s+)?(?:next\s+)?(?:a few|a couple(?: of)?|few|several|one|two|three|four|five|six|\d+(?:\s*(?:-|–|to)\s*\d+)?)\s+(?:days?|weeks?|months?|quarters?)|(?:in|by|before|around|early|late|mid)[- ](?:january|february|march|april|may|june|july|august|september|october|november|december|q[1-4]|spring|summer|fall|autumn|winter|20\d\d)|(?:next|this) (?:week|month|quarter|year|spring|summer|fall|autumn|winter)|q[1-4] 20\d\d)`;
/** Up to 4 words in between, within one sentence. */
const NEAR = String.raw`(?:[^\w.!?\n]+\w+){0,4}?[^\w.!?\n]+`;
const TIMELINE = new RegExp(String.raw`\b${RELEASE_WORD}${NEAR}${TIMEFRAME}\b|\b${TIMEFRAME}${NEAR}${RELEASE_WORD}\b`, "i");

export function timelinePromise(text: string): string | undefined {
  return TIMELINE.exec(text)?.[0];
}

/** Words that may not label the fake-door button (it must not look like a purchase). */
const FAKE_DOOR_FORBIDDEN = /\b(buy|purchase|checkout|order|download|install|subscribe|pay)\b/i;

const DISCLOSURE = /\b(i['’]?m|i am|we['’]?re|we are) (building|making|working on|developing)\b|\bdisclosure\b|\bfull disclosure\b|\bi built\b|\bi['’]?m the (developer|maker)\b/i;

function textOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textOf);
  if (value && typeof value === "object") return Object.values(value).flatMap(textOf);
  return [];
}

function words(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ");
}

/** True when `name` contains `term` as a whole word or as a glued part of a compound ("BaseCampSync"). */
export function containsTerm(name: string, term: string): boolean {
  const t = words(term).trim();
  if (!t) return false;
  const n = ` ${words(name)} `;
  if (n.includes(` ${t} `)) return true;
  const compact = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const tc = t.replace(/ /g, "");
  return tc.length >= 4 && compact.includes(tc);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Telling readers to hold off for a product that may never be built ("Wait for RouteVault"). */
function waitsFor(text: string, product: string): string | undefined {
  return product.trim() ? new RegExp(String.raw`\bwait(?:ing)?\s+(?:for|until|on)\s+${escapeRe(product.trim())}\b`, "i").exec(text)?.[0] : undefined;
}

export function trademarkHits(name: string, terms: readonly string[]): string[] {
  return [...new Set(terms.filter((t) => t.trim() && containsTerm(name, t)))];
}

export function lintConcepts(out: ConceptOutput, trademarks: readonly string[]): LintResult {
  const errors: string[] = [];
  for (const [i, c] of out.concepts.entries()) {
    const hits = trademarkHits(c.name, trademarks);
    if (hits.length) errors.push(`concepts.${i}.name: "${c.name}" contains third-party name(s) ${hits.join(", ")} (nominative use only; pick an original name)`);
  }
  const names = out.concepts.map((c) => c.name.toLowerCase());
  if (new Set(names).size !== names.length) errors.push("concepts: names must be distinct");
  return { errors, warnings: [] };
}

/**
 * Advice on a concept's test-plan channels, shown next to the plan (the plan is what you follow by hand, so these
 * are warnings, not errors): contacting people directly needs their consent, ads need a budget and your approval,
 * and the test has nothing to offer but a landing page and a waitlist.
 */
const CHANNEL_CHECKS: Array<[RegExp, string]> = [
  [/\b(cold|direct) (e-?mails?|outreach|messages?)\b|\boutreach\b|\b(dms?|direct messages?|private messages?)\b|\be-?mail (them|users|people|owners|customers|members)\b/i, "contacts people directly — commercial messages need their consent first (CASL); post publicly with a disclosure instead"],
  [/\bfree (trials?|demos?|conversions?)\b|\b(trials?|demos?)\b|\bbeta (access|testers?)\b|\bearly access\b/i, "offers something that does not exist yet — the test has only a landing page and a waitlist"],
];
const ADS = /\b(paid ads?|ads? (campaign|budget|spend)|(google|facebook|meta|reddit|instagram|tiktok|linkedin|twitter|x) ads)\b/i;

export function testPlanWarnings(channels: readonly string[], adBudgetMonthlyUsd: number): string[] {
  const out: string[] = [];
  for (const ch of channels) {
    for (const [re, why] of CHANNEL_CHECKS) if (re.test(ch)) out.push(`“${ch}” ${why}.`);
    if (adBudgetMonthlyUsd <= 0 && ADS.test(ch)) out.push(`“${ch}” uses paid ads, but the ad budget is $0 (Settings); ad spend also needs your approval.`);
  }
  return out;
}

/**
 * The landing page alone (test pages and pitches): honesty rules, trademarks in the name, the fake door, plain text,
 * and the design's warnings.
 */
export function lintLanding(landing: LandingCopy, trademarks: readonly string[]): LintResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nameHits = trademarkHits(landing.product_name, trademarks);
  if (nameHits.length) errors.push(`landing.product_name: contains third-party name(s) ${nameHits.join(", ")}`);
  for (const key of ["headline", "headline_b"] as const) {
    const v = landing[key];
    if (v && trademarkHits(v, trademarks).length && !/\b(for|with|from|to|import|imports|works)\b/i.test(v)) {
      warnings.push(`landing.${key}: mentions ${trademarkHits(v, trademarks).join(", ")} — make sure it reads as compatibility, not affiliation`);
    }
  }

  // The design's page text (kicker, headings, the hero sketch) is copy too; its brief and enum values are not.
  const { design, ...copy } = landing;
  const landingText = [...textOf(copy), ...(design ? designPageText(design) : [])].join("\n");
  for (const [re, what] of DISHONEST) {
    const m = re.exec(landingText);
    if (m) errors.push(`landing: dishonest claim (${what}): "${m[0]}"`);
  }
  const landingTimeline = timelinePromise(landingText);
  if (landingTimeline) errors.push(`landing: release timeframe "${landingTimeline}" — the product is not built and may never be; say it is not available yet and that the waitlist hears first`);
  if (landing.fake_door.enabled && FAKE_DOOR_FORBIDDEN.test(landing.fake_door.button_label)) {
    errors.push(`landing.fake_door.button_label: "${landing.fake_door.button_label}" looks like a purchase; use wording like "Reserve launch pricing"`);
  }
  if (/<[a-z!/][^>]*>/i.test(landingText)) errors.push("landing: contains HTML; copy must be plain text");
  if (!landing.headline_b) warnings.push("No second headline: the page runs without an A/B headline test.");
  if (design) warnings.push(...designWarnings(design, landing.headline, landing.headline_b, landing.benefits.length));
  return { errors, warnings };
}

/**
 * An agent-written page: the same honesty and trademark rules, run on what the page shows (its visible text, pulled
 * from the page in a real browser by the code checks, plus the texts that appear on interaction) and its metadata.
 */
export function lintPageText(text: string, landing: Pick<PageLanding, "product_name" | "headline" | "headline_b" | "meta_description" | "fake_door">, trademarks: readonly string[]): LintResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nameHits = trademarkHits(landing.product_name, trademarks);
  if (nameHits.length) errors.push(`landing.product_name: contains third-party name(s) ${nameHits.join(", ")}`);
  for (const [key, v] of [["headline", landing.headline], ["headline_b", landing.headline_b]] as const) {
    if (v && trademarkHits(v, trademarks).length && !/\b(for|with|from|to|import|imports|works)\b/i.test(v)) {
      warnings.push(`landing.${key}: mentions ${trademarkHits(v, trademarks).join(", ")} — make sure it reads as compatibility, not affiliation`);
    }
  }
  const all = [text, landing.meta_description].join("\n");
  for (const [re, what] of DISHONEST) {
    const m = re.exec(all);
    if (m) errors.push(`page: dishonest claim (${what}): "${m[0]}"`);
  }
  const timeline = timelinePromise(all);
  if (timeline) errors.push(`page: release timeframe "${timeline}" — the product is not built and may never be; say it is not available yet and that the waitlist hears first`);
  if (landing.fake_door.enabled && FAKE_DOOR_FORBIDDEN.test(landing.fake_door.button_label)) {
    errors.push(`landing.fake_door.button_label: "${landing.fake_door.button_label}" looks like a purchase; use wording like "Reserve launch pricing"`);
  }
  if (!landing.headline_b) warnings.push("No second headline: the page runs without an A/B headline test.");
  return { errors, warnings };
}

export function lintAssets(out: AssetsOutput, trademarks: readonly string[]): LintResult {
  const page = lintLanding(out.landing, trademarks);
  const kit = lintKit(out.distribution, out.landing.product_name);
  return { errors: [...page.errors, ...kit.errors], warnings: [...page.warnings, ...kit.warnings] };
}

/** The distribution kit: replies answer first and disclose, the article stands on its own (guardrails 2 and 4). */
export function lintKit(distribution: DistributionKit, productName: string): LintResult {
  const errors: string[] = [];
  const kitWarnings: string[] = [];
  for (const [i, t] of distribution.threads.entries()) {
    if (!DISCLOSURE.test(t.reply_draft)) errors.push(`distribution.threads.${i}.reply_draft: must disclose that you are building a tool (e.g. "Disclosure: I'm building …")`);
    if (/^\s*(\{link\}|https?:\/\/)/i.test(t.reply_draft)) errors.push(`distribution.threads.${i}.reply_draft: must answer the question first, not open with a link`);
    if ((t.reply_draft.match(/\{link\}/g) ?? []).length > 1) errors.push(`distribution.threads.${i}.reply_draft: use {link} at most once`);
    if (/\b(dm me|message me|upvote)\b/i.test(t.reply_draft)) errors.push(`distribution.threads.${i}.reply_draft: no DMs or vote requests`);
    for (const [re, what] of DISHONEST) {
      const m = re.exec(t.reply_draft);
      if (m) errors.push(`distribution.threads.${i}.reply_draft: dishonest claim (${what}): "${m[0]}"`);
    }
    const timeline = timelinePromise(t.reply_draft);
    if (timeline) errors.push(`distribution.threads.${i}.reply_draft: release timeframe "${timeline}" — the product may never be built; say it is in development`);
    const wait = waitsFor(t.reply_draft, productName);
    if (wait) errors.push(`distribution.threads.${i}.reply_draft: "${wait}" — never tell people to wait for a product that may never be built`);
  }
  const article = distribution.seo_article.markdown;
  if (/<[a-z!/][^>]*>/i.test(article)) errors.push("distribution.seo_article.markdown: contains HTML; use plain Markdown");
  // The article is published by you as a neutral guide: naming the product means disclosing that you make it.
  if (containsTerm(article, productName) && !DISCLOSURE.test(article)) {
    errors.push(`distribution.seo_article.markdown: names ${productName} without disclosing that you are building it (add e.g. "Disclosure: I'm building ${productName}.")`);
  }
  const articleWait = waitsFor(article, productName);
  if (articleWait) errors.push(`distribution.seo_article.markdown: "${articleWait}" — recommend what works today; never tell readers to wait for a product that may never be built`);
  const articleTimeline = timelinePromise(article);
  if (articleTimeline) kitWarnings.push(`seo_article: possible release timeframe "${articleTimeline}" — make sure it is not about your product`);
  for (const [re, what] of DISHONEST) {
    const m = re.exec(article);
    if (m) kitWarnings.push(`seo_article: possibly dishonest claim (${what}): "${m[0]}"`);
  }
  return { errors, warnings: kitWarnings };
}

/** Design choices the renderer works around (fallback icon, default scheme, no accent phrase): worth a look, never a repair run. */
export function designWarnings(d: LandingDesign, headline: string, headlineB: string | undefined, benefits: number): string[] {
  const out: string[] = [];
  const unknown = [d.logo_icon, ...d.benefit_icons, ...d.hero_visual.blocks.flatMap((b) => (b.type === "tree" ? b.items.flatMap((i) => (i.icon ? [i.icon] : [])) : []))].filter((n) => !isLandingIcon(n));
  if (unknown.length) out.push(`design: unknown icon name(s) ${[...new Set(unknown)].join(", ")} — a generic icon is drawn instead`);
  const schemes: readonly string[] = DIRECTIONS[d.direction].schemes;
  if (!schemes.includes(d.scheme)) out.push(`design: the ${DIRECTIONS[d.direction].name} direction has no ${d.scheme} scheme — the page uses ${schemes[0]}`);
  if (d.highlight && !headline.includes(d.highlight)) out.push(`design.highlight: "${d.highlight}" is not in the headline, so nothing is highlighted`);
  if (d.highlight_b && headlineB && !headlineB.includes(d.highlight_b)) out.push(`design.highlight_b: "${d.highlight_b}" is not in the second headline, so nothing is highlighted`);
  if (d.benefit_icons.length !== benefits) out.push(`design.benefit_icons: ${d.benefit_icons.length} icon(s) for ${benefits} benefits`);
  return out;
}
