import {
  LANDING_ICONS,
  PitchOutputSchema,
  checkDigest,
  createPitch,
  eq,
  getOpportunity,
  lintLanding,
  notify,
  schema,
  sourcesFor,
  trademarkTermsFor,
  type Opportunity,
  type PitchOutput,
  type Source,
  type Tx,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule } from "../types";
import { directionGuide } from "./assets";
import { opportunityBrief } from "./concept";

/**
 * Pitch: the landing page an idea would have, written right after Verify judges it, so your first look at every idea
 * is the page its customers would see. Same copy schema, honesty lint and renderer as test pages; plus a digest of the
 * research for you. No web access: it works from the research and the review. Never published.
 */

function oppFor(ctx: StageContext): Opportunity {
  const opp = ctx.job.opportunityId ? getOpportunity(ctx.db, ctx.job.opportunityId) : undefined;
  if (!opp) throw new Error(`pitch job #${ctx.job.id} has no opportunity`);
  return opp;
}

/** Sources a pitch may cite: all of them except ones Verify found don't exist. */
export function citableSources(db: Tx, opportunityId: number): Source[] {
  return sourcesFor(db, opportunityId).filter((s) => s.agentExists !== false);
}

/** The idea as the Pitch prompt sees it: the research plus the whole review (the case for, concerns, kill reasons). */
export function pitchBrief(opp: Opportunity): Record<string, unknown> {
  const v = (opp.verification ?? {}) as Record<string, unknown>;
  const reasons = Array.isArray(v.kill_reasons) ? (v.kill_reasons as Array<{ reason?: string } | string>).map((r) => (typeof r === "string" ? r : r.reason)).filter(Boolean) : [];
  const base = opportunityBrief(opp);
  if (!opp.verification) return base;
  return {
    ...base,
    review: {
      ...(base.review as Record<string, unknown>),
      ...(typeof v.case_for === "string" ? { case_for: v.case_for } : {}),
      ...(Array.isArray(v.concerns) && v.concerns.length ? { concerns: v.concerns } : {}),
      ...(reasons.length ? { kill_reasons: reasons } : {}),
    },
  };
}

export const pitchStage: StageModule<PitchOutput> = {
  stage: "pitch",
  promptName: "pitch",
  schema: PitchOutputSchema,
  policy: (outputFile) => defaultPolicy("pitch", outputFile),

  promptVars(ctx) {
    const opp = oppFor(ctx);
    const sources = citableSources(ctx.db, opp.id);
    return {
      today: ctx.today,
      opportunity_json: JSON.stringify(pitchBrief(opp), null, 2),
      sources: sources.length
        ? sources
            .map((s) => {
              const date = s.agentPublishedAt ?? s.claimedPublishedAt ?? "date unknown";
              const quote = s.agentQuote ?? s.quote;
              return `- ${s.url} — ${s.title || "untitled"} (${s.kind}, published ${date}${s.verified ? ", verified" : ""}): ${s.claim}${quote ? ` Quote: “${quote}”` : ""}`;
            })
            .join("\n")
        : "(none recorded)",
      trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
      design_directions: directionGuide(),
      design_icons: LANDING_ICONS.join(", "),
    };
  },

  validate(ctx, output) {
    const opp = oppFor(ctx);
    const lint = lintLanding(output.landing, trademarkTermsFor(ctx.settings, opp));
    const digest = checkDigest(output.digest, citableSources(ctx.db, opp.id).map((s) => s.url));
    return { errors: lint.errors, warnings: [...lint.warnings, ...digest.warnings] };
  },

  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.pitches.id }).from(schema.pitches).where(eq(schema.pitches.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", pitchId: existing.id };
    const opp = getOpportunity(tx, ctx.job.opportunityId!);
    if (!opp) throw new Error("opportunity disappeared");
    const lint = lintLanding(output.landing, trademarkTermsFor(ctx.settings, opp));
    const digest = checkDigest(output.digest, citableSources(tx, opp.id).map((s) => s.url));
    const pitch = createPitch(tx, {
      opportunityId: opp.id,
      output: { landing: output.landing, digest: digest.digest },
      lint: { errors: lint.errors, warnings: [...lint.warnings, ...digest.warnings] },
      jobId: ctx.job.id,
      runId: run.runId,
    });
    // One unread notification at a time: a scout's ideas arrive as a batch of pitches.
    notify(tx, {
      kind: "info",
      title: "New pitches to look at",
      body: `“${output.landing.product_name}”: ${output.digest.tldr}`,
      link: "/pitches",
      dedupeKey: "pitches:new",
    });
    return { pitchId: pitch.id, version: pitch.version, product: output.landing.product_name, warnings: [...lint.warnings, ...digest.warnings] };
  },
};
