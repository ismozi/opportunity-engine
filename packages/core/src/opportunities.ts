import { asc, desc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { nearest } from "./dedupe";
import { jobs, opportunities, runs, sources, transitions, type Opportunity, type Run, type Source, type Transition } from "./db/schema";
import { shapeOf } from "./schemas/shapes";
import { logCreation, type Actor, type State } from "./state-machine";

export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "opportunity"
  );
}

export function uniqueSlug(db: Tx, title: string): string {
  const base = slugify(title);
  let slug = base;
  for (let i = 2; db.select({ id: opportunities.id }).from(opportunities).where(eq(opportunities.slug, slug)).get(); i++) slug = `${base}-${i}`;
  return slug;
}

export interface NewOpportunity {
  title: string;
  oneLiner: string;
  mechanismFamily: string;
  state: State;
  candidate?: Record<string, unknown>;
  scoutScores?: Record<string, number>;
  overallScore?: number | null;
  honestVerdict?: string | null;
  scoutJobId?: number | null;
  scoutHarness?: string | null;
  scoutModel?: string | null;
  killReason?: string | null;
  duplicateOf?: number | null;
  seeded?: boolean;
}

export interface NewSource {
  origin: "scout" | "verify" | "seed";
  url: string;
  title?: string;
  kind: string;
  claim?: string;
  quote?: string | null;
  claimedPublishedAt?: string | null;
  datePrecision?: "day" | "month" | "year";
}

