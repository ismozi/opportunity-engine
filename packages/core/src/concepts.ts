import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { approvals, assetBundles, concepts, opportunities, type Approval, type AssetBundle, type Concept, type Opportunity } from "./db/schema";
import type { AssetsOutput, ConceptData, DistributionKit, TestPlan } from "./schemas/concept-assets";
import type { PageFiles, PageLanding } from "./schemas/page";
import type { Settings } from "./settings";
import { slugify } from "./opportunities";

/** Third-party names that must not appear in product names / subdomains: settings + this opportunity's competitors. */
export function trademarkTermsFor(s: Settings, opp: Opportunity | undefined, opts: { leadingWords?: boolean } = {}): string[] {
  const competitors = Array.isArray(opp?.candidate?.competition)
    ? (opp!.candidate!.competition as Array<{ name?: unknown }>).map((c) => (typeof c.name === "string" ? c.name : "")).filter(Boolean)
    : [];
  // "Garmin Explore" also blocks its leading brand word "Garmin" — but not "Explore", a generic word that would
  // reject innocent names like "TrailExplorer". `leadingWords: false` skips that (generation prompts: "Board Bots"
  // must not block "a wooden board").
  const parts = competitors.flatMap((n) => {
    const first = n.trim().split(/\s+/)[0] ?? "";
    return opts.leadingWords !== false && n.includes(" ") && first.length >= 5 ? [n, first] : [n];
  });
  return [...new Set([...s.trademarks, ...parts].map((t) => t.trim()).filter((t) => t.length >= 3))];
}

/**
 * Pre-registered thresholds: SPEC defaults unless the concept proposes something stricter
 * (more visitors, higher success bar, earlier/higher kill bar).
 */
export function mergeTestPlan(plan: TestPlan, d: Settings["testThresholds"]): TestPlan {
  return {
    channels: plan.channels,
    min_visitors: Math.max(plan.min_visitors, d.minVisitors),
    duration_days: plan.duration_days,
    success: {
      signup_rate: Math.max(plan.success.signup_rate, d.promisingSignupRate),
      preorders: Math.max(plan.success.preorders, d.promisingPreorders),
    },
    kill: {
      signup_rate_below: Math.max(plan.kill.signup_rate_below, d.killSignupRate),
      after_visitors: Math.min(plan.kill.after_visitors, d.killAfterVisitors),
    },
  };
}

export function uniqueConceptSlug(db: Tx, name: string): string {
  const base = slugify(name).slice(0, 40) || "concept";
  let slug = base;
  for (let i = 2; db.select({ id: concepts.id }).from(concepts).where(eq(concepts.slug, slug)).get(); i++) slug = `${base}-${i}`;
  return slug;
}

