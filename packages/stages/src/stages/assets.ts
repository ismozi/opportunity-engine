import {
  AssetsOutputSchema,
  DIRECTIONS,
  LANDING_ICONS,
  TEXTURES,
  createBundle,
  eq,
  getConcept,
  getPitch,
  getOpportunity,
  lintAssets,
  notify,
  schema,
  trademarkTermsFor,
  transition,
  type AssetsOutput,
  type Concept,
  type Tx,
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

/** The pitch page a concept grew from, as a starting point for its test page (empty when it has none). */
export function pitchPageSection(db: Tx, c: Concept): string {
  const p = c.pitchId ? getPitch(db, c.pitchId) : undefined;
  if (!p) return "";
  return [
    "## The page the developer liked",
    "",
    "This concept grew from a pitch: a landing page draft the developer looked at and asked to go deeper on. Start",
    "from it. Keep its art direction (reuse its `design`, changing only what the concept changed, such as a name in",
    "the kicker or a value in the sketch), its voice and its strongest lines. Rewrite what the concept changed: the",
    "name, the price, the scope, and the answers about what it will and won't do. The rules below still apply.",
    "",
    "```json",
    JSON.stringify(p.landing, null, 2),
    "```",
    "",
    "",
  ].join("\n");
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
      pitch_page: pitchPageSection(ctx.db, c),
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
