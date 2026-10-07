import {
  enqueueJob,
  VerifyOutputSchema,
  REVENUE_CEILING_SCALE,
  addSources,
  applyEvidenceRule,
  assessKillReasons,
  assessScoreBar,
  belowBarReason,
  notify,
  verifyCalibration,
  verifyContractErrors,
  MIN_COMPETITION_GAP,
  NO_WEDGE_GAP,
  type VerifyOutcome,
  daysBetween,
  getOpportunity,
  latestPitch,
  normalizeUrl,
  nowIso,
  schema,
  similarEarlierOpportunities,
  sourcesFor,
  transition,
  type Actor,
  type VerifyOutput,
  type Settings,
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

/** How many earlier opportunities Verify is shown to judge whether this one repeats one of them. */
export const SIMILAR_SHOWN = 5;

/** The earlier opportunities shown to Verify, one line each with the id it answers with. */
export function similarLines(db: Parameters<typeof similarEarlierOpportunities>[0], opportunityId: number): string {
  const similar = similarEarlierOpportunities(db, opportunityId, SIMILAR_SHOWN);
  if (!similar.length) return "  (none: this is the first)";
  return similar.map((o) => `  - id ${o.id}: ${o.title} — ${o.oneLiner}${o.community ? ` [community: ${o.community}]` : ""}`).join("\n");
}

/**
 * Whether a Verify outcome gets a pitch: "judged" = all but rule kills; "survivors" = passed or your call. Never for
 * a duplicate: its first look is the idea it repeats.
 */
export function pitchAfterVerify(outcome: VerifyOutcome, mode: Settings["autoChain"]["pitch"]): boolean {
  if (mode === "off" || outcome === "evidence_killed" || outcome === "duplicate") return false;
  return mode === "judged" || outcome === "passed" || outcome === "borderline";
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
      score_bar: ctx.settings.verifyBar.toFixed(1),
      revenue_scale: REVENUE_CEILING_SCALE,
      candidate_json: JSON.stringify(opp.candidate ?? { title: opp.title, one_liner: opp.oneLiner }, null, 2),
      similar_opportunities: similarLines(ctx.db, opp.id),
      min_gap: String(MIN_COMPETITION_GAP),
      no_wedge_gap: String(NO_WEDGE_GAP),
    };
  },

  validate(_ctx, output) {
    return { errors: verifyContractErrors(output), warnings: [] };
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
    // A kill must stand on quotes that can be pointed at. Weak-but-not-fatal is decided by the score bar, and a score
    // change without a reason doesn't count toward it.
    const kills = assessKillReasons(output, opp.candidate ?? { title: opp.title, one_liner: opp.oneLiner });
    const bar = assessScoreBar(output.corrected_scores, opp.scoutScores, output.score_changes, ctx.settings.verifyBar, output.wedge_check);
    // A duplicate only counts when it names one of the earlier opportunities it was shown.
    const shown = similarEarlierOpportunities(tx, oppId, SIMILAR_SHOWN);
    const dupOf = output.duplicate ? shown.find((o) => o.id === output.duplicate!.id) : undefined;
    const label = (k: string) => CONSTRAINT_LABELS[k] ?? k;
    const review: string[] = [];
    // Your call only when the verifier wanted a kill it couldn't prove and the scores clear the bar anyway.
    if (rule.pass && !dupOf && kills.supported.length === 0 && bar.pass) {
      if (output.verdict === "kill") {
        review.push("The verifier wanted to kill it, but none of its reasons was backed by a quote it could point to.");
        for (const u of kills.unsupported) review.push(`Unsupported: “${u.reason.reason}” (${u.why.join("; ")})`);
      }
      if (kills.unbackedConstraints.length) review.push(`It marked ${kills.unbackedConstraints.map(label).join(", ")} as failing without quoting proof.`);
    }
    const needsReview = review.length > 0;
    const duplicateIgnored = output.duplicate && !dupOf ? `It called this a duplicate of #${output.duplicate.id}, which is not one of the earlier opportunities it was shown; ignored.` : null;
    tx.update(schema.opportunities)
      .set({
        verification: { ...output, review: needsReview ? review : [], unsupportedKills: kills.unsupported, scoreBar: bar, duplicateIgnored } as unknown as Record<string, unknown>,
        verifiedScores: bar.counted,
        overallScore: bar.score,
        crossCheck: opp.scoutHarness ? crossCheck : null,
        ...(dupOf ? { duplicateOf: dupOf.id } : {}),
        updatedAt: at,
      })
      .where(eq(schema.opportunities.id, oppId))
      .run();

    const agent: Actor = { type: "agent", name: `${run.harnessId}/${run.model ?? "default model"}` };
    const sameHarnessNote = opp.scoutHarness && !crossCheck ? " (verified on the same harness and model as Scout: no cross-model check)" : "";
    let decision: { to: "VERIFIED" | "KILLED" | null; actor: Actor; reason: string };
    let outcome: VerifyOutcome;
    if (!rule.pass) {
      decision = { to: "KILLED", actor: { type: "system", name: "system:evidence-rule" }, reason: rule.killReason! };
      outcome = "evidence_killed";
    } else if (dupOf) {
      // A judgment, so revivable, but it gets no pitch of its own.
      decision = { to: "KILLED", actor: agent, reason: `Duplicate of #${dupOf.id} "${dupOf.title}": ${output.duplicate!.why}` };
      outcome = "duplicate";
    } else if (kills.supported.length > 0) {
      const ignored = kills.unsupported.length ? ` (${kills.unsupported.length} more reason${kills.unsupported.length === 1 ? "" : "s"} without a checkable quote ignored)` : "";
      decision = { to: "KILLED", actor: agent, reason: `Verifier: ${kills.supported.map((r) => r.reason).join("; ")}${ignored}` };
      outcome = "killed";
    } else if (!bar.pass) {
      decision = { to: "KILLED", actor: agent, reason: belowBarReason(bar) };
      outcome = "below_bar";
    } else if (needsReview) {
      decision = { to: null, actor: agent, reason: review[0]! };
      outcome = "borderline";
    } else {
      const newest = rule.verdicts.filter((v) => v.counted && v.date).map((v) => daysBetween(v.date!, ctx.today));
      decision = {
        to: "VERIFIED",
        actor: agent,
        reason: `Survived review: ${bar.score.toFixed(1)} after Verify (bar ${bar.bar.toFixed(1)}), ${rule.count} verified sources (newest ${Math.min(...newest)} days old)${sameHarnessNote}`,
      };
      outcome = "passed";
    }
    if (decision.to) {
      transition(tx, { opportunityId: oppId, to: decision.to, actor: decision.actor, reason: decision.reason, jobId: ctx.job.id, runId: run.runId });
    } else {
      // It stays DISCOVERED with the verifier's case for and against, waiting for you.
      notify(tx, {
        kind: "approval_waiting",
        title: `Your call: ${opp.title}`,
        body: "Verify wanted to kill it but couldn't prove why. Read its case for and against, then mark it verified or kill it.",
        link: `/opportunities/${oppId}`,
        dedupeKey: `review:${oppId}`,
      });
    }
    // Calibration: a verifier that kills nearly everything is miscalibrated, not rigorous (counts finished jobs).
    const cal = verifyCalibration(tx, ctx.settings).find((r) => r.harness === run.harnessId && r.model === (run.model ?? "default"));
    if (cal?.alert) {
      notify(tx, {
        kind: "info",
        title: `Verify may be too harsh on ${run.harnessId} · ${cal.model}`,
        body: `It killed ${cal.killed + cal.belowBar} of its last ${cal.judged} judgments. Read a few kills and revive the ones it got wrong.`,
        link: "/coverage#verify",
        dedupeKey: `calibration:${run.harnessId}:${cal.model}`,
      });
    }
    let conceptJob: number | undefined;
    if (decision.to === "VERIFIED" && ctx.settings.autoChain.verifyToConcept) {
      conceptJob = enqueueJob(tx, { stage: "concept", idempotencyKey: `concept:opp:${oppId}:auto`, opportunityId: oppId, priority: 1, maxFailures: ctx.settings.worker.maxFailures }).job.id;
    }
    // Your first look at an idea is its landing page: write one for what Verify judged (never for a rule kill), once.
    let pitchJob: number | undefined;
    if (pitchAfterVerify(outcome, ctx.settings.autoChain.pitch) && !latestPitch(tx, oppId)) {
      pitchJob = enqueueJob(tx, { stage: "pitch", idempotencyKey: `pitch:opp:${oppId}:verify:${ctx.job.id}`, opportunityId: oppId, priority: 1, maxFailures: ctx.settings.worker.maxFailures }).job.id;
    }
    return {
      decision: decision.to ?? "YOUR_CALL",
      outcome,
      verdict: output.verdict,
      reason: decision.reason,
      score: { value: bar.score, bar: bar.bar, ignoredChanges: bar.changes.filter((c) => !c.counted).map((c) => c.key) },
      evidence: { count: rule.count, verdicts: rule.verdicts },
      crossCheck,
      conceptJob,
      pitchJob,
    };
  },
};
