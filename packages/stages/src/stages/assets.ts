import {
  AssetsOutputSchema,
  DIRECTIONS,
  LANDING_ICONS,
  TEXTURES,
  createBundle,
  eq,
  getConcept,
  getOpportunity,
  lintAssets,
  notify,
  schema,
  trademarkTermsFor,
  transition,
  type AssetsOutput,
  type Concept,
} from "@oe/core";
import { DIRECTION_SPECS } from "../landing/theme";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule } from "../types";
import { opportunityBrief } from "./concept";

/** The art directions the template implements, as a list for the prompt (one source of truth with the renderer). */
export function directionGuide(): string {
  return Object.entries(DIRECTIONS)
    .map(([key, d]) => {
      const texture = DIRECTION_SPECS[key as keyof typeof DIRECTIONS].texture;
      return `   - ${key} (${d.schemes.join(" or ")}): ${d.looks}. Fits ${d.fits}. Texture: ${texture} (${TEXTURES[texture]}).`;
    })
    .join("\n");
}

function conceptFor(ctx: StageContext): Concept {
  const id = Number(ctx.job.payload?.conceptId);
  const c = Number.isInteger(id) ? getConcept(ctx.db, id) : undefined;
  if (!c) throw new Error(`assets job #${ctx.job.id} has no concept`);
  return c;
}

export const assetsStage: StageModule<AssetsOutput> = {
  stage: "assets",
  promptName: "assets",
  schema: AssetsOutputSchema,
  policy: (outputFile) => defaultPolicy("assets", outputFile),

  promptVars(ctx) {
    const c = conceptFor(ctx);
    const opp = getOpportunity(ctx.db, c.opportunityId)!;
    const pricing = (c.data.pricing ?? {}) as { price_usd?: number; model?: string };
    return {
      today: ctx.today,
      concept_json: JSON.stringify({ ...c.data, test_plan: c.testPlan }, null, 2),
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
      trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
      price_hint: pricing.price_usd ? `the concept proposes $${pricing.price_usd} (${(pricing.model ?? "").replace(/_/g, " ")})` : "from the concept",
      design_directions: directionGuide(),
      design_icons: LANDING_ICONS.join(", "),
    };
  },

  validate(ctx, output) {
    const c = conceptFor(ctx);
    return lintAssets(output, trademarkTermsFor(ctx.settings, getOpportunity(ctx.db, c.opportunityId)));
  },

  apply(tx, ctx, output, run) {
    const c = getConcept(tx, Number(ctx.job.payload?.conceptId));
    if (!c) throw new Error("concept disappeared");
    const existing = tx.select({ id: schema.assetBundles.id }).from(schema.assetBundles).where(eq(schema.assetBundles.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", bundleId: existing.id };
    if (c.status !== "active") return { skipped: `concept is ${c.status}` };

    const opp = getOpportunity(tx, c.opportunityId)!;
    const lint = lintAssets(output, trademarkTermsFor(ctx.settings, opp));
    const { bundle, approval } = createBundle(tx, { concept: c, output, lint, jobId: ctx.job.id, runId: run.runId });
    if (opp.state === "CONCEPTED") {
      transition(tx, {
        opportunityId: opp.id,
        to: "ASSETS_READY",
        actor: { type: "agent", name: `${run.harnessId}/${run.model ?? "default model"}` },
        reason: `Landing page and distribution kit ready for "${output.landing.product_name}" (bundle v${bundle.version})`,
        jobId: ctx.job.id,
        runId: run.runId,
      });
    }
    notify(tx, {
      kind: "approval_waiting",
      title: "A landing page is waiting for your approval",
      body: `"${output.landing.product_name}" — review it before anything is published.`,
      link: `/opportunities/${opp.id}?tab=assets`,
    });
    return { bundleId: bundle.id, version: bundle.version, approvalId: approval.id, warnings: lint.warnings };
  },
};
