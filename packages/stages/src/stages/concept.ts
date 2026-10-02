import {
  ConceptOutputSchema,
  enqueueJob,
  eq,
  getOpportunity,
  insertConcepts,
  lintConcepts,
  schema,
  sourcesFor,
  trademarkTermsFor,
  transition,
  type Actor,
  type ConceptOutput,
  type Opportunity,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule } from "../types";

/** The opportunity as the Concept and Assets prompts see it (no internal ids, no personal data). */
export function opportunityBrief(opp: Opportunity): Record<string, unknown> {
  const c = (opp.candidate ?? {}) as Record<string, unknown>;
  const v = (opp.verification ?? {}) as Record<string, unknown>;
  const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  return {
    title: opp.title,
    one_liner: opp.oneLiner,
    mechanism_family: opp.mechanismFamily,
    ...pick(c, ["mechanism", "why_now", "first_principle", "machine", "competition", "customers_self_identify", "live_targets", "risks", "guardrails", "failure_modes", "competition_note"]),
    review: pick(v, ["verdict", "summary", "competition", "competition_verdict", "corrected_scores"]),
  };
}

function oppFor(ctx: StageContext): Opportunity {
  const opp = ctx.job.opportunityId ? getOpportunity(ctx.db, ctx.job.opportunityId) : undefined;
  if (!opp) throw new Error(`job #${ctx.job.id} has no opportunity`);
  return opp;
}

export const conceptStage: StageModule<ConceptOutput> = {
  stage: "concept",
  promptName: "concept",
  schema: ConceptOutputSchema,
  policy: (outputFile) => defaultPolicy("concept", outputFile),

  promptVars(ctx) {
    const opp = oppFor(ctx);
    const t = ctx.settings.testThresholds;
    const sources = sourcesFor(ctx.db, opp.id).filter((s) => s.verified || s.origin === "seed");
    return {
      today: ctx.today,
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
      verified_sources: sources.length
        ? sources
            .map((s) => `- ${s.url} — ${s.title || "untitled"} (${s.kind}, published ${s.agentPublishedAt ?? s.claimedPublishedAt ?? "unknown"}${s.datePrecision !== "day" ? `, ${s.datePrecision} precision` : ""}): ${s.claim}`)
            .join("\n")
        : "(none recorded)",
      trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
      min_visitors: String(t.minVisitors),
      success_rate_pct: String(Math.round(t.promisingSignupRate * 100)),
      preorders: String(t.promisingPreorders),
      kill_rate_pct: String(Math.round(t.killSignupRate * 100)),
      kill_after: String(t.killAfterVisitors),
      ad_budget_usd: String(ctx.settings.adBudgetMonthlyUsd),
    };
  },

  validate(ctx, output) {
    return lintConcepts(output, trademarkTermsFor(ctx.settings, oppFor(ctx)));
  },

  apply(tx, ctx, output, run) {
    const opp = getOpportunity(tx, ctx.job.opportunityId!);
    if (!opp) throw new Error("opportunity disappeared");
    const already = tx.select({ id: schema.concepts.id }).from(schema.concepts).where(eq(schema.concepts.jobId, ctx.job.id)).all();
    if (already.length) return { skipped: "already applied", conceptIds: already.map((c) => c.id) };
    if (!["VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"].includes(opp.state)) return { skipped: `opportunity is ${opp.state}` };

    // A re-run replaces earlier concepts that never reached a published test.
    const published = new Set(tx.select({ c: schema.tests.conceptId }).from(schema.tests).all().map((r) => r.c));
    for (const old of tx.select().from(schema.concepts).where(eq(schema.concepts.opportunityId, opp.id)).all()) {
      if (old.status === "active" && !published.has(old.id)) tx.update(schema.concepts).set({ status: "dropped" }).where(eq(schema.concepts.id, old.id)).run();
    }
    const created = insertConcepts(tx, opp, output.concepts, ctx.settings, { jobId: ctx.job.id, runId: run.runId });
    const actor: Actor = { type: "agent", name: `${run.harnessId}/${run.model ?? "default model"}` };
    if (opp.state === "VERIFIED") {
      transition(tx, { opportunityId: opp.id, to: "CONCEPTED", actor, reason: `${created.length} concept(s): ${created.map((c) => c.name).join(", ")}`, jobId: ctx.job.id, runId: run.runId });
    }
    const assetsJobs: number[] = [];
    if (ctx.settings.autoChain.conceptToAssets) {
      for (const c of created) {
        const { job } = enqueueJob(tx, {
          stage: "assets",
          idempotencyKey: `assets:concept:${c.id}`,
          opportunityId: opp.id,
          payload: { conceptId: c.id },
          priority: 1,
          maxFailures: ctx.settings.worker.maxFailures,
        });
        assetsJobs.push(job.id);
      }
    }
    return { concepts: created.map((c) => ({ id: c.id, name: c.name })), assetsJobs };
  },
};
