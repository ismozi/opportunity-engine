import { desc, eq } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { ideaFeedback, opportunities, type IdeaFeedback } from "./db/schema";
import { shapeOf } from "./schemas/shapes";

/**
 * Your taste: a like or dislike per idea, given on its pitch, its video or in Reels. Scout gets the liked and disliked
 * ideas in its prompt (`tasteSection()`), and the more feedback there is, the harder it is asked to aim at what you
 * liked. It's about the kind of opportunity, not the page or the film.
 */
export const TASTE_VERDICTS = ["like", "dislike"] as const;
export type TasteVerdict = (typeof TASTE_VERDICTS)[number];
export const TASTE_SOURCES = ["pitch", "video", "reel"] as const;
export type TasteSource = (typeof TASTE_SOURCES)[number];

/** How hard Scout is steered: from this many likes + dislikes, the signal is "clear", then "strong". */
export const TASTE_THRESHOLDS = { clear: 5, strong: 15 } as const;
export type TasteStrength = "none" | "early" | "clear" | "strong";
/** At most this many of each (the most recent) go into the prompt. */
export const TASTE_PROMPT_LIMIT = 20;

export function tasteStrength(total: number): TasteStrength {
  if (total <= 0) return "none";
  if (total < TASTE_THRESHOLDS.clear) return "early";
  if (total < TASTE_THRESHOLDS.strong) return "clear";
  return "strong";
}

/** Sets (or, with null, clears) your verdict on an idea. Returns the stored row, or null when cleared. */
export function setTaste(db: Tx, opportunityId: number, verdict: TasteVerdict | null, source: TasteSource): IdeaFeedback | null {
  if (verdict !== null && !TASTE_VERDICTS.includes(verdict)) throw new Error(`Unknown verdict "${String(verdict)}"`);
  if (!TASTE_SOURCES.includes(source)) throw new Error(`Unknown source "${String(source)}"`);
  const opp = db.select({ id: opportunities.id }).from(opportunities).where(eq(opportunities.id, opportunityId)).get();
  if (!opp) throw new Error(`Opportunity #${opportunityId} not found`);
  if (verdict === null) {
    db.delete(ideaFeedback).where(eq(ideaFeedback.opportunityId, opportunityId)).run();
    return null;
  }
  const now = nowIso();
  return db
    .insert(ideaFeedback)
    .values({ opportunityId, verdict, source, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: ideaFeedback.opportunityId, set: { verdict, source, updatedAt: now } })
    .returning()
    .get();
}

export function tasteFor(db: Tx, opportunityId: number): TasteVerdict | null {
  const row = db.select({ verdict: ideaFeedback.verdict }).from(ideaFeedback).where(eq(ideaFeedback.opportunityId, opportunityId)).get();
  return (row?.verdict as TasteVerdict | undefined) ?? null;
}

export function tasteByOpportunity(db: Tx): Map<number, TasteVerdict> {
  return new Map(db.select({ id: ideaFeedback.opportunityId, verdict: ideaFeedback.verdict }).from(ideaFeedback).all().map((r) => [r.id, r.verdict as TasteVerdict]));
}

export interface TasteIdea {
  id: number;
  title: string;
  oneLiner: string;
  family: string;
  shape: string | null;
  community: string | null;
  lens: string | null;
  wedge: string | null;
  verdict: TasteVerdict;
  at: string;
}

export interface TasteLeaning {
  dimension: "family" | "shape" | "lens";
  key: string;
  liked: number;
  disliked: number;
}

