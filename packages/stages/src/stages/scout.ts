import {
  FAMILY_KEYS,
  REVENUE_CEILING_SCALE,
  SHAPE_KEYS,
  ScoutOutputSchema,
  addSources,
  createOpportunity,
  enqueueJob,
  familyCoverage,
  findDuplicate,
  matchKillList,
  overallScore,
  priorOpportunities,
  sameCommunity,
  schema,
  shapeCoverage,
  tasteProfile,
  tasteSection,
  type Actor,
  type ScoutOutput,
  type State,
  eq,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageModule } from "../types";

export const CONSTRAINT_LABELS: Record<string, string> = {
  capital_under_100: "under $100 capital",
  first_revenue: "first revenue within 90 days (dropped 2026-10-05)",
  revenue_30d: "revenue within 30 days (the rule until 2026-10-04)",
  testable_market: "a market I can test",
  global: "global market (replaced 2026-10-07)",
  no_sales: "no sales",
  mostly_automated: "mostly automated",
  no_b2b_calls_licenses_inventory: "no B2B calls, licenses, or inventory",
  not_dependent_on_bad_ai: "not dependent on bad AI",
};

/** At most this many candidates of one product shape per run, full consumer products aside. */
export const MAX_PER_SHAPE = 2;
/** The shape Scout is asked to favor: full consumer products, not small tools for a niche. */
export const CONSUMER_SHAPE = "consumer_app";
/** At least this share of a run's candidates must be full consumer products (rounded up). */
export const MIN_CONSUMER_SHARE = 0.5;
/**
 * At least this share of a run's candidates (rounded up) must start from a capability (`lens`), not from a gap. Every
 * real run before 2026-10-07 started from gaps (a shutdown, a rule, a letter to answer) and none of it excited.
 */
export const MIN_CAPABILITY_SHARE = 1 / 3;
const isGeneralSearch = (community: string) => /^\s*general\s+search\s*$/i.test(community);

/**
 * A run's candidates must be spread out: one per community (a run once returned three Affinity scripts) and at most
 * MAX_PER_SHAPE of one product shape. Full consumer products are exempt from the shape cap and must be at least half
 * the run: left alone, runs returned small converters and add-ons for one hobby group. A third must start from a
 * capability (MIN_CAPABILITY_SHARE). Errors trigger the repair run.
 */
export function scoutBreadthErrors(output: ScoutOutput): string[] {
  const errors: string[] = [];
  const cs = output.candidates;
  for (let i = 0; i < cs.length; i++) {
    for (let j = i + 1; j < cs.length; j++) {
      const [a, b] = [cs[i]!, cs[j]!];
      if (isGeneralSearch(a.community) || isGeneralSearch(b.community)) continue;
      if (sameCommunity(a.community, b.community)) {
        errors.push(`candidates "${a.title}" and "${b.title}" serve the same community ("${a.community}" / "${b.community}"): keep the stronger one and replace the other with your best candidate from a different community`);
      }
    }
  }
  const byShape = new Map<string, string[]>();
  for (const c of cs) byShape.set(c.product_shape, [...(byShape.get(c.product_shape) ?? []), c.title]);
  for (const [shape, titles] of byShape) {
    if (shape !== CONSUMER_SHAPE && titles.length > MAX_PER_SHAPE) errors.push(`${titles.length} candidates have product_shape "${shape}" (at most ${MAX_PER_SHAPE}): replace one with your best candidate of a different shape`);
  }
  const consumer = byShape.get(CONSUMER_SHAPE)?.length ?? 0;
  const minConsumer = Math.ceil(cs.length * MIN_CONSUMER_SHARE);
  const capability = cs.filter((c) => c.lens === "capability").length;
  const minCapability = Math.ceil(cs.length * MIN_CAPABILITY_SHARE);
  if (capability < minCapability) {
    errors.push(`only ${capability} of ${cs.length} candidates start from a capability (lens "capability"), at least ${minCapability} must: replace your weakest gap-driven candidates with products built on something AI can newly do that people will want`);
  }
  if (consumer < minConsumer) {
    errors.push(`only ${consumer} of ${cs.length} candidates are full consumer products (product_shape "${CONSUMER_SHAPE}"), at least ${minConsumer} must be: replace your weakest small tools with your best consumer products for different communities`);
  }
  return errors;
}

/**
 * Scout runs started together (`requestScouts`) see the same context and can't see each other's candidates. Each
 * gets its own share of the mechanism families to start from, so they spread out instead of finding the same ideas.
 */
export function parallelRunNote(payload: Record<string, unknown> | null | undefined): string {
  const batch = payload?.batch as { index?: unknown; of?: unknown } | undefined;
  const index = Number(batch?.index);
  const of = Number(batch?.of);
  if (!Number.isInteger(index) || !Number.isInteger(of) || of < 2 || index < 1 || index > of) return "";
  const share = FAMILY_KEYS.filter((_, i) => i % of === (index - 1) % FAMILY_KEYS.length);
  const start = share.length ? share : [FAMILY_KEYS[(index - 1) % FAMILY_KEYS.length]!];
  return `- This is one of ${of} research runs started together with the same context; the others can't see your candidates. Start your search with these mechanism families: ${start.join(", ")}. Leave the others to the other runs unless your best find is there.`;
}