/** Inserts an opportunity and logs its creation as a transition (actor + reason). */
export function createOpportunity(
  db: Tx,
  input: NewOpportunity,
  log: { actor: Actor; reason: string; jobId?: number | null; runId?: number | null },
): Opportunity {
  const at = nowIso();
  const opp = db
    .insert(opportunities)
    .values({
      slug: uniqueSlug(db, input.title),
      title: input.title,
      oneLiner: input.oneLiner,
      mechanismFamily: input.mechanismFamily,
      state: input.state,
      stateChangedAt: at,
      candidate: input.candidate ?? null,
      scoutScores: input.scoutScores ?? null,
      overallScore: input.overallScore ?? null,
      honestVerdict: input.honestVerdict ?? null,
      scoutJobId: input.scoutJobId ?? null,
      scoutHarness: input.scoutHarness ?? null,
      scoutModel: input.scoutModel ?? null,
      killReason: input.state === "KILLED" ? (input.killReason ?? log.reason) : null,
      duplicateOf: input.duplicateOf ?? null,
      seeded: input.seeded ?? false,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  logCreation(db, opp, log.actor, log.reason, log.jobId, log.runId);
  return opp;
}

export function addSources(db: Tx, opportunityId: number, list: NewSource[]): Source[] {
  if (list.length === 0) return [];
  const at = nowIso();
  return db
    .insert(sources)
    .values(
      list.map((s) => ({
        opportunityId,
        origin: s.origin,
        url: s.url,
        title: s.title ?? "",
        kind: s.kind,
        claim: s.claim ?? "",
        quote: s.quote ?? null,
        claimedPublishedAt: s.claimedPublishedAt ?? null,
        datePrecision: s.datePrecision ?? "day",
        createdAt: at,
      })),
    )
    .returning()
    .all();
}

export const getOpportunity = (db: Tx, id: number) => db.select().from(opportunities).where(eq(opportunities.id, id)).get();
export const listOpportunities = (db: Tx) => db.select().from(opportunities).orderBy(desc(opportunities.id)).all();
export const sourcesFor = (db: Tx, id: number): Source[] =>
  db.select().from(sources).where(eq(sources.opportunityId, id)).orderBy(asc(sources.id)).all();
export const transitionsFor = (db: Tx, id: number): Transition[] =>
  db.select().from(transitions).where(eq(transitions.opportunityId, id)).orderBy(asc(transitions.id)).all();
/** Opportunities that reached VERIFIED at some point (Scout's research passed, or you verified it), whatever their state now. */
export const everVerified = (db: Tx): Set<number> =>
  new Set(db.selectDistinct({ id: transitions.opportunityId }).from(transitions).where(eq(transitions.toState, "VERIFIED")).all().map((r) => r.id));

export interface CostSummary {
  usdReal: number;
  usdNotional: number;
  unknownRuns: number;
  minutes: number;
  tokens: number;
  runs: number;
}

const emptyCost = (): CostSummary => ({ usdReal: 0, usdNotional: 0, unknownRuns: 0, minutes: 0, tokens: 0, runs: 0 });

function addRun(c: CostSummary, r: Run, share = 1): void {
  c.runs += share;
  c.minutes += ((r.durationMs ?? 0) / 60_000) * share;
  c.tokens += ((r.inputTokens ?? 0) + (r.outputTokens ?? 0)) * share;
  if (r.usd == null) c.unknownRuns += share;
  else if (r.billing === "subscription") c.usdNotional += r.usd * share;
  else c.usdReal += r.usd * share;
}

/**
 * Cost to date per opportunity: its own jobs (verify, …) plus an equal share of the Scout job that found it.
 */
export function costsByOpportunity(db: Tx): Map<number, CostSummary> {
  const opps = db.select({ id: opportunities.id, scoutJobId: opportunities.scoutJobId }).from(opportunities).all();
  const perScoutJob = new Map<number, number>();
  for (const o of opps) if (o.scoutJobId) perScoutJob.set(o.scoutJobId, (perScoutJob.get(o.scoutJobId) ?? 0) + 1);
  const jobRows = db.select({ id: jobs.id, opportunityId: jobs.opportunityId }).from(jobs).where(isNotNull(jobs.opportunityId)).all();
  const jobToOpp = new Map(jobRows.map((j) => [j.id, j.opportunityId!]));
  const allRuns = db.select().from(runs).all();
  const out = new Map<number, CostSummary>();
  const get = (id: number) => out.get(id) ?? out.set(id, emptyCost()).get(id)!;
  for (const r of allRuns) {
    const opp = jobToOpp.get(r.jobId);
    if (opp !== undefined) addRun(get(opp), r);
  }
  const scoutRuns = new Map<number, Run[]>();
  for (const r of allRuns) if (perScoutJob.has(r.jobId)) scoutRuns.set(r.jobId, [...(scoutRuns.get(r.jobId) ?? []), r]);
  for (const o of opps) {
    if (!o.scoutJobId) continue;
    const n = perScoutJob.get(o.scoutJobId) ?? 1;
    for (const r of scoutRuns.get(o.scoutJobId) ?? []) addRun(get(o.id), r, 1 / n);
  }
  return out;
}

export interface BoardCard {
  opp: Opportunity;
  daysInStage: number;
  cost: CostSummary;
}

export function boardCards(db: Tx, now: Date = new Date()): BoardCard[] {
  const costs = costsByOpportunity(db);
  return listOpportunities(db).map((opp) => ({
    opp,
    daysInStage: Math.floor((now.getTime() - Date.parse(opp.stateChangedAt)) / 86_400_000),
    cost: costs.get(opp.id) ?? emptyCost(),
  }));
}

/** Context passed to Scout: every prior opportunity (title + one-liner + family + state). */
export interface PriorOpportunity {
  title: string;
  oneLiner: string;
  family: string;
  state: string;
  /** Recorded by Scout, or guessed from the title for opportunities scouted before shapes existed. */
  shape: string | null;
  shapeGuessed: boolean;
  community: string | null;
}

export function priorOpportunities(db: Tx): PriorOpportunity[] {
  return db
    .select({ title: opportunities.title, oneLiner: opportunities.oneLiner, family: opportunities.mechanismFamily, state: opportunities.state, candidate: opportunities.candidate })
    .from(opportunities)
    .orderBy(asc(opportunities.id))
    .all()
    .map(({ candidate, ...o }) => {
      const { shape, guessed } = shapeOf({ ...o, candidate });
      const community = typeof candidate?.community === "string" ? candidate.community : null;
      return { ...o, shape, shapeGuessed: guessed, community };
    });
}

export interface SimilarOpportunity {
  id: number;
  title: string;
  oneLiner: string;
  community: string | null;
  state: string;
  score: number;
}

/**
 * The earlier opportunities (lower ids) most like this one, for Verify to judge whether it repeats one. Only earlier
 * ones: parallel Scout runs can't see each other, and two siblings must not each call the other the duplicate.
 */
export function similarEarlierOpportunities(db: Tx, opportunityId: number, n = 5): SimilarOpportunity[] {
  const me = db.select().from(opportunities).where(eq(opportunities.id, opportunityId)).get();
  if (!me) return [];
  const pool = db
    .select({ id: opportunities.id, title: opportunities.title, oneLiner: opportunities.oneLiner, state: opportunities.state, candidate: opportunities.candidate })
    .from(opportunities)
    .where(lt(opportunities.id, opportunityId))
    .all();
  return nearest({ title: me.title, oneLiner: me.oneLiner }, pool, n).map(({ item, score }) => ({
    id: item.id,
    title: item.title,
    oneLiner: item.oneLiner,
    community: typeof item.candidate?.community === "string" ? item.candidate.community : null,
    state: item.state,
    score: Math.round(score * 100) / 100,
  }));
}

export interface FamilyCoverage {
  family: string;
  scouted: number;
  verified: number;
  tested: number;
  killed: number;
  parked: number;
}

const TESTED_OR_LATER = new Set(["TESTING", "EVALUATED", "AWAITING_APPROVAL", "BUILDING", "STAGED", "LIVE", "MONITORING"]);

function coverageBy(rows: Array<{ key: string; state: string }>): FamilyCoverage[] {
  const map = new Map<string, FamilyCoverage>();
  for (const r of rows) {
    const c = map.get(r.key) ?? { family: r.key, scouted: 0, verified: 0, tested: 0, killed: 0, parked: 0 };
    c.scouted++;
    if (r.state === "KILLED") c.killed++;
    else if (r.state === "PARKED") c.parked++;
    else if (r.state !== "DISCOVERED") c.verified++;
    if (TESTED_OR_LATER.has(r.state)) c.tested++;
    map.set(r.key, c);
  }
  return [...map.values()].sort((a, b) => b.scouted - a.scouted || a.family.localeCompare(b.family));
}

/** Mechanism-family coverage: which families have been scouted, verified, tested, or killed. */
export function familyCoverage(db: Tx): FamilyCoverage[] {
  return coverageBy(db.select({ key: opportunities.mechanismFamily, state: opportunities.state }).from(opportunities).all());
}

/**
 * Product-shape coverage, same counts as families (`family` holds the shape). Opportunities from before shapes were
 * recorded count under a guess from their title, or under "unknown"; `guessed` says how many are guesses.
 */
export function shapeCoverage(db: Tx): Array<FamilyCoverage & { guessed: number }> {
  const rows = priorOpportunities(db);
  return coverageBy(rows.map((r) => ({ key: r.shape ?? "unknown", state: r.state }))).map((c) => ({
    ...c,
    guessed: rows.filter((r) => (r.shape ?? "unknown") === c.family && (r.shapeGuessed || !r.shape)).length,
  }));
}

export function opportunitiesByIds(db: Tx, ids: number[]): Opportunity[] {
  return ids.length ? db.select().from(opportunities).where(inArray(opportunities.id, ids)).all() : [];
}
