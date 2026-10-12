/**
 * Guardrails against an over-eager verifier: kills need quotes that can be pointed at, unclear cases go to you,
 * you can revive judgment kills (not rule kills), and a miscalibrated verifier gets flagged.
 */
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createOpportunity,
  addSources,
  completeJob,
  enqueueJob,
  getSettings,
  nowIso,
  CandidateSchema,
  VerifyOutputSchema,
  verifyContractErrors,
  eq,
  getOpportunity,
  listJobs,
  listNotifications,
  listOpportunities,
  recordingsDir,
  schema,
  setSetting,
  transitionsFor,
  verifyCalibration,
  type DB,
} from "@oe/core";
import { applyScoreBar, awaitsVerifyDecision, markVerified, requestScout, requestVerify, verifyStage, checkSources, reviveOpportunity, scoreBarPreview, similarLines } from "../src";
import { pipeline, stubFetch, type PipelineOptions } from "./helpers";

const A = "Offline chord transposer for volunteer church musicians";
const D = "Board-game rulebook translator for indie publishers";
const B = "Accessible PDF form converter for small nonprofits";
const C = "Palm OS memo exporter for long-time PDA users";

type Out = Record<string, unknown> & { kill_reasons: unknown[]; constraint_check: Record<string, { pass: boolean; note: string }> };

/** A copy of the demo recordings with some verify outputs changed (and optional extra recordings). */
function recordingsWith(change: Record<string, (o: Out) => Out>, extra: Record<string, (verify: Record<string, unknown>) => Record<string, unknown>> = {}): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
  for (const f of readdirSync(recordingsDir()).filter((x) => x.endsWith(".json"))) copyFileSync(path.join(recordingsDir(), f), path.join(dir, f));
  const verify = JSON.parse(readFileSync(path.join(dir, "demo-verify.json"), "utf8")) as { outputsByKey: Record<string, Out> };
  for (const [title, fn] of Object.entries(change)) verify.outputsByKey[title] = fn(structuredClone(verify.outputsByKey[title]!));
  writeFileSync(path.join(dir, "demo-verify.json"), JSON.stringify(verify));
  for (const [name, fn] of Object.entries(extra)) writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(fn(structuredClone(verify) as unknown as Record<string, unknown>)));
  return dir;
}

/** A's verifier wants to kill it but can't quote proof, and A's scores clear the bar: your call. */
const unprovableA = () =>
  recordingsWith({
    [A]: (o) => ({
      ...o,
      verdict: "kill",
      kill_reasons: [{ criterion: "constraint", constraint: "no_sales", reason: "It needs outreach to churches.", evidence: [{ from: "opportunity", quote: "requires door-to-door sales to churches" }] }],
    }),
  });

/** Seed historical Scout/Verify results directly: the retired runtime never invokes a reviewer. */
async function replayLegacyVerify(db: DB, id: number, dir = recordingsDir()) {
  const opp = getOpportunity(db, id)!;
  const raw = JSON.parse(readFileSync(path.join(dir, "demo-verify.json"), "utf8"));
  const replace = (s: string) => s.replace(/\{\{today-(\d+)d\}\}/g, (_m, days) => {
    const d = new Date(); d.setDate(d.getDate() - Number(days)); return d.toISOString().slice(0, 10);
  });
  const output = VerifyOutputSchema.parse(JSON.parse(replace(JSON.stringify(raw.outputsByKey[opp.title] ?? raw.output))));
  const { job } = enqueueJob(db, { stage: "verify", opportunityId: id, idempotencyKey: `historical:${id}:${nowIso()}:${listJobs(db).length}` });
  const run = db.insert(schema.runs).values({ jobId: job.id, stage: "verify", attempt: 1, harnessId: "fake-b", adapter: "fake",
    model: "fake-model-b", promptVersion: "historical-fixture", workdir: "/tmp", outputPath: "/tmp/output.json", status: "ok", startedAt: nowIso() }).returning().get();
  await checkSources(db, id, { fetch: stubFetch });
  db.transaction((tx) => {
    const result = verifyStage.apply(tx, { db, job, settings: getSettings(db), now: new Date(), today: new Date().toISOString().slice(0, 10) }, output,
      { runId: run.id, harnessId: "fake-b", model: "fake-model-b" });
    completeJob(tx, job.id, result);
  });
  return job;
}

