import { getJob, getOpportunity, getPitch, sourcesFor, trademarkTermsFor, type Opportunity, type PageLanding } from "@oe/core";
import type { StageContext } from "../types";

/** Stored research only. No page files, fonts, colours, layout or design notes reach a film. */
export function filmOpportunity(ctx: StageContext): Opportunity {
  const id = ctx.job.opportunityId ?? (ctx.job.payload?.pitchId ? getPitch(ctx.db, Number(ctx.job.payload.pitchId))?.opportunityId : undefined);
  const opp = id ? getOpportunity(ctx.db, id) : undefined;
  if (!opp) throw new Error(`film job #${ctx.job.id} has no opportunity`);
  return opp;
}

export function productCard(ctx: StageContext): Record<string, unknown> {
  const stored = getJob(ctx.db, ctx.job.id)?.payload?.productCard;
  if (stored && typeof stored === "object" && !Array.isArray(stored)) return stored as Record<string, unknown>;
  const opp = filmOpportunity(ctx);
  const c = opp.candidate ?? {};
  const v = opp.verification ?? {};
  // Older film jobs keep their established name and promise, in words only. New films need no pitch at all.
  const pitch = ctx.job.payload?.pitchId ? getPitch(ctx.db, Number(ctx.job.payload.pitchId)) : undefined;
  const legacy = pitch?.landing as Partial<PageLanding> | undefined;
  const marks = trademarkTermsFor(ctx.settings, opp);
  let name = opp.title;
  for (const mark of marks) name = name.replace(new RegExp(mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "");
  name = name.replace(/\s+/g, " ").trim().slice(0, 40).trim() || `Idea ${opp.id}`;
  const revenue = c.revenue_ceiling as { price?: string } | undefined;
  const machine = c.machine as { engine?: string; monetization?: string } | undefined;
  return {
    product_name: (ctx.job.payload?.brief as { product_name?: string } | undefined)?.product_name ?? legacy?.product_name ?? name,
    naming: legacy?.product_name ? "Keep this established name." : "This is a descriptive working name. The Film brief may give it a short, distinctive product_name; the build keeps that name. Never use a third-party brand.",
    headline: legacy?.headline ?? opp.oneLiner,
    promise: legacy?.meta_description ?? machine?.engine ?? opp.oneLiner,
    who_it_is_for: legacy?.brief?.audience ?? { community: c.community, customers: c.customers_self_identify, live_targets: c.live_targets },
    planned_price: legacy?.price?.label ?? revenue?.price ?? machine?.monetization ?? "Pricing is a hypothesis, not set yet",
    works_with: legacy?.works_with ?? [],
    product_shape: c.product_shape,
    mechanism: c.mechanism,
    wedge: c.wedge,
    why_now: c.why_now,
    first_principle: c.first_principle,
    how_it_works: machine?.engine,
    current_alternatives: v.competition ?? c.competition,
    evidence: sourcesFor(ctx.db, opp.id).filter((s) => s.agentExists !== false).map((s) => ({ url: s.url, published_at: s.agentPublishedAt ?? s.claimedPublishedAt, claim: s.claim, quote: s.agentQuote ?? s.quote, verified: s.verified })),
    review: { case_for: v.case_for, summary: v.summary, wedge_check: v.wedge_check, concerns: v.concerns, kill_reasons: v.kill_reasons },
    risks: c.risks,
    guardrails: c.guardrails,
    failure_modes: c.failure_modes,
    claim_rules: "A proposed product, not built. Price and benefits are hypotheses. Research supports the problem, never claims of customers or results. Use the concrete customer moment, wedge and mechanism to tell the story; don't invent features or guarantees. The name is a working name; keep it on the end card.",
  };
}

/**
 * Metadata for the existing honesty checker, without manufacturing a page or its design. The lint reads
 * `meta_description` as shown text, so it stays empty: the card's promise is research the film agent can't change
 * (a promise "alerts when a title becomes available now" failed every brief as "implies the product already exists").
 */
export function filmLanding(ctx: StageContext) {
  const card = productCard(ctx);
  return {
    product_name: String(card.product_name), headline: String(card.headline), meta_description: "",
    headline_b: null, fake_door: { enabled: false, button_label: "Join the waitlist" },
  };
}