export interface TasteProfile {
  liked: TasteIdea[];
  disliked: TasteIdea[];
  total: number;
  strength: TasteStrength;
  /** Families, shapes and lenses with at least two verdicts, the most one-sided first. */
  leanings: TasteLeaning[];
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Every verdict, newest first, with what Scout needs to see the pattern. */
export function tasteProfile(db: Tx): TasteProfile {
  const rows = db
    .select({ f: ideaFeedback, o: { id: opportunities.id, title: opportunities.title, oneLiner: opportunities.oneLiner, family: opportunities.mechanismFamily, candidate: opportunities.candidate } })
    .from(ideaFeedback)
    .innerJoin(opportunities, eq(opportunities.id, ideaFeedback.opportunityId))
    .orderBy(desc(ideaFeedback.updatedAt), desc(ideaFeedback.opportunityId))
    .all();
  const ideas: TasteIdea[] = rows.map(({ f, o }) => ({
    id: o.id,
    title: o.title,
    oneLiner: o.oneLiner,
    family: o.family,
    shape: shapeOf(o).shape,
    community: str(o.candidate?.community),
    lens: str(o.candidate?.lens),
    wedge: str(o.candidate?.wedge),
    verdict: f.verdict as TasteVerdict,
    at: f.updatedAt,
  }));
  const tally = new Map<string, TasteLeaning>();
  for (const i of ideas) {
    for (const [dimension, key] of [["family", i.family], ["shape", i.shape], ["lens", i.lens]] as const) {
      if (!key) continue;
      const id = `${dimension}:${key}`;
      const t = tally.get(id) ?? { dimension, key, liked: 0, disliked: 0 };
      if (i.verdict === "like") t.liked++;
      else t.disliked++;
      tally.set(id, t);
    }
  }
  const leanings = [...tally.values()]
    .filter((t) => t.liked + t.disliked >= 2)
    .sort((a, b) => Math.abs(b.liked - b.disliked) - Math.abs(a.liked - a.disliked) || b.liked + b.disliked - (a.liked + a.disliked) || a.key.localeCompare(b.key));
  return {
    liked: ideas.filter((i) => i.verdict === "like"),
    disliked: ideas.filter((i) => i.verdict === "dislike"),
    total: ideas.length,
    strength: tasteStrength(ideas.length),
    leanings,
  };
}

const STEER: Record<Exclude<TasteStrength, "none">, string> = {
  early:
    "It's an early signal: let it tip close calls toward the kind of idea I liked and away from the kind I disliked, but keep exploring widely.",
  clear:
    "It's a clear signal. Work out what the liked ideas share that the disliked ones don't (the kind of customer, problem, product, mechanism and ambition) and aim for it: at least half of your candidates, your pick included, should be the kind I liked, and drop candidates that resemble the disliked ones unless their evidence is exceptional.",
  strong:
    "It's a strong signal. Work out what the liked ideas share that the disliked ones don't (the kind of customer, problem, product, mechanism and ambition) and aim for it: every candidate but at most one deliberate exploration, your pick included, should be the kind I liked, and nothing should resemble the disliked ones.",
};

/** The `{taste}` section of the Scout prompt. */
export function tasteSection(profile: TasteProfile): string {
  if (profile.strength === "none") return "- My taste: no likes or dislikes yet, so explore widely.";
  const line = (i: TasteIdea) => {
    const tags = [i.family, i.shape, i.lens ? `lens: ${i.lens}` : null, i.community ? `community: ${i.community}` : null].filter(Boolean).join("; ");
    return `    - ${i.title} — ${i.oneLiner} [${tags}]${i.wedge ? ` Wedge: ${i.wedge}` : ""}`;
  };
  const list = (ideas: TasteIdea[]) => {
    const shown = ideas.slice(0, TASTE_PROMPT_LIMIT).map(line);
    if (ideas.length > TASTE_PROMPT_LIMIT) shown.push(`    - (and ${ideas.length - TASTE_PROMPT_LIMIT} older ones)`);
    return shown.join("\n");
  };
  const parts = [
    `- My taste, from my likes and dislikes on earlier ideas (${profile.total} so far: ${profile.liked.length} liked, ${profile.disliked.length} disliked). These are the kinds of opportunity I will and won't build a product for. ${STEER[profile.strength]} They are in the prior opportunities too: find new ideas of the kind I liked, never the same ideas again.`,
  ];
  if (profile.liked.length) parts.push(`  Liked (my kind of opportunity):\n${list(profile.liked)}`);
  if (profile.disliked.length) parts.push(`  Disliked (not my kind):\n${list(profile.disliked)}`);
  if (profile.leanings.length) parts.push(`  Where they lean: ${profile.leanings.map((l) => `${l.dimension} ${l.key}: ${l.liked} liked, ${l.disliked} disliked`).join("; ")}`);
  return parts.join("\n");
}
