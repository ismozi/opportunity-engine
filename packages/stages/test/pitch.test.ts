/** Reels-first acceptance: Verify → film → human validation → checked Pitch → Concept → Assets. */
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkDigest, conceptsFor, createVideo, currentOpportunityVideo, getJob, getOpportunity, getSettings, ideaReview, latestPitch, listJobs, listOpportunities, recordingsDir, reviveTarget, schema, setSetting, sourcesFor, transitionsFor, type VideoOutput } from "@oe/core";
import { assetsStage, cannotPitch, conceptStage, firstLookStatus, passOnIdea, pitchBacklog, pitchStage, reelReviewQueue, renderPitch, requestBacklogPitches, requestConcept, requestPitch, requestScout, validateIdea, videoStage } from "../src";
import { pipeline } from "./helpers";

const A = "Offline chord transposer for volunteer church musicians";
const D = "Board-game rulebook translator for indie publishers";
const B = "Accessible PDF form converter for small nonprofits";
async function scouted() {
  const p = await pipeline({ filmBrief: true });
  requestScout(p.db);
  await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
  const opp = (title = A) => listOpportunities(p.db).find((o) => o.title === title)!;
  const video = () => currentOpportunityVideo(p.db, opp().id)!;
  return { ...p, opp, video };
}
const ctxFor = (db: Awaited<ReturnType<typeof pipeline>>["db"], jobId: number) => ({ db, job: getJob(db, jobId)!, settings: getSettings(db), now: new Date(), today: "2026-10-11" });

