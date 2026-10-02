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
import { awaitsVerifyDecision, markVerified, requestScout, requestVerify, reviveOpportunity } from "../src";
import { pipeline, type PipelineOptions } from "./helpers";

const A = "Offline chord transposer for volunteer church musicians";
const D = "Board-game rulebook translator for indie publishers";
const B = "Accessible PDF form converter for small nonprofits";
const C = "Palm OS memo exporter for long-time PDA users";

type Out = Record<string, unknown> & { kill_reasons: unknown[]; constraint_check: Record<string, { pass: boolean; note: string }> };

/** A copy of the demo recordings with some verify outputs changed (and optional extra recordings). */
function recordingsWith(change: Record<string, (o: Out) => Out>, extra: Record<string, (verify: Record<string, unknown>) => Record<string, unknown>> = {}): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
  for (const f of readdirSync(recordingsDir())) copyFileSync(path.join(recordingsDir(), f), path.join(dir, f));
  const verify = JSON.parse(readFileSync(path.join(dir, "demo-verify.json"), "utf8")) as { outputsByKey: Record<string, Out> };
  for (const [title, fn] of Object.entries(change)) verify.outputsByKey[title] = fn(structuredClone(verify.outputsByKey[title]!));
  writeFileSync(path.join(dir, "demo-verify.json"), JSON.stringify(verify));
  for (const [name, fn] of Object.entries(extra)) writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(fn(structuredClone(verify) as unknown as Record<string, unknown>)));
  return dir;
}

async function scouted(opts: PipelineOptions = {}, before?: (db: DB) => void) {
  const p = await pipeline(opts);
  before?.(p.db);
  requestScout(p.db);
  await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
  const byTitle = Object.fromEntries(listOpportunities(p.db).map((o) => [o.title, o]));
  return { ...p, opp: (t: string) => getOpportunity(p.db, byTitle[t]!.id)! };
}

describe("kills need quotes that can be pointed at", () => {
  it("turns a kill whose reasons can't be checked into your call, not a kill", async () => {
    const dir = recordingsWith({
      [A]: (o) => ({
        ...o,
        verdict: "kill",
        kill_reasons: [{ criterion: "constraint", constraint: "no_sales", reason: "It needs outreach to churches.", evidence: [{ from: "opportunity", quote: "requires door-to-door sales to churches" }] }],
      }),
    });
    const { db, opp } = await scouted({ recordingsDir: dir });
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
    const dir = recordingsWith({ [A]: (o) => ({ ...o, constraint_check: { ...o.constraint_check, revenue_30d: { pass: false, note: "the audience may be slow to pay" } } }) });
    const { opp } = await scouted({ recordingsDir: dir });
    expect(opp(A).state).toBe("DISCOVERED");
    expect((opp(A).verification as { review: string[] }).review).toEqual([expect.stringMatching(/revenue within 30 days as failing without quoting proof/)]);
  });

  it("asks for one repair when a kill comes with no reasons at all", async () => {
    const dir = recordingsWith(
      {},
      {
        "demo-verify-noreasons": (v) => ({
          ...v,
          outputsByKey: Object.fromEntries(Object.entries(v.outputsByKey as Record<string, Out>).map(([k, o]) => [k, { ...o, verdict: "kill", kill_reasons: [] }])),
        }),
      },
    );
    const recordings = { scout: "demo-scout", verify: ["demo-verify-noreasons", "demo-verify"] };
    const { db, opp } = await scouted({ recordingsDir: dir, recordings: { fake: recordings, "fake-b": recordings } });
    const repairs = db.select().from(schema.runs).where(eq(schema.runs.isRepair, true)).all();
    expect(repairs.length).toBeGreaterThanOrEqual(1);
    expect(repairs.every((r) => r.stage === "verify" && r.status === "ok")).toBe(true);
    expect(opp(A).state).toBe("VERIFIED");
  });
});

describe("your calls", () => {
  it("marks a borderline opportunity verified with your reason (and chains Concept when that's on)", async () => {
    const { db, opp } = await scouted({}, (db) => setSetting(db, "autoChain", { verifyToConcept: true, conceptToAssets: true }));
    const d = opp(D);
    expect(d.state).toBe("DISCOVERED");
    expect(() => markVerified(db, d.id, " ")).toThrow(/reason is required/);
    const res = markVerified(db, d.id, "LayoutLingo breaks card layouts; checked by hand");
    expect(opp(D).state).toBe("VERIFIED");
    expect(transitionsFor(db, d.id).at(-1)).toMatchObject({ toState: "VERIFIED", actorType: "human", reason: "Your call: LayoutLingo breaks card layouts; checked by hand" });
    expect(res.conceptJob).toBeTypeOf("number");
  });

  it("refuses to mark verified when the evidence rule fails today", async () => {
    const { db } = await scouted();
    const o = createOpportunity(db, { title: "Undated idea", oneLiner: "x", mechanismFamily: "abandoned_tool", state: "DISCOVERED" }, { actor: { type: "system", name: "t" }, reason: "test" });
    db.update(schema.opportunities).set({ verification: { verdict: "borderline" } }).where(eq(schema.opportunities.id, o.id)).run();
    expect(() => markVerified(db, o.id, "trust me")).toThrow(/evidence rule fails today/);
  });

  it("revives a verifier kill back to where it was, then lets you verify it or run Verify again", async () => {
    const { db, scheduler, opp } = await scouted();
    const c = opp(C);
    expect(c.state).toBe("KILLED");
    expect(reviveOpportunity(db, c.id, "That free converter stopped working on macOS 26")).toEqual({ to: "DISCOVERED" });
    expect(opp(C)).toMatchObject({ state: "DISCOVERED", killReason: null });
    expect(awaitsVerifyDecision(db, c.id)).toBe(true);
    const { job, created } = requestVerify(db, c.id);
    expect(created).toBe(true);
    expect(awaitsVerifyDecision(db, c.id)).toBe(false); // a Verify job is pending
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(listJobs(db).find((j) => j.id === job.id)!.status).toBe("done");
    expect(opp(C).state).toBe("KILLED"); // same evidence, same verdict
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
    expect(row).toMatchObject({ harness: "fake-b", model: "fake-model-b", judged: 3, passed: 1, borderline: 1, killed: 1, evidenceKilled: 1, revived: 0, alert: false });
    expect(row!.killRate).toBeCloseTo(1 / 3);
    reviveOpportunity(db, opp(C).id, "the verifier was wrong");
    expect(verifyCalibration(db, { verifyCalibration: { window: 20, minSample: 10, maxKillRate: 0.9 } })[0]!.revived).toBe(1);
    expect(verifyCalibration(db, { verifyCalibration: { window: 20, minSample: 3, maxKillRate: 0.3 } })[0]!.alert).toBe(true);
  });

  it("notifies you when a harness kills more than the limit", async () => {
    const { db, scheduler, opp } = await scouted({}, (db) => setSetting(db, "verifyCalibration", { window: 20, minSample: 3, maxKillRate: 0.2 }));
    requestVerify(db, opp(D).id); // the next judgment sees 1 kill in 3
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(listNotifications(db).some((n) => n.title === "Verify may be too harsh on fake-b · fake-model-b")).toBe(true);
  });
});