export function insertConcepts(
  tx: Tx,
  opp: Opportunity,
  list: ConceptData[],
  s: Settings,
  source: { jobId?: number | null; runId?: number | null },
): Concept[] {
  const at = nowIso();
  return list.map((c, i) =>
    tx
      .insert(concepts)
      .values({
        opportunityId: opp.id,
        jobId: source.jobId ?? null,
        runId: source.runId ?? null,
        idx: i + 1,
        name: c.name,
        slug: uniqueConceptSlug(tx, c.name),
        promise: c.promise,
        targetCustomer: c.target_customer,
        data: c as unknown as Record<string, unknown>,
        testPlan: mergeTestPlan(c.test_plan, s.testThresholds) as unknown as Record<string, unknown>,
        planAmendments: [],
        status: "active",
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get(),
  );
}

export const getConcept = (db: Tx, id: number) => db.select().from(concepts).where(eq(concepts.id, id)).get();
export const conceptsFor = (db: Tx, opportunityId: number) =>
  db.select().from(concepts).where(eq(concepts.opportunityId, opportunityId)).orderBy(asc(concepts.id)).all();

/** Locks the test plan when the test starts (SPEC stage 3). */
export function lockPlan(tx: Tx, conceptId: number): void {
  tx.update(concepts).set({ planLockedAt: nowIso(), updatedAt: nowIso() }).where(and(eq(concepts.id, conceptId))).run();
}

/** Changes a plan. Before the lock it is a plain edit; after, it needs a reason and is recorded as an amendment. */
export function updatePlan(tx: Tx, conceptId: number, plan: TestPlan, reason: string): Concept {
  const c = getConcept(tx, conceptId);
  if (!c) throw new Error(`concept ${conceptId} not found`);
  const at = nowIso();
  if (c.planLockedAt) {
    if (!reason.trim()) throw new Error("the test plan is locked; a change needs a reason (it will show as amended)");
    const amendments = [...(c.planAmendments ?? []), { at, reason, before: c.testPlan, after: plan }];
    tx.update(concepts).set({ testPlan: plan as unknown as Record<string, unknown>, planAmendments: amendments, updatedAt: at }).where(eq(concepts.id, conceptId)).run();
  } else {
    tx.update(concepts).set({ testPlan: plan as unknown as Record<string, unknown>, updatedAt: at }).where(eq(concepts.id, conceptId)).run();
  }
  return getConcept(tx, conceptId)!;
}

// ─────────────────────────── asset bundles ───────────────────────────

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** What a bundle holds: template copy (before agent-written pages) or a page's metadata plus its files. */
export type BundleOutput = AssetsOutput | { landing: PageLanding; distribution: DistributionKit };

/**
 * The approval is bound to this hash: publishing refuses a bundle whose content changed after approval. An
 * agent-written page's files are part of it; bundles without files hash exactly as they always did.
 */
export function bundleHash(conceptId: number, out: BundleOutput, site?: PageFiles | null): string {
  return createHash("sha256")
    .update(canonical({ conceptId, landing: out.landing, distribution: out.distribution, ...(site ? { site } : {}) }))
    .digest("hex");
}

export function suggestProjectName(productName: string): string {
  return slugify(productName).replace(/^-+|-+$/g, "").slice(0, 40) || "landing";
}

/**
 * Stores a new bundle for a concept: older bundles are superseded, their pending approvals withdrawn, and a new
 * pending "publish" approval is created (guardrail 1a).
 */
export function createBundle(
  tx: Tx,
  input: { concept: Concept; output: BundleOutput; site?: PageFiles | null; checks?: Record<string, unknown> | null; lint: { errors: string[]; warnings: string[] }; jobId?: number | null; runId?: number | null },
): { bundle: AssetBundle; approval: Approval } {
  const at = nowIso();
  const { concept, output } = input;
  const hash = bundleHash(concept.id, output, input.site);
  const version = (tx.select({ v: max(assetBundles.version) }).from(assetBundles).where(eq(assetBundles.conceptId, concept.id)).get()?.v ?? 0) + 1;
  const older = tx.select({ id: assetBundles.id }).from(assetBundles).where(and(eq(assetBundles.conceptId, concept.id), eq(assetBundles.status, "ready"))).all();
  if (older.length) {
    const ids = older.map((b) => b.id);
    tx.update(assetBundles).set({ status: "superseded" }).where(inArray(assetBundles.id, ids)).run();
    tx.update(approvals).set({ status: "withdrawn", decidedAt: at, note: "superseded by a newer bundle" }).where(and(inArray(approvals.bundleId, ids), eq(approvals.status, "pending"))).run();
  }
  const bundle = tx
    .insert(assetBundles)
    .values({
      conceptId: concept.id,
      opportunityId: concept.opportunityId,
      jobId: input.jobId ?? null,
      runId: input.runId ?? null,
      version,
      hash,
      landing: output.landing as unknown as Record<string, unknown>,
      kit: output.distribution as unknown as Record<string, unknown>,
      site: input.site ?? null,
      checks: input.checks ?? null,
      lint: input.lint,
      status: "ready",
      createdAt: at,
    })
    .returning()
    .get();
  const approval = tx
    .insert(approvals)
    .values({
      gate: "publish",
      status: "pending",
      opportunityId: concept.opportunityId,
      conceptId: concept.id,
      bundleId: bundle.id,
      bundleHash: hash,
      summary: `Publish the landing page for "${output.landing.product_name}" (bundle v${version})`,
      details: { projectName: suggestProjectName(output.landing.product_name) },
      requestedAt: at,
    })
    .returning()
    .get();
  return { bundle, approval };
}

export const getBundle = (db: Tx, id: number) => db.select().from(assetBundles).where(eq(assetBundles.id, id)).get();
export const bundlesForConcept = (db: Tx, conceptId: number) =>
  db.select().from(assetBundles).where(eq(assetBundles.conceptId, conceptId)).orderBy(desc(assetBundles.version)).all();
export const latestBundle = (db: Tx, conceptId: number) => bundlesForConcept(db, conceptId)[0];

// ─────────────────────────── approvals (human gates) ───────────────────────────

export const getApproval = (db: Tx, id: number) => db.select().from(approvals).where(eq(approvals.id, id)).get();
export const pendingApprovals = (db: Tx) => db.select().from(approvals).where(eq(approvals.status, "pending")).orderBy(asc(approvals.id)).all();
export const approvalsFor = (db: Tx, opportunityId: number) =>
  db.select().from(approvals).where(eq(approvals.opportunityId, opportunityId)).orderBy(desc(approvals.id)).all();

export function decideApproval(
  tx: Tx,
  id: number,
  decision: "approved" | "rejected",
  by: string,
  extra: { note?: string; details?: Record<string, unknown> } = {},
): Approval {
  const a = getApproval(tx, id);
  if (!a) throw new Error(`approval ${id} not found`);
  if (a.status !== "pending") throw new Error(`approval ${id} is ${a.status}, not pending`);
  tx.update(approvals)
    .set({ status: decision, decidedAt: nowIso(), decidedBy: by, note: extra.note ?? null, details: { ...(a.details ?? {}), ...(extra.details ?? {}) } })
    .where(eq(approvals.id, id))
    .run();
  if (a.bundleId) tx.update(assetBundles).set({ status: decision === "approved" ? "approved" : "rejected" }).where(eq(assetBundles.id, a.bundleId)).run();
  return getApproval(tx, id)!;
}

export function finishApproval(tx: Tx, id: number, status: "executed" | "failed", result: Record<string, unknown>, jobId?: number): void {
  tx.update(approvals).set({ status, result, jobId: jobId ?? null }).where(eq(approvals.id, id)).run();
}

export function opportunityOf(db: Tx, conceptId: number): Opportunity | undefined {
  const c = getConcept(db, conceptId);
  return c ? db.select().from(opportunities).where(eq(opportunities.id, c.opportunityId)).get() : undefined;
}