describe("Reels-first pipeline", () => {
  it("films only Verify passes and makes no Pitch or Concept before validation, even with old auto-chain settings", async () => {
    const { db, scheduler } = await pipeline({ filmBrief: true });
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, pitch: "judged", verifyToConcept: true });
    requestScout(db); await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(listJobs(db, {}).filter((j) => j.stage === "pitch" || j.stage === "concept")).toEqual([]);
    expect(listJobs(db, {}).filter((j) => j.stage === "film_brief")).toHaveLength(1);
    expect(listJobs(db, {}).filter((j) => j.stage === "video")).toHaveLength(1);
    expect(db.select().from(schema.videos).all()[0]).toMatchObject({ pitchId: null, status: "current" });
    expect(db.select().from(schema.pitches).all()).toEqual([]);
    expect(reelReviewQueue(db).map((i) => i.opp.title)).toEqual([A]);
  });

  it("validation makes one checked, sandboxed preview page, then Concept and Assets grow from it", async () => {
    const { db, scheduler, opp, video } = await scouted();
    const decision = validateIdea(db, video().id, "Worth testing");
    expect(decision.pitchJob).toBeTypeOf("number");
    expect(decision.conceptJob).toBeUndefined();
    expect(ideaReview(db, opp().id)).toMatchObject({ decision: "validated", videoId: video().id, note: "Worth testing" });
    expect(validateIdea(db, video().id, "double click").pitchJob).toBe(decision.pitchJob);
    expect(reelReviewQueue(db)).toEqual([]);
    expect(listJobs(db, {}).filter((j) => j.stage === "concept")).toEqual([]);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const pitch = latestPitch(db, opp().id)!;
    expect(pitch).toMatchObject({ version: 1, status: "current", decision: "interested", lint: { errors: [] } });
    expect(pitch.checks).toMatchObject({ errors: [] });
    expect(pitch.site?.["index.html"]).toContain("In development. Coming soon.");
    expect(renderPitch(db, pitch.id)?.["index.html"]).toBe(pitch.site?.["index.html"]);
    expect(String(renderPitch(db, pitch.id)?.["oe/oe.js"])).toContain('"preview":true');
    const concepts = conceptsFor(db, opp().id);
    expect(concepts[0]).toMatchObject({ name: "Capo Sheet", pitchId: pitch.id });
    expect(getOpportunity(db, opp().id)?.state).toBe("ASSETS_READY");
    const conceptJob = listJobs(db, {}).find((j) => j.stage === "concept")!;
    expect(conceptStage.promptVars(ctxFor(db, conceptJob.id)).pitch_section).toContain("Capo Sheet");
    const assetJob = listJobs(db, {}).find((j) => j.stage === "assets" && j.payload?.conceptId === concepts[0]!.id)!;
    expect(assetsStage.promptVars(ctxFor(db, assetJob.id)).pitch_page).toContain("Its files are already in `site/`");
    expect(listJobs(db, {}).filter((j) => j.stage === "video")).toHaveLength(1); // no second film after Pitch
    const run = db.select().from(schema.runs).all().find((r) => r.stage === "pitch")!;
    expect(run.policy).toMatchObject({ web: "none", network: "none" });
  });

  it("passing kills with a human reason, is revivable, and never queues a page or changes taste", async () => {
    const { db, scheduler, opp } = await scouted();
    passOnIdea(db, opp().id, "Not a product I want to build");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getOpportunity(db, opp().id)?.state).toBe("KILLED");
    expect(ideaReview(db, opp().id)).toMatchObject({ decision: "passed", note: "Not a product I want to build" });
    expect(transitionsFor(db, opp().id).at(-1)).toMatchObject({ actorType: "human", actor: "me", toState: "KILLED" });
    expect(reviveTarget(db, opp().id).ok).toBe(true);
    expect(latestPitch(db, opp().id)).toBeUndefined();
    expect(pitchBacklog(db)).toEqual([]);
    expect(requestBacklogPitches(db)).toEqual([]);
    expect(db.select().from(schema.ideaFeedback).all()).toEqual([]);
  });

  it("rejects direct Pitch and Concept requests until the reel is validated and its page is ready", async () => {
    const { db, opp, video } = await scouted();
    expect(cannotPitch(db, opp())).toMatch(/validate its reel/);
    expect(() => requestPitch(db, opp().id)).toThrow(/validate its reel/);
    expect(() => requestConcept(db, opp().id)).toThrow(/Validate its reel/);
    const output = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-concept.json"), "utf8")).outputsByKey[A];
    const fake = { db, job: { opportunityId: opp().id, id: 999 }, settings: getSettings(db) } as ReturnType<typeof ctxFor>;
    expect(conceptStage.apply(db, fake, output, { runId: 999, harnessId: "fake", model: null })).toMatchObject({ skipped: expect.any(String) });
    validateIdea(db, video().id, "");
    expect(() => requestConcept(db, opp().id)).toThrow(/pitch page must finish/);
  });

  it("rechecks dated evidence at validation, including a Verify pass that aged out", async () => {
    const { db, opp, video } = await scouted();
    expect(() => validateIdea(db, video().id, "", new Date("2027-05-01"))).toThrow(/evidence rule fails today/);
    expect(ideaReview(db, opp().id)).toBeUndefined();
    expect(latestPitch(db, opp().id)).toBeUndefined();
  });

  it("keeps legacy judgment-kill reels revivable only with a reason; rule kills stay final", async () => {
    const { db, opp } = await scouted();
    const old = createVideo(db, { opportunityId: opp(D).id, output: {} as VideoOutput, files: {}, report: {}, file: "job-99.mp4", durationSec: 18 });
    expect(() => validateIdea(db, old.id, "")).toThrow(/say what it missed/);
    validateIdea(db, old.id, "The wedge covers more than the cited competitor");
    expect(getOpportunity(db, opp(D).id)?.state).toBe("VERIFIED");
    expect(transitionsFor(db, opp(D).id).slice(-2).map((t) => t.actorType)).toEqual(["human", "human"]);
    const killed = createVideo(db, { opportunityId: opp(B).id, output: {} as VideoOutput, files: {}, report: {}, file: "job-100.mp4", durationSec: 18 });
    expect(firstLookStatus(db, opp(B))).toBe("final");
    expect(() => validateIdea(db, killed.id, "Please")).toThrow(/rule killed it/);
  });

  it("passing while its page is queued cancels it and prevents a stale page from being stored", async () => {
    const { db, scheduler, opp, video } = await scouted();
    const { pitchJob } = validateIdea(db, video().id, "");
    passOnIdea(db, opp().id, "Changed my mind");
    expect(getJob(db, pitchJob!)?.status).toBe("cancelled");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(latestPitch(db, opp().id)).toBeUndefined();
    const output = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-pitch.json"), "utf8")).outputsByKey[A];
    expect(pitchStage.apply(db, ctxFor(db, pitchJob!), output, { runId: 999, harnessId: "fake", model: null })).toMatchObject({ skipped: expect.any(String) });
    expect(latestPitch(db, opp().id)).toBeUndefined();
  });

  it("has a richer factual product card before any page exists, with no page design in either film run", async () => {
    const { db, opp } = await scouted();
    const runs = db.select().from(schema.runs).all().filter((r) => ["film_brief", "video"].includes(r.stage));
    expect(runs).toHaveLength(2);
    for (const run of runs) {
      const file = path.join(run.workdir, "product.json");
      const card = JSON.parse(readFileSync(file, "utf8"));
      expect(card).toMatchObject({ product_name: expect.any(String), promise: expect.any(String), wedge: opp().candidate?.wedge, evidence: expect.any(Array), review: expect.any(Object) });
      expect(card.evidence.length).toBeGreaterThanOrEqual(2);
      expect(card).not.toHaveProperty("fonts");
      expect(card).not.toHaveProperty("what_the_page_says");
      expect(card).not.toHaveProperty("design");
      expect(statSync(file).mode & 0o222).toBe(0);
      expect(existsSync(path.join(run.workdir, "site"))).toBe(false);
      expect(existsSync(path.join(run.workdir, "page"))).toBe(false);
    }
  });
});

it("drops digest signals citing anything outside the idea's sources", () => {
  const digest = { tldr: "x", why_now: "y", catch: "z", signals: [{ text: "real", source_url: "https://a.example.com/t" }, { text: "made up", source_url: "https://invented.example.com/" }] };
  const out = checkDigest(digest, ["https://a.example.com/t/"]);
  expect(out.digest.signals.map((s) => s.text)).toEqual(["real"]);
  expect(out.warnings).toHaveLength(1);
});
