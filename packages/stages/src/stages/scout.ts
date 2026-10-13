import {
  FAMILY_KEYS,
  REVENUE_CEILING_SCALE,
  SHAPE_KEYS,
  ResearchedScoutOutputSchema,
  applyEvidenceRule,
  assessScoreBar,
  belowBarReason,
  normalizeUrl,
  nowIso,
  sourcesFor,
  transition,
  addSources,
  createOpportunity,
  familyCoverage,
  findDuplicate,
  matchKillList,
  overallScore,
  priorOpportunities,
  rejectedFrom,
  rejectedIdeasSection,
  rememberRejections,
  scoutRejections,
  sameCommunity,
  schema,
  shapeCoverage,
  tasteProfile,
  tasteSection,
  type Actor,
  type ScoutOutput,
  type ResearchedScoutOutput,
  type State,
  eq,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageModule } from "../types";
import { checkUrl, type HttpCheck } from "../source-check";
import { requestFilm } from "../videos";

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
  judge_it_myself: "I can use or judge it myself",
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
  // Small batches keep honest survivors rather than padding them to meet a mix intended for 3–5 ideas.
  if (cs.length >= 3 && capability < minCapability) {
    errors.push(`only ${capability} of ${cs.length} candidates start from a capability (lens "capability"), at least ${minCapability} must: replace your weakest gap-driven candidates with products built on something AI can newly do that people will want`);
  }
  if (cs.length >= 3 && consumer < minConsumer) {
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

export const scoutStage: StageModule<ResearchedScoutOutput> = {
  stage: "scout",
  promptName: "scout",
  schema: ResearchedScoutOutputSchema,
  policy: (outputFile) => defaultPolicy("scout", outputFile),
  repair: { promptName: "scout-repair", policy: (outputFile) => defaultPolicy("scout", outputFile) },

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
      score_bar: s.verifyBar.toFixed(1),
      min_sources: String(s.evidence.minSources),
      max_age_days: String(s.evidence.maxAgeDays),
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
      rejected_ideas: rejectedIdeasSection(scoutRejections(ctx.db, { jobId: ctx.job.id })),
    };
  },

  /**
   * An invalid output's rejected shortlist is kept on the job for its next attempt. An empty batch with rejections is
   * an honest "nothing survived", not a mistake to repair: the attempt counts as a failure and the next one (the job
   * retries up to its failure limit) starts fresh, with every idea rejected so far in its prompt.
   */
  onInvalidOutput(ctx, raw) {
    let output: { shortlist?: unknown; candidates?: unknown } | undefined;
    try {
      output = raw ? (JSON.parse(raw) as typeof output) : undefined;
    } catch {
      return;
    }
    const rejected = rejectedFrom(output?.shortlist);
    rememberRejections(ctx.db, ctx.job.id, rejected);
    if (Array.isArray(output?.candidates) && output.candidates.length === 0 && rejected.length) {
      return { skipRepair: `No survivors: Scout researched and rejected ${rejected.length} idea${rejected.length === 1 ? "" : "s"}; they are kept so the next attempt researches new ground` };
    }
  },

  async validate(ctx, output) {
    const errors = scoutBreadthErrors(output);
    for (const c of output.candidates) {
      const evidence = new Set(c.evidence.map((e) => normalizeUrl(e.url)));
      const seen = new Set<string>();
      for (const src of c.research.sources) {
        const key = normalizeUrl(src.url);
        if (!evidence.has(key)) errors.push(`${c.title}: checked source ${src.url} is not in evidence`);
        if (seen.has(key)) errors.push(`${c.title}: checked source ${src.url} is repeated`);
        seen.add(key);
        if (src.exists && src.supports_claim && !src.quote) errors.push(`${c.title}: ${src.url} needs the exact sentence supporting its claim`);
      }
      for (const e of evidence) if (!seen.has(e)) errors.push(`${c.title}: no source check for ${e}`);
    }
    if (errors.length) return { errors, warnings: [] };
    // Re-fetch every distinct citation in the worker, without another agent or writes outside the apply transaction.
    const queue = [...new Set(output.candidates.flatMap((c) => c.evidence.map((e) => e.url)))];
    const sourceChecks: Record<string, HttpCheck> = {};
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) sourceChecks[url] = await checkUrl(url, { fetch: ctx.fetch });
    }));
    return { errors: [], warnings: [], extra: { sourceChecks } };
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
    const filmJobs: number[] = [];
    const sourceChecks = (run.extra?.sourceChecks ?? {}) as Record<string, HttpCheck>;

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
      const added = addSources(
        tx,
        opp.id,
        c.evidence.map((e) => ({ origin: "scout" as const, url: e.url, title: e.title, kind: e.kind, claim: e.claim, quote: e.quote ?? null, claimedPublishedAt: e.published_at })),
      );
      known.push({ id: opp.id, title: opp.title, oneLiner: opp.oneLiner, mechanismFamily: opp.mechanismFamily });
      created.push({ id: opp.id, title: opp.title, state, reason });
      const at = nowIso();
      const byUrl = new Map(c.research.sources.map((s) => [normalizeUrl(s.url), s]));
      for (const src of added) {
        const checked = byUrl.get(normalizeUrl(src.url))!;
        const http = sourceChecks[src.url];
        tx.update(schema.sources).set({
          agentExists: checked.exists && !!http, agentSupportsClaim: checked.supports_claim,
          agentPublishedAt: checked.actual_published_at, agentNote: checked.note, agentQuote: checked.quote,
          verifiedAt: at, httpStatus: http?.status ?? null, httpError: http?.error ?? null,
          httpFinalUrl: http?.finalUrl ?? null, pagePublishedAt: http?.pagePublishedAt ?? null,
          httpCheckedAt: http ? at : null,
        }).where(eq(schema.sources.id, src.id)).run();
      }
      const sources = sourcesFor(tx, opp.id);
      const rule = applyEvidenceRule(sources, ctx.today, ctx.settings.evidence);
      sources.forEach((src, i) => {
        const verdict = rule.verdicts[i]!;
        tx.update(schema.sources).set({ verified: verdict.counted, verifiedReason: verdict.reason }).where(eq(schema.sources.id, src.id)).run();
      });
      const bar = assessScoreBar(c.scores, null, [], ctx.settings.verifyBar, c.research.wedge_check);
      // Keep the stored research shape readable by existing detail views, films and legacy human decisions.
      tx.update(schema.opportunities).set({
        verification: { ...c.research, researcher: "scout", constraint_check: c.constraint_check,
          corrected_scores: bar.counted, score_changes: [], competition: c.competition,
          additional_evidence: [], duplicate: null, verdict: "pass", kill_reasons: [],
          summary: c.first_principle, scoreBar: bar, review: [] },
        verifiedScores: bar.counted, overallScore: bar.score, crossCheck: null, updatedAt: at,
      }).where(eq(schema.opportunities.id, opp.id)).run();
      if (state === "DISCOVERED") {
        const to = rule.pass && bar.pass ? "VERIFIED" : "KILLED";
        reason = !rule.pass ? rule.killReason! : !bar.pass ? belowBarReason(bar).replace("after Verify", "after Scout")
          : `Research checked: ${bar.score.toFixed(1)} after Scout (bar ${bar.bar.toFixed(1)}), ${rule.count} verified sources; waiting for your review`;
        transition(tx, { opportunityId: opp.id, to,
          actor: !rule.pass ? { type: "system", name: "system:evidence-rule" } : actor,
          reason, jobId, runId: run.runId });
        created[created.length - 1] = { id: opp.id, title: c.title, state: to, reason };
        if (to === "VERIFIED" && ctx.settings.autoChain.video) filmJobs.push(requestFilm(tx, opp.id, `scout:${jobId}:${opp.id}`).job.id);
      }
    }
    return { shortlist: output.shortlist, created, filmJobs };
  },
};
