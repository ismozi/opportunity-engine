import {
  enqueueJob,
  VerifyOutputSchema,
  addSources,
  applyEvidenceRule,
  daysBetween,
  getOpportunity,
  normalizeUrl,
  nowIso,
  overallScore,
  schema,
  sourcesFor,
  transition,
  type Actor,
  type VerifyOutput,
  eq,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import { checkSources } from "../source-check";
import type { StageModule } from "../types";
import { CONSTRAINT_LABELS } from "./scout";

function cutoffDate(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export const verifyStage: StageModule<VerifyOutput> = {
  stage: "verify",
  promptName: "verify",
  schema: VerifyOutputSchema,
  policy: (outputFile) => defaultPolicy("verify", outputFile),

  async prepare(ctx, deps) {
    if (ctx.job.opportunityId) await checkSources(ctx.db, ctx.job.opportunityId, { fetch: deps.fetch });
  },

  promptVars(ctx) {
    const opp = ctx.job.opportunityId ? getOpportunity(ctx.db, ctx.job.opportunityId) : undefined;
    if (!opp) throw new Error(`verify job #${ctx.job.id} has no opportunity`);
    const { maxAgeDays, minSources } = ctx.settings.evidence;
    return {
      today: ctx.today,
      cutoff_date: cutoffDate(ctx.today, maxAgeDays),
      max_age_days: String(maxAgeDays),
      min_sources: String(minSources),
      candidate_json: JSON.stringify(opp.candidate ?? { title: opp.title, one_liner: opp.oneLiner }, null, 2),
    };
  },

  apply(tx, ctx, output, run) {
    const oppId = ctx.job.opportunityId!;
    const opp = getOpportunity(tx, oppId);
    if (!opp) throw new Error(`opportunity ${oppId} disappeared`);
    // Idempotent / respectful of human decisions: only a DISCOVERED opportunity is decided here.
    if (opp.state !== "DISCOVERED") return { skipped: `opportunity is ${opp.state}` };

    const at = nowIso();
    const byUrl = new Map(output.sources.map((s) => [normalizeUrl(s.url), s]));
    for (const src of sourcesFor(tx, oppId).filter((s) => s.origin !== "verify")) {
      const v = byUrl.get(normalizeUrl(src.url));
      tx.update(schema.sources)
        .set(
          v
            ? { agentExists: v.exists, agentSupportsClaim: v.supports_claim, agentPublishedAt: v.actual_published_at, agentNote: v.note, agentQuote: v.quote ?? null, verifiedAt: at }
            : { agentExists: null, agentSupportsClaim: null, agentPublishedAt: null, agentNote: "not reported by the verifier", verifiedAt: at },
        )
        .where(eq(schema.sources.id, src.id))
        .run();
    }
    const added = addSources(
      tx,
      oppId,
      output.additional_evidence.map((e) => ({ origin: "verify" as const, url: e.url, title: e.title, kind: e.kind, claim: e.claim, quote: e.quote ?? null, claimedPublishedAt: e.published_at })),
    );
    for (const s of added) {
      // Found and fetched by the verifier itself.
      tx.update(schema.sources)
        .set({ agentExists: true, agentSupportsClaim: true, agentPublishedAt: s.claimedPublishedAt, agentNote: "found by the verifier", verifiedAt: at })
        .where(eq(schema.sources.id, s.id))
        .run();
    }

    const all = sourcesFor(tx, oppId);
    const rule = applyEvidenceRule(all, ctx.today, ctx.settings.evidence);
    all.forEach((s, i) => {
      const verdict = rule.verdicts[i]!;
      tx.update(schema.sources).set({ verified: verdict.counted, verifiedReason: verdict.reason }).where(eq(schema.sources.id, s.id)).run();
    });

    const crossCheck = run.harnessId !== opp.scoutHarness || (!!run.model && !!opp.scoutModel && run.model !== opp.scoutModel);
    tx.update(schema.opportunities)
      .set({
        verification: output as unknown as Record<string, unknown>,
        verifiedScores: output.corrected_scores,
        overallScore: overallScore(output.corrected_scores),
        crossCheck: opp.scoutHarness ? crossCheck : null,
        updatedAt: at,
      })
      .where(eq(schema.opportunities.id, oppId))
      .run();

    const agent: Actor = { type: "agent", name: `${run.harnessId}/${run.model ?? "default model"}` };
    const failed = Object.entries(output.constraint_check).filter(([, v]) => !v.pass).map(([k]) => CONSTRAINT_LABELS[k] ?? k);
    const sameHarnessNote = opp.scoutHarness && !crossCheck ? " (verified on the same harness and model as Scout: no cross-model check)" : "";
    let decision: { to: "VERIFIED" | "KILLED"; actor: Actor; reason: string };
    if (!rule.pass) {
      decision = { to: "KILLED", actor: { type: "system", name: "system:evidence-rule" }, reason: rule.killReason! };
    } else if (output.verdict === "kill") {
      decision = { to: "KILLED", actor: agent, reason: `Verifier: ${output.kill_reasons.join("; ") || output.summary}` };
    } else if (failed.length) {
      decision = { to: "KILLED", actor: agent, reason: `Verifier found failed constraints: ${failed.join(", ")}` };
    } else {
      const newest = rule.verdicts.filter((v) => v.counted && v.date).map((v) => daysBetween(v.date!, ctx.today));
      decision = {
        to: "VERIFIED",
        actor: agent,
        reason: `Survived adversarial review with ${rule.count} verified sources (newest ${Math.min(...newest)} days old)${sameHarnessNote}`,
      };
    }
    transition(tx, { opportunityId: oppId, to: decision.to, actor: decision.actor, reason: decision.reason, jobId: ctx.job.id, runId: run.runId });
    let conceptJob: number | undefined;
    if (decision.to === "VERIFIED" && ctx.settings.autoChain.verifyToConcept) {
      conceptJob = enqueueJob(tx, { stage: "concept", idempotencyKey: `concept:opp:${oppId}:auto`, opportunityId: oppId, priority: 1, maxFailures: ctx.settings.worker.maxFailures }).job.id;
    }
    return { decision: decision.to, reason: decision.reason, evidence: { count: rule.count, verdicts: rule.verdicts }, crossCheck, conceptJob };
  },
};
