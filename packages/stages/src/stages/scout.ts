import {
  FAMILY_KEYS,
  ScoutOutputSchema,
  addSources,
  createOpportunity,
  enqueueJob,
  familyCoverage,
  findDuplicate,
  matchKillList,
  overallScore,
  priorOpportunities,
  schema,
  type Actor,
  type ScoutOutput,
  type State,
  eq,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageModule } from "../types";

export const CONSTRAINT_LABELS: Record<string, string> = {
  capital_under_100: "under $100 capital",
  revenue_30d: "revenue within 30 days",
  global: "global market",
  no_sales: "no sales",
  mostly_automated: "mostly automated",
  no_b2b_calls_licenses_inventory: "no B2B calls, licenses, or inventory",
  not_dependent_on_bad_ai: "not dependent on bad AI",
};

export const scoutStage: StageModule<ScoutOutput> = {
  stage: "scout",
  promptName: "scout",
  schema: ScoutOutputSchema,
  policy: (outputFile) => defaultPolicy("scout", outputFile),

  promptVars(ctx) {
    const s = ctx.settings;
    const prior = priorOpportunities(ctx.db);
    const coverage = familyCoverage(ctx.db);
    return {
      today: ctx.today,
      kill_list: s.killList.length ? s.killList.map((k) => `"${k}"`).join(", ") : "(empty)",
      prior_opportunities: prior.length ? prior.map((p) => `  - ${p.title} — ${p.oneLiner} [${p.family}; ${p.state}]`).join("\n") : "  (none yet)",
      families_tested: coverage.length ? coverage.map((c) => `${c.family}: ${c.scouted}`).join(", ") : "(none yet)",
      family_keys: FAMILY_KEYS.join(", "),
    };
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
