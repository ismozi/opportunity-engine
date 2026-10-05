/**
 * Product shapes: what the customer actually gets, independent of the mechanism that makes the opportunity exist.
 * Scout's first real runs varied the mechanism label but returned the same shape almost every time (a one-off
 * converter or an app script for a small hobby group), so shapes are counted and spread like mechanism families.
 * `consumer_app` (added 2026-10-05) is the shape Scout is asked to favor: a full product people sign up for and use.
 */
export const PRODUCT_SHAPES = {
  consumer_app: "Full consumer product: a web or mobile app people sign up for and keep using",
  file_conversion: "One-off conversion or repair of a file, document or photo",
  generated_document: "Generated document or kit (letters, disputes, reports, plans)",
  app_addon: "Plugin, script or extension for an existing app",
  digital_goods: "Templates, assets or packs sold on a marketplace",
  web_tool: "Web or desktop tool people come back to",
  recurring_service: "Recurring service: monitoring, alerts or scheduled work",
  data_product: "Data, lookups or a feed people pay to access",
  content_site: "Content site, directory or guide (search, affiliate or ads)",
  developer_tool: "API, library or developer tool",
} as const;

export type ProductShapeKey = keyof typeof PRODUCT_SHAPES;
/** One or two words, for tiles and chips. */
export const SHAPE_SHORT: Record<ProductShapeKey, string> = {
  consumer_app: "Consumer app",
  file_conversion: "Converter",
  generated_document: "Document kit",
  app_addon: "Add-on",
  digital_goods: "Digital goods",
  web_tool: "Tool",
  recurring_service: "Service",
  data_product: "Data",
  content_site: "Content site",
  developer_tool: "Dev tool",
};
export const SHAPE_KEYS = Object.keys(PRODUCT_SHAPES) as ProductShapeKey[];

/** Keyword rules, most specific first: a dispute kit is a generated document even though you upload a bill. */
const KEYWORDS: Array<[ProductShapeKey, RegExp]> = [
  ["generated_document", /\b(rebuttal|dispute|appeal|letters?|claim packet|kit|filing helper|report for)\b/],
  ["app_addon", /\b(plug-?ins?|scripts?|extensions?|add-?ons?|add-?ins?|macros?|mods?)\b/],
  ["consumer_app", /\b(mobile app|ios app|android app|iphone app|consumer app|companion app)\b/],
  ["developer_tool", /\b(api|sdk|cli|developer tool)\b/],
  ["recurring_service", /\b(alerts?|monitor(ing)?|subscription|notif(y|ications?)|watch(es|er)? for)\b/],
  ["data_product", /\b(dataset|database|data feed|lookup|price data)\b/],
  ["content_site", /\b(directory|guides?|blog|seo site|content site)\b/],
  ["file_conversion", /\b(convert(er|s|ing)?|conversion|import(er|s)?|exports?|upload|rescue|migrat\w*|transcri\w*|scans?|ocr)\b|→|\binto (an? )?(editable|proofed|checked)\b/],
  // After conversions: "turn their templates into editable PPTX" is a conversion.
  ["digital_goods", /\b(templates?|watch ?faces?|presets?|asset packs?|packs?|fonts?)\b/],
];

function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

/** Best guess from free text, or null. Used for agent near-misses and for opportunities scouted before shapes existed. */
export function inferShape(text: string): ProductShapeKey | null {
  const lower = text.toLowerCase();
  for (const [key, re] of KEYWORDS) if (re.test(lower)) return key;
  return null;
}

/** A key from SHAPE_KEYS, or "other:<name>". */
export function normalizeShape(input: string): string {
  const raw = input.trim();
  const bySlug = slug(raw);
  if ((SHAPE_KEYS as string[]).includes(bySlug)) return bySlug;
  const other = /^other\s*[:/-]\s*(.+)$/i.exec(raw);
  if (other) return `other:${slug(other[1]!)}`;
  for (const key of SHAPE_KEYS) if (PRODUCT_SHAPES[key].toLowerCase() === raw.toLowerCase()) return key;
  return inferShape(raw) ?? `other:${bySlug || "unspecified"}`;
}

export function shapeLabel(shape: string): string {
  if (shape in PRODUCT_SHAPES) return PRODUCT_SHAPES[shape as ProductShapeKey];
  if (shape.startsWith("other:")) return `Other: ${shape.slice(6).replace(/_/g, " ")}`;
  return shape;
}

/** The shape recorded on a candidate, else a guess from its title and one-liner (older opportunities). */
export function shapeOf(o: { title: string; oneLiner: string; candidate?: Record<string, unknown> | null }): { shape: string | null; guessed: boolean } {
  const recorded = o.candidate?.product_shape;
  if (typeof recorded === "string" && recorded) return { shape: recorded, guessed: false };
  const guess = inferShape(`${o.title} ${o.oneLiner}`);
  return { shape: guess, guessed: guess !== null };
}

const GENERIC = new Set(
  "a an and the of on in for at to with who r forum forums community communities subreddit group groups users user owners owner buyers sellers players people customers members fans hobbyists makers creators small independent indie new old app apps official".split(" "),
);

/** The names in a community label: "r/Sewing pattern makers" → {sewing, pattern}. */
export function communityTokens(s: string): Set<string> {
  const words = s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\br\//g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !GENERIC.has(w));
  return new Set(words);
}

/** Same community when one label's names are all in the other's ("Affinity" and "Affinity 3 users"). */
export function sameCommunity(a: string, b: string): boolean {
  const x = communityTokens(a);
  const y = communityTokens(b);
  if (!x.size || !y.size) return false;
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return [...small].every((w) => big.has(w));
}
