import {
  MVP_MAX_DEV_DAYS,
  ConceptOutputSchema,
  enqueueJob,
  eq,
  getOpportunity,
  ideaReview,
  insertConcepts,
  latestPitch,
  lintConcepts,
  schema,
  sourcesFor,
  trademarkTermsFor,
  transition,
  type Actor,
  type ConceptOutput,
  type LandingInput,
  type PageLanding,
  type Opportunity,
  type Pitch,
  type PitchDigest,
  type Tx,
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
    ...pick(c, ["product_shape", "lens", "community", "revenue_ceiling", "wedge", "mechanism", "why_now", "first_principle", "machine", "competition", "customers_self_identify", "live_targets", "risks", "guardrails", "failure_modes", "competition_note"]),
    review: pick(v, ["verdict", "summary", "competition", "competition_verdict", "wedge_check", "corrected_scores"]),
  };
}

/** The pitch a Concept run grows from: the idea's current pitch, unless you passed on it. */
export function pitchForConcept(db: Tx, opportunityId: number): Pitch | undefined {
  const p = latestPitch(db, opportunityId);
  return p && p.status === "current" && p.decision !== "passed" ? p : undefined;
}

function pitchSection(p: Pitch | undefined): string {
  if (!p) return "";
  const d = p.digest as unknown as PitchDigest;
  let summary: Record<string, unknown>;
  if (p.site) {
    // An agent-written page: what it says about itself, and what it shows (from its code checks).
    const l = p.landing as unknown as PageLanding;
    const shown = String((p.checks as { visibleText?: string } | null)?.visibleText ?? "").slice(0, 2_500);
    summary = { product_name: l.product_name, headline: l.headline, who_it_is_for: l.brief.audience, planned_price: l.price.label, in_one_sentence: d.tldr, ...(shown ? { what_the_page_says: shown } : {}) };
  } else {
    const l = p.landing as unknown as LandingInput;
    summary = {
      product_name: l.product_name,
      headline: l.headline,
      subheadline: l.subheadline,
      who_it_is_for: l.design?.kicker,
      benefits: l.benefits.map((b) => b.title),
      how_it_works: l.how_it_works,
      planned_price: l.price.label,
      in_one_sentence: d.tldr,
    };
  }
  return [
    "The developer looked at a pitch for this idea (the landing page it would have) and asked to go deeper:",
    "",
    "```json",
    JSON.stringify(summary, null, 2),
    "```",
    "",
    "Make the first concept this product: keep its name, customer and promise unless they break a rule above, and",
    "refine its price and scope with the research. Any other concept must be genuinely different from it (another",
    "customer, wedge or business model).",
    "",
    "",
  ].join("\n");
}

function oppFor(ctx: StageContext): Opportunity {
  const opp = ctx.job.opportunityId ? getOpportunity(ctx.db, ctx.job.opportunityId) : undefined;
  if (!opp) throw new Error(`job #${ctx.job.id} has no opportunity`);
  if (opp.state === "VERIFIED" && !opp.seeded && (ideaReview(ctx.db, opp.id)?.decision !== "validated" || !pitchForConcept(ctx.db, opp.id))) throw new Error("Validate its reel and wait for its Pitch page before Concept.");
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
      mvp_days: String(MVP_MAX_DEV_DAYS),
      pitch_section: pitchSection(pitchForConcept(ctx.db, opp.id)),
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
    if (opp.state === "VERIFIED" && !opp.seeded && (ideaReview(tx, opp.id)?.decision !== "validated" || !pitchForConcept(tx, opp.id))) return { skipped: "the reel is no longer validated with a ready Pitch page" };

    // A re-run replaces earlier concepts that never reached a published test.
    const published = new Set(tx.select({ c: schema.tests.conceptId }).from(schema.tests).all().map((r) => r.c));
    for (const old of tx.select().from(schema.concepts).where(eq(schema.concepts.opportunityId, opp.id)).all()) {
      if (old.status === "active" && !published.has(old.id)) tx.update(schema.concepts).set({ status: "dropped" }).where(eq(schema.concepts.id, old.id)).run();
    }
    const created = insertConcepts(tx, opp, output.concepts, ctx.settings, { jobId: ctx.job.id, runId: run.runId });
    // The first concept grows from the pitch you liked; its Assets run starts from that page.
    const pitch = pitchForConcept(tx, opp.id);
    if (pitch && created[0]) {
      tx.update(schema.concepts).set({ pitchId: pitch.id }).where(eq(schema.concepts.id, created[0].id)).run();
      created[0] = { ...created[0], pitchId: pitch.id };
    }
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
    return { concepts: created.map((c) => ({ id: c.id, name: c.name, ...(c.pitchId ? { fromPitch: c.pitchId } : {}) })), assetsJobs };
  },
};
