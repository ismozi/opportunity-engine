import {
  MVP_MAX_DEV_DAYS,
  PagePitchOutputSchema,
  checkDigest,
  createPitch,
  eq,
  getOpportunity,
  getJob,
  getVideo,
  getSettings,
  ideaReview,
  latestPitch,
  setPitchDecision,
  notify,
  schema,
  sourcesFor,
  type Opportunity,
  type PagePitchOutput,
  type Source,
  type Tx,
} from "@oe/core";
import type { StageContext, StageModule } from "../types";
import { cannotPitch } from "../first-look";
import { requestConcept } from "../actions";
import { opportunityBrief } from "./concept";
import { checksOf, pagePolicy, pagePromptVars, validatePage } from "./page-common";

/**
 * Pitch: the landing page an idea would have, designed and written by the agent after human reel validation; plus a digest of the research for you. Same page
 * format, code checks and lint as test pages, no audit: a pitch is a preview and is never published. No web access:
 * it works from the research and the review.
 */

function oppFor(ctx: StageContext): Opportunity {
  const opp = ctx.job.opportunityId ? getOpportunity(ctx.db, ctx.job.opportunityId) : undefined;
  if (!opp) throw new Error(`pitch job #${ctx.job.id} has no opportunity`);
  const why = cannotPitch(ctx.db, opp);
  if (why) throw new Error(`No pitch: ${why}`);
  if (ideaReview(ctx.db, opp.id)?.decision !== "validated") throw new Error("Validate its reel before making a page.");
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

export const pitchStage: StageModule<PagePitchOutput> = {
  stage: "pitch",
  promptName: "pitch",
  schema: PagePitchOutputSchema,
  writesPage: true,
  policy: (outputFile) => pagePolicy("pitch", outputFile),

  promptVars(ctx) {
    const opp = oppFor(ctx);
    const sources = citableSources(ctx.db, opp.id);
    return {
      ...pagePromptVars(ctx.settings, opp),
      today: ctx.today,
      mvp_days: String(MVP_MAX_DEV_DAYS),
      opportunity_json: JSON.stringify(pitchBrief(opp), null, 2),
      validated_product: JSON.stringify((() => {
        const review = ideaReview(ctx.db, opp.id);
        const video = review?.videoId ? getVideo(ctx.db, review.videoId) : undefined;
        return video?.jobId ? getJob(ctx.db, video.jobId)?.payload?.productCard ?? {} : {};
      })(), null, 2),
      sources: sources.length
        ? sources
            .map((s) => {
              const date = s.agentPublishedAt ?? s.claimedPublishedAt ?? "date unknown";
              const quote = s.agentQuote ?? s.quote;
              return `- ${s.url} — ${s.title || "untitled"} (${s.kind}, published ${date}${s.verified ? ", verified" : ""}): ${s.claim}${quote ? ` Quote: “${quote}”` : ""}`;
            })
            .join("\n")
        : "(none recorded)",
    };
  },

  async validate(ctx, output, { files }) {
    const opp = oppFor(ctx);
    const page = await validatePage(ctx, opp, output.landing, files);
    const digest = checkDigest(output.digest, citableSources(ctx.db, opp.id).map((s) => s.url));
    return { errors: page.errors, warnings: [...page.warnings, ...digest.warnings], extra: page.extra };
  },

  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.pitches.id }).from(schema.pitches).where(eq(schema.pitches.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", pitchId: existing.id };
    const opp = getOpportunity(tx, ctx.job.opportunityId!);
    if (!opp) throw new Error("opportunity disappeared");
    if (opp.state !== "VERIFIED" || ideaReview(tx, opp.id)?.decision !== "validated") return { skipped: "the idea is no longer validated and awaiting its page" };
    const checks = checksOf(run.extra);
    const digest = checkDigest(output.digest, citableSources(tx, opp.id).map((s) => s.url));
    const pitch = createPitch(tx, {
      opportunityId: opp.id,
      output: { landing: output.landing, digest: digest.digest },
      site: run.files,
      checks: checks as unknown as Record<string, unknown>,
      lint: { errors: [], warnings: [...(checks?.warnings ?? []), ...digest.warnings] },
      jobId: ctx.job.id,
      runId: run.runId,
    });
    // A motion film for the new pitch (its own job: an agent writes it, the renderer turns it into an MP4).
    setPitchDecision(tx, pitch.id, "interested", ideaReview(tx, opp.id)?.note ?? "Validated from its reel");
    const conceptJob = requestConcept(tx, opp.id).job.id;
    // One unread notification at a time: a scout's ideas arrive as a batch of pitches.
    notify(tx, {
      kind: "info",
      title: "Your validated idea has its page",
      body: `“${output.landing.product_name}”: ${output.digest.tldr}`,
      link: `/pitches/${opp.id}`,
      dedupeKey: "pitches:new",
    });
    return { pitchId: pitch.id, conceptJob, version: pitch.version, product: output.landing.product_name, warnings: [...(checks?.warnings ?? []), ...digest.warnings] };
  },
};
