/**
 * Honesty and trademark checks for generated assets (guardrails 4 and 5). Findings with severity "error" make the
 * output invalid (the engine runs one repair, then fails over); "warning"s are shown next to the approval button.
 */
import type { AssetsOutput, ConceptOutput } from "./schemas/concept-assets";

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

export function lintAssets(out: AssetsOutput, trademarks: readonly string[]): LintResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { landing, distribution } = out;

  const nameHits = trademarkHits(landing.product_name, trademarks);
  if (nameHits.length) errors.push(`landing.product_name: contains third-party name(s) ${nameHits.join(", ")}`);
  for (const key of ["headline", "headline_b"] as const) {
    const v = landing[key];
    if (v && trademarkHits(v, trademarks).length && !/\b(for|with|from|to|import|imports|works)\b/i.test(v)) {
      warnings.push(`landing.${key}: mentions ${trademarkHits(v, trademarks).join(", ")} — make sure it reads as compatibility, not affiliation`);
    }
  }

  const landingText = textOf(landing).join("\n");
  for (const [re, what] of DISHONEST) {
    const m = re.exec(landingText);
    if (m) errors.push(`landing: dishonest claim (${what}): "${m[0]}"`);
  }
  if (landing.fake_door.enabled && FAKE_DOOR_FORBIDDEN.test(landing.fake_door.button_label)) {
    errors.push(`landing.fake_door.button_label: "${landing.fake_door.button_label}" looks like a purchase; use wording like "Reserve launch pricing"`);
  }
  if (/<[a-z!/][^>]*>/i.test(landingText)) errors.push("landing: contains HTML; copy must be plain text");

  for (const [i, t] of distribution.threads.entries()) {
    if (!DISCLOSURE.test(t.reply_draft)) errors.push(`distribution.threads.${i}.reply_draft: must disclose that you are building a tool (e.g. "Disclosure: I'm building …")`);
    if (/^\s*(\{link\}|https?:\/\/)/i.test(t.reply_draft)) errors.push(`distribution.threads.${i}.reply_draft: must answer the question first, not open with a link`);
    if ((t.reply_draft.match(/\{link\}/g) ?? []).length > 1) errors.push(`distribution.threads.${i}.reply_draft: use {link} at most once`);
    if (/\b(dm me|message me|upvote)\b/i.test(t.reply_draft)) errors.push(`distribution.threads.${i}.reply_draft: no DMs or vote requests`);
    for (const [re, what] of DISHONEST) {
      const m = re.exec(t.reply_draft);
      if (m) errors.push(`distribution.threads.${i}.reply_draft: dishonest claim (${what}): "${m[0]}"`);
    }
  }
  const article = distribution.seo_article.markdown;
  if (/<[a-z!/][^>]*>/i.test(article)) errors.push("distribution.seo_article.markdown: contains HTML; use plain Markdown");
  for (const [re, what] of DISHONEST) {
    const m = re.exec(article);
    if (m) warnings.push(`seo_article: possibly dishonest claim (${what}): "${m[0]}"`);
  }
  if (!landing.headline_b) warnings.push("No second headline: the page runs without an A/B headline test.");
  return { errors, warnings };
}
