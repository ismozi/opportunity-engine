/**
 * Mechanism families (Appendix A examples) as a fixed enum. Agents may also return "other:<name>".
 * Free-text families are normalized by keyword so near-misses don't need a repair run.
 */
export const MECHANISM_FAMILIES = {
  cost_collapse: "Cost of a capability collapsed (speech, vision, translation, code)",
  labor_anchored_pricing: "Prices anchored to old labor costs",
  language_format_barrier: "Language or format barriers",
  trapped_data: "Data trapped in legacy or proprietary formats",
  small_segment: "Segments too small for incumbents to bother with",
  platform_change: "Platform policy or ranking changes",
  new_regulation: "New regulation creating a need",
  abandoned_tool: "Abandoned or unmaintained tools with active users",
  new_data_or_api: "Newly public data or APIs",
  marketplace_arbitrage: "Marketplace or pricing arbitrage",
  unanswered_demand: "Persistent unanswered complaints and feature requests",
  end_of_life: "End-of-life events",
} as const;

export type MechanismFamilyKey = keyof typeof MECHANISM_FAMILIES;
export const FAMILY_KEYS = Object.keys(MECHANISM_FAMILIES) as MechanismFamilyKey[];

const KEYWORDS: Record<MechanismFamilyKey, string[]> = {
  cost_collapse: ["cost collapse", "cost of a capability", "cheaper", "price collapse", "costs collapsed", "commoditiz"],
  labor_anchored_pricing: ["labor cost", "labour cost", "anchored", "priced for humans", "manual labor"],
  language_format_barrier: ["language", "translation", "format barrier", "localiz", "multilingual"],
  trapped_data: ["trapped", "legacy format", "proprietary format", "export", "lock-in", "locked in"],
  small_segment: ["too small", "niche", "small segment", "underserved segment", "long tail"],
  platform_change: ["platform", "ranking", "algorithm change", "api change", "policy change"],
  new_regulation: ["regulation", "regulatory", "law", "compliance", "mandate", "directive"],
  abandoned_tool: ["abandon", "unmaintained", "no longer maintained", "neglected", "orphaned", "let them die"],
  new_data_or_api: ["new data", "public data", "newly public", "open data", "new api", "dataset"],
  marketplace_arbitrage: ["arbitrage", "marketplace", "pricing gap"],
  unanswered_demand: ["complaint", "feature request", "unanswered", "requested feature", "wishlist"],
  end_of_life: ["end-of-life", "end of life", "eol", "shutdown", "shut down", "sunset", "deprecat", "discontinu"],
};

function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

export function normalizeFamily(input: string): string {
  const raw = input.trim();
  const lower = raw.toLowerCase();
  if ((FAMILY_KEYS as string[]).includes(lower)) return lower;
  const bySlug = slug(raw);
  if ((FAMILY_KEYS as string[]).includes(bySlug)) return bySlug;
  const other = /^other\s*[:/-]\s*(.+)$/i.exec(raw);
  if (other) return `other:${slug(other[1]!)}`;
  // Exact description match
  for (const key of FAMILY_KEYS) {
    if (MECHANISM_FAMILIES[key].toLowerCase() === lower) return key;
  }
  let best: { key: MechanismFamilyKey; hits: number } | undefined;
  for (const key of FAMILY_KEYS) {
    const hits = KEYWORDS[key].filter((k) => lower.includes(k)).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { key, hits };
  }
  return best ? best.key : `other:${bySlug || "unspecified"}`;
}

export function familyLabel(family: string): string {
  if (family in MECHANISM_FAMILIES) return MECHANISM_FAMILIES[family as MechanismFamilyKey];
  if (family.startsWith("other:")) return `Other: ${family.slice(6).replace(/_/g, " ")}`;
  return family;
}