export const scoutStage: StageModule<ScoutOutput> = {
  stage: "scout",
  promptName: "scout",
  schema: ScoutOutputSchema,
  policy: (outputFile) => defaultPolicy("scout", outputFile),

  promptVars(ctx) {
    const s = ctx.settings;
    const prior = priorOpportunities(ctx.db);
    const coverage = familyCoverage(ctx.db);
    const shapes = shapeCoverage(ctx.db);
    const line = (p: (typeof prior)[number]) => {
      const shape = p.shape ? `${p.shape}${p.shapeGuessed ? " (guessed)" : ""}` : "shape unknown";
      return `  - ${p.title} — ${p.oneLiner} [${p.family}; ${shape}${p.community ? `; community: ${p.community}` : ""}; ${p.state}]`;
    };
    return {
      today: ctx.today,
      kill_list: s.killList.length ? s.killList.map((k) => `"${k}"`).join(", ") : "(empty)",
      prior_opportunities: prior.length ? prior.map(line).join("\n") : "  (none yet)",
      families_tested: coverage.length ? coverage.map((c) => `${c.family}: ${c.scouted}`).join(", ") : "(none yet)",
      family_keys: FAMILY_KEYS.join(", "),
      shapes_tested: shapes.length ? shapes.map((c) => `${c.family}: ${c.scouted}`).join(", ") : "(none yet)",
      shape_keys: SHAPE_KEYS.join(", "),
      consumer_shape: CONSUMER_SHAPE,
      revenue_scale: REVENUE_CEILING_SCALE,
      parallel_runs: parallelRunNote(ctx.job.payload),
      taste: tasteSection(tasteProfile(ctx.db)),
    };
  },

  validate(_ctx, output) {
    return { errors: scoutBreadthErrors(output), warnings: [] };
  },

  apply(tx, ctx, output, run) {
    const jobId = ctx.job.id;
    // Idempotent: a job's candidates are only ever inserted once.
    const already = tx.select({ id: schema.opportunities.id }).from(schema.opportunities).where(eq(schema.opportunities.scoutJobId, jobId)).all();
    if (already.length) return { skipped: "already applied", opportunityIds: already.map((o) => o.id) };

    const actor: Actor = { type: "agent", name: `${run.harnessId}/${run.model ?? "default model"}` };
    const known = tx
      .select({ id: schema.opportunities.id, title: schema.opportunities.title, oneLiner: schema.opportunities.oneLiner, mechanismFamily: schema.opportunities.mechanismFamily })
      .from(schema.opportunities)
      .all();
    const created: Array<{ id: number; title: string; state: State; reason: string }> = [];
    const verifyJobs: number[] = [];

    for (const c of output.candidates) {
      const comparable = { title: c.title, oneLiner: c.one_liner, mechanismFamily: c.mechanism_family, mechanism: c.mechanism };
      let state: State = "DISCOVERED";
      let reason = `Scouted by ${actor.name} (job #${jobId})`;
      let duplicateOf: number | null = null;
      const kill = matchKillList(comparable, ctx.settings.killList);
      const dup = kill ? undefined : findDuplicate(comparable, known, ctx.settings.dedupeThreshold);
      const failed = Object.entries(c.constraint_check).filter(([, v]) => !v.pass).map(([k]) => CONSTRAINT_LABELS[k] ?? k);
      if (kill) {
        state = "KILLED";
        reason = `On the kill list ("${kill}")`;
      } else if (dup) {
        state = "KILLED";
        duplicateOf = dup.match.id;
        reason = `Duplicate of #${dup.match.id} "${dup.match.title}" (similarity ${dup.score.toFixed(2)})`;
      } else if (failed.length) {
        state = "KILLED";
        reason = `Fails constraint by the scout's own check: ${failed.join(", ")}`;
      }
      const opp = createOpportunity(
        tx,
        {
          title: c.title,
          oneLiner: c.one_liner,
          mechanismFamily: c.mechanism_family,
          state,
          candidate: c as unknown as Record<string, unknown>,
          scoutScores: c.scores,
          overallScore: overallScore(c.scores),
          honestVerdict: c.honest_verdict,
          scoutJobId: jobId,
          scoutHarness: run.harnessId,
          scoutModel: run.model,
          duplicateOf,
          killReason: state === "KILLED" ? reason : null,
        },
        { actor: state === "KILLED" ? { type: "system", name: "system:scout-filter" } : actor, reason, jobId, runId: run.runId },
      );
      addSources(
        tx,
        opp.id,
        c.evidence.map((e) => ({ origin: "scout" as const, url: e.url, title: e.title, kind: e.kind, claim: e.claim, quote: e.quote ?? null, claimedPublishedAt: e.published_at })),
      );
      known.push({ id: opp.id, title: opp.title, oneLiner: opp.oneLiner, mechanismFamily: opp.mechanismFamily });
      created.push({ id: opp.id, title: opp.title, state, reason });
      if (state === "DISCOVERED") {
        const { job } = enqueueJob(tx, { stage: "verify", idempotencyKey: `verify:opp:${opp.id}`, opportunityId: opp.id, priority: 1, maxFailures: ctx.settings.worker.maxFailures });
        verifyJobs.push(job.id);
      }
    }
    return { shortlist: output.shortlist, created, verifyJobs };
  },
};