async function scouted(opts: PipelineOptions = {}, before?: (db: DB) => void) {
  const p = await pipeline(opts);
  before?.(p.db);
  const raw = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-scout-legacy.json"), "utf8"));
  const dated = JSON.parse(JSON.stringify(raw.output).replace(/\{\{today-(\d+)d\}\}/g, (_m, days) => {
    const d = new Date(); d.setDate(d.getDate() - Number(days)); return d.toISOString().slice(0, 10);
  }));
  for (const input of dated.candidates) {
    const c = CandidateSchema.parse(input);
    const killed = c.title.includes("Weebly");
    const o = createOpportunity(p.db, { title: c.title, oneLiner: c.one_liner, mechanismFamily: c.mechanism_family,
      candidate: c, scoutScores: c.scores, scoutHarness: "fake", scoutModel: "fake-model-a", state: killed ? "KILLED" : "DISCOVERED" },
      { actor: { type: "system", name: "historical-fixture" }, reason: "stored Scout research" });
    addSources(p.db, o.id, c.evidence.map((e) => ({ origin: "scout" as const, url: e.url, title: e.title, kind: e.kind, claim: e.claim, claimedPublishedAt: e.published_at })));
    if (!killed) await replayLegacyVerify(p.db, o.id, opts.recordingsDir);
  }
  const byTitle = Object.fromEntries(listOpportunities(p.db).map((o) => [o.title, o]));
  return { ...p, opp: (t: string) => getOpportunity(p.db, byTitle[t]!.id)! };
}

describe("kills need quotes that can be pointed at", () => {
  it("turns a kill whose reasons can't be checked into your call when the scores clear the bar", async () => {
    const { db, opp } = await scouted({ recordingsDir: unprovableA() });
    const a = opp(A);
    expect(a.state).toBe("DISCOVERED");
    const v = a.verification as { review: string[]; unsupportedKills: unknown[] };
    expect(v.review[0]).toMatch(/none of its reasons was backed by a quote/);
    expect(v.review[1]).toMatch(/is not in the opportunity/);
    expect(v.unsupportedKills).toHaveLength(1);
    expect(transitionsFor(db, a.id).some((t) => t.toState === "KILLED")).toBe(false);
    expect(awaitsVerifyDecision(db, a.id)).toBe(true);
  });

  it("kills on the reasons that hold and says how many were ignored", async () => {
    const dir = recordingsWith({
      [C]: (o) => ({
        ...o,
        kill_reasons: [...o.kill_reasons, { criterion: "no_live_demand", reason: "Nobody asks anymore.", evidence: [{ from: "page", url: "https://made-up.example.com", quote: "Nobody uses PDAs in 2026." }] }],
      }),
    });
    const { opp } = await scouted({ recordingsDir: dir });
    expect(opp(C)).toMatchObject({ state: "KILLED" });
    expect(opp(C).killReason).toMatch(/\(1 more reason without a checkable quote ignored\)$/);
  });

  it("doesn't kill on a constraint marked failing without proof", async () => {
    const dir = recordingsWith({ [A]: (o) => ({ ...o, constraint_check: { ...o.constraint_check, testable_market: { pass: false, note: "the audience may be hard to reach online" } } }) });
    const { opp } = await scouted({ recordingsDir: dir });
    expect(opp(A).state).toBe("DISCOVERED");
    expect((opp(A).verification as { review: string[] }).review).toEqual([expect.stringMatching(/a market I can test as failing without quoting proof/)]);
  });

  it("still validates the structure of historical kill decisions", () => {
    const raw = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-verify.json"), "utf8"));
    expect(verifyContractErrors({ ...raw.output, verdict: "kill", kill_reasons: [] })).toHaveLength(1);
  });
});

describe("duplicates Scout's word match missed", () => {
  /** An earlier opportunity (#1) that D (the rulebook translator) rephrases; Scout's word match lets it through. */
  const earlier = (db: DB) =>
    createOpportunity(
      db,
      { title: "Lingua — layout-keeping rulebook translation for tabletop publishers", oneLiner: "Translates a board-game rulebook and keeps its layout.", mechanismFamily: "cost_collapse", state: "VERIFIED" },
      { actor: { type: "system", name: "test" }, reason: "seeded" },
    );

  it("kills a repeat of an earlier opportunity Verify was shown, as a revivable judgment with no pitch of its own", async () => {
    const dir = recordingsWith({ [D]: (o) => ({ ...o, duplicate: { id: 1, why: "Both translate board-game rulebooks and keep the layout, for the same publishers." } }) });
    const { db, opp } = await scouted({ recordingsDir: dir }, earlier);
    const d = opp(D);
    expect(d).toMatchObject({ state: "KILLED", duplicateOf: 1 });
    expect(d.killReason).toBe('Duplicate of #1 "Lingua — layout-keeping rulebook translation for tabletop publishers": Both translate board-game rulebooks and keep the layout, for the same publishers.');
    expect(transitionsFor(db, d.id).at(-1)).toMatchObject({ actorType: "agent" });
    expect(listJobs(db).some((j) => j.stage === "pitch" && j.opportunityId === d.id)).toBe(false);
    expect(listJobs(db).some((j) => j.stage === "pitch" && j.opportunityId === opp(A).id)).toBe(false);
    // A duplicate doesn't count toward the verifier's kill rate: only A (passed) and C (killed) were judged.
    expect(verifyCalibration(db, { verifyCalibration: { window: 20, minSample: 1, maxKillRate: 0.9 } }).reduce((n, r) => n + r.judged, 0)).toBe(2);
    expect(reviveOpportunity(db, d.id, "Different job: Lingua is for publishers, this one for designers")).toEqual({ to: "DISCOVERED" });
  });

  it("ignores a duplicate that names an opportunity it wasn't shown", async () => {
    const { opp } = await scouted({ recordingsDir: recordingsWith({ [A]: (o) => ({ ...o, duplicate: { id: 1, why: "Both are about printed material for volunteers." } }) }) }, earlier);
    expect(opp(A)).toMatchObject({ state: "VERIFIED", duplicateOf: null });
    expect((opp(A).verification as { duplicateIgnored: string }).duplicateIgnored).toMatch(/duplicate of #1, which is not one of the earlier opportunities it was shown/);
  });

  it("shows Verify only earlier opportunities that share telling words, closest first", async () => {
    const { db, opp } = await scouted({}, earlier);
    expect(similarLines(db, opp(D).id)).toBe("  - id 1: Lingua — layout-keeping rulebook translation for tabletop publishers — Translates a board-game rulebook and keeps its layout.");
    expect(similarLines(db, opp(A).id)).toBe("  (none: this is the first)");
  });
});

describe("the score bar", () => {
  it("kills a weak opportunity below the bar as a judgment you can revive", async () => {
    const { db, opp } = await scouted();
    const d = opp(D);
    expect(d.state).toBe("KILLED");
    expect(transitionsFor(db, d.id).at(-1)).toMatchObject({ toState: "KILLED", actorType: "agent", actor: "fake-b/fake-model-b" });
    const bar = (d.verification as { scoreBar: { score: number; pass: boolean; changes: Array<{ counted: boolean }> } }).scoreBar;
    expect(bar).toMatchObject({ score: 2.7, pass: false });
    expect(bar.changes.every((c) => c.counted)).toBe(true);
    expect(d.verifiedScores).toMatchObject({ competition_gap: 1, why_now_strength: 2 });
    expect(reviveOpportunity(db, d.id, "LayoutLingo mangles card layouts; I tried it")).toEqual({ to: "DISCOVERED" });
    expect(awaitsVerifyDecision(db, d.id)).toBe(true);
    expect(scoreBarPreview(db, d.id)).toBeNull(); // you revived it: the bar doesn't get a second say
  });

  it("ignores score changes the verifier gave no reason for", async () => {
    const holds = { holds: true, note: "The term glossary turns out to be the one thing nobody offers." };
    const { opp } = await scouted({ recordingsDir: recordingsWith({ [D]: (o) => ({ ...o, score_changes: [], wedge_check: holds }) }) });
    expect(opp(D)).toMatchObject({ state: "VERIFIED", overallScore: 4 }); // Scout's scores stand
    expect(opp(D).verifiedScores).toMatchObject({ competition_gap: 4 });
  });

  it("is a setting", async () => {
    const { db, opp } = await scouted({}, (db) => setSetting(db, "verifyBar", 4.5));
    expect(opp(A).state).toBe("KILLED");
    expect(transitionsFor(db, opp(A).id).at(-1)!.reason).toMatch(/^Below the bar: 4\.0 after Verify \(needs 4\.5\)/);
  });

  it("decides an opportunity judged borderline before the bar existed, from its stored scores", async () => {
    const { db, opp } = await scouted();
    const legacy = (title: string, scores: Record<string, number>) => {
      const o = opp(title);
      const v: Record<string, unknown> = { ...(o.verification as Record<string, unknown>), verdict: "borderline", corrected_scores: scores };
      delete v.scoreBar;
      delete v.score_changes;
      db.update(schema.opportunities).set({ state: "DISCOVERED", verification: v, killReason: null }).where(eq(schema.opportunities.id, o.id)).run();
      return o.id;
    };
    const weak = legacy(D, { demand_visibility: 2, structural_reason: 3, why_now_strength: 2, competition_gap: 1, solo_feasibility: 3, obviousness_penalty: 3 });
    expect(scoreBarPreview(db, weak)).toMatchObject({ score: 2.3, pass: false });
    expect(applyScoreBar(db, weak)).toMatchObject({ to: "KILLED", score: 2.3 });
    expect(transitionsFor(db, weak).at(-1)).toMatchObject({ actorType: "human", reason: expect.stringMatching(/^Below the bar: 2\.3 after Verify \(needs 3\.0\)\. .*\(score bar applied to an earlier Verify\)$/) });
    expect(reviveOpportunity(db, weak, "worth a test anyway")).toEqual({ to: "DISCOVERED" });

    const strong = legacy(A, opp(A).verifiedScores as Record<string, number>);
    expect(applyScoreBar(db, strong)).toMatchObject({ to: "VERIFIED", score: 4 });
    expect(transitionsFor(db, strong).at(-1)).toMatchObject({ actorType: "human", reason: "Score bar applied to an earlier Verify: 4.0 (bar 3.0)" });
    expect(() => applyScoreBar(db, strong)).toThrow(/only an opportunity Verify called borderline/);
  });
});

describe("your calls", () => {
  it("marks a your-call opportunity verified with your reason (and chains Concept when that's on)", async () => {
    const { db, opp } = await scouted({ recordingsDir: unprovableA() }, (db) => setSetting(db, "autoChain", { pitch: "judged", verifyToConcept: true, conceptToAssets: true, video: false }));
    const a = opp(A);
    expect(a.state).toBe("DISCOVERED");
    expect(() => markVerified(db, a.id, " ")).toThrow(/reason is required/);
    const res = markVerified(db, a.id, "Churches find it on the forum; no outreach needed");
    expect(opp(A).state).toBe("VERIFIED");
    expect(transitionsFor(db, a.id).at(-1)).toMatchObject({ toState: "VERIFIED", actorType: "human", reason: "Your call: Churches find it on the forum; no outreach needed" });
    expect(res.conceptJob).toBeUndefined();
  });

  it("refuses to mark verified when the evidence rule fails today", async () => {
    const { db } = await scouted();
    const o = createOpportunity(db, { title: "Undated idea", oneLiner: "x", mechanismFamily: "abandoned_tool", state: "DISCOVERED" }, { actor: { type: "system", name: "t" }, reason: "test" });
    db.update(schema.opportunities).set({ verification: { verdict: "borderline" } }).where(eq(schema.opportunities.id, o.id)).run();
    expect(() => markVerified(db, o.id, "trust me")).toThrow(/evidence rule fails today/);
  });

  it("revives a verifier kill back to where it was, then lets you decide without another reviewer", async () => {
    const { db, scheduler, opp } = await scouted();
    const c = opp(C);
    expect(c.state).toBe("KILLED");
    expect(reviveOpportunity(db, c.id, "That free converter stopped working on macOS 26")).toEqual({ to: "DISCOVERED" });
    expect(opp(C)).toMatchObject({ state: "DISCOVERED", killReason: null });
    expect(awaitsVerifyDecision(db, c.id)).toBe(true);
    expect(() => requestVerify(db, c.id)).toThrow(/retired/);
    expect(awaitsVerifyDecision(db, c.id)).toBe(true);
    // Another stored legacy result can still be read and counted; this never runs an agent.
    const job = await replayLegacyVerify(db, c.id);
    expect(listJobs(db).find((j) => j.id === job.id)!.status).toBe("done");
    expect(opp(C).state).toBe("KILLED");
    // Calibration: the first kill was revived, the second (after the revive) was not.
    const rows = verifyCalibration(db, { verifyCalibration: { window: 20, minSample: 10, maxKillRate: 0.9 } });
    expect(rows.reduce((t, r) => t + r.killed, 0)).toBe(2);
    expect(rows.reduce((t, r) => t + r.revived, 0)).toBe(1);
  });

  it("keeps rule kills final", async () => {
    const { db, opp } = await scouted();
    expect(() => reviveOpportunity(db, opp(B).id, "please")).toThrow(/killed by a rule \(system:evidence-rule\)/);
  });
});

describe("calibration", () => {
  it("counts the verifier's own judgments per harness and model; evidence-rule kills apart", async () => {
    const { db, opp } = await scouted();
    const [row] = verifyCalibration(db, { verifyCalibration: { window: 20, minSample: 10, maxKillRate: 0.9 } });
    expect(row).toMatchObject({ harness: "fake-b", model: "fake-model-b", judged: 3, passed: 1, borderline: 0, killed: 1, belowBar: 1, evidenceKilled: 1, revived: 0, alert: false });
    expect(row!.killRate).toBeCloseTo(2 / 3); // below-the-bar kills count
    reviveOpportunity(db, opp(C).id, "the verifier was wrong");
    reviveOpportunity(db, opp(D).id, "weak, but worth a test");
    expect(verifyCalibration(db, { verifyCalibration: { window: 20, minSample: 10, maxKillRate: 0.9 } })[0]!.revived).toBe(2);
    expect(verifyCalibration(db, { verifyCalibration: { window: 20, minSample: 3, maxKillRate: 0.6 } })[0]!.alert).toBe(true);
  });

  it("notifies you when a harness kills more than the limit", async () => {
    // The alert is computed from finished jobs when a Verify job applies; a re-verify sees A passed, C and D killed.
    const { db, scheduler, opp } = await scouted({}, (db) => setSetting(db, "verifyCalibration", { window: 20, minSample: 3, maxKillRate: 0.5 }));
    reviveOpportunity(db, opp(C).id, "try again");
    await replayLegacyVerify(db, opp(C).id);
    expect(listNotifications(db).some((n) => n.title === "Verify may be too harsh on fake-b · fake-model-b")).toBe(true);
  });
});
