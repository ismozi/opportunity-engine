/**
 * Pitch-first review: every idea Verify judged gets the landing page it would have, you decide from that page, and
 * the page you liked becomes the starting point of concept 1 and its test page. Rule kills never get a pitch.
 */
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkDigest,
  conceptsFor,
  getJob,
  getOpportunity,
  getSettings,
  latestPitch,
  lintPageText,
  PagePitchOutputSchema,
  listJobs,
  listOpportunities,
  recordingsDir,
  reviveTarget,
  schema,
  setSetting,
  transitionsFor,
  type DB,
  type PageLanding,
} from "@oe/core";
import {
  assetsStage,
  conceptStage,
  firstLookQueue,
  firstLookStatus,
  goDeeper,
  passOnIdea,
  pitchAfterVerify,
  pitchBacklog,
  renderPitch,
  requestBacklogPitches,
  requestPitch,
  requestScout,
} from "../src";
import { pageFixture, pipeline, type PipelineOptions } from "./helpers";

const A = "Offline chord transposer for volunteer church musicians"; // verified
const D = "Board-game rulebook translator for indie publishers"; // below the bar (judgment kill)
const C = "Palm OS memo exporter for long-time PDA users"; // killed with a quote (judgment kill)
const B = "Accessible PDF form converter for small nonprofits"; // evidence rule (rule kill)
const E = "Weebly site migration assistant"; // kill list (rule kill)

async function scouted(opts: PipelineOptions = {}, before?: (db: DB) => void) {
  const p = await pipeline(opts);
  before?.(p.db);
  requestScout(p.db);
  await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
  const ids = Object.fromEntries(listOpportunities(p.db).map((o) => [o.title, o.id]));
  return { ...p, id: (t: string) => ids[t]!, opp: (t: string) => getOpportunity(p.db, ids[t]!)! };
}

const ctxFor = (db: DB, jobId: number) => ({ db, job: getJob(db, jobId)!, settings: getSettings(db), now: new Date(), today: "2026-10-03" });

describe("pitches after Verify", () => {
  it("writes one for every idea Verify judged, lints it like a test page, and never for rule kills", async () => {
    const { db, opp } = await scouted();
    for (const t of [A, D, C]) {
      const p = latestPitch(db, opp(t).id)!;
      expect(p).toMatchObject({ version: 1, status: "current", decision: null });
      expect(p.lint.errors).toEqual([]);
      expect((p.digest as { signals: unknown[] }).signals.length).toBeGreaterThan(0);
    }
    expect(latestPitch(db, opp(B).id)).toBeUndefined();
    expect(latestPitch(db, opp(E).id)).toBeUndefined();
    // Pitch runs have no web access at all.
    const pitchRuns = db.select().from(schema.runs).all().filter((r) => r.stage === "pitch");
    expect(pitchRuns).toHaveLength(3);
    expect(pitchRuns.every((r) => (r.policy as { web: string; network: string }).web === "none" && (r.policy as { network: string }).network === "none")).toBe(true);
  });

  it("follows the setting: survivors only, or off", async () => {
    expect(pitchAfterVerify("passed", "survivors")).toBe(true);
    expect(pitchAfterVerify("borderline", "survivors")).toBe(true);
    expect(pitchAfterVerify("below_bar", "survivors")).toBe(false);
    expect(pitchAfterVerify("killed", "judged")).toBe(true);
    expect(pitchAfterVerify("evidence_killed", "judged")).toBe(false);
    expect(pitchAfterVerify("passed", "off")).toBe(false);

    const { db, opp } = await scouted({}, (db) => setSetting(db, "autoChain", { ...getSettings(db).autoChain, pitch: "survivors" }));
    expect(latestPitch(db, opp(A).id)).toBeDefined();
    expect(latestPitch(db, opp(D).id)).toBeUndefined();
    expect(latestPitch(db, opp(C).id)).toBeUndefined();
  });

  it("drops digest signals that cite anything but the idea's sources", () => {
    const digest = { tldr: "x", why_now: "y", catch: "z", signals: [{ text: "real", source_url: "https://a.example.com/t" }, { text: "made up", source_url: "https://invented.example.com/" }] };
    const out = checkDigest(digest, ["https://a.example.com/t/"]);
    expect(out.digest.signals.map((s) => s.text)).toEqual(["real"]);
    expect(out.warnings).toEqual(["digest: dropped a signal citing https://invented.example.com/, which is not one of this idea's sources"]);
  });

  it("keeps the agent's page with its check report, holds it to the same honesty rules, and previews it like a test page", async () => {
    const { db, opp } = await scouted();
    const p = latestPitch(db, opp(A).id)!;
    const landing = p.landing as unknown as PageLanding;
    expect(Object.keys(p.site!)).toEqual(expect.arrayContaining(["index.html", "stand.css", "transpose.js"]));
    expect((p.checks as { errors: string[] }).errors).toEqual([]);
    expect(lintPageText("Trusted by 2,000+ musicians. Download now.", landing, []).errors.length).toBeGreaterThan(0);
    const files = renderPitch(db, p.id)!;
    expect(files["index.html"]).toBe(p.site!["index.html"]);
    expect(String(files["oe/oe.js"])).toContain('"preview":true');
    expect(String(files["index.html"])).toContain("This is a concept test. The product is not built yet.");
  });
});

describe("your first look", () => {
  it("queues pitches: Verify's survivors first, then its kills by score; rule kills are final", async () => {
    const { db, opp } = await scouted();
    expect(opp(C).overallScore!).toBeGreaterThan(opp(D).overallScore!);
    expect(firstLookQueue(db).map((i) => [i.opp.title, i.status])).toEqual([
      [A, "verified"],
      [C, "killed"],
      [D, "killed"],
    ]);
    expect(firstLookStatus(db, opp(B))).toBe("final");
    expect(() => requestPitch(db, opp(B).id)).toThrow(/a rule killed it/);
  });

  it("Go deeper on a verified idea starts Concept, whose first concept and its test page grow from the pitch", async () => {
    const { db, scheduler, opp } = await scouted();
    const pitch = latestPitch(db, opp(A).id)!;
    const { conceptJob } = goDeeper(db, opp(A).id, "");
    expect(latestPitch(db, opp(A).id)).toMatchObject({ decision: "interested" });
    expect(firstLookQueue(db).some((i) => i.opp.title === A)).toBe(false);

    // The Concept prompt carries the pitch, and asks for it as concept 1.
    const vars = conceptStage.promptVars(ctxFor(db, conceptJob));
    expect(vars.pitch_section).toContain("asked to go deeper");
    expect(vars.pitch_section).toContain((pitch.landing as { product_name: string }).product_name);

    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const [capo] = conceptsFor(db, opp(A).id);
    expect(capo).toMatchObject({ name: "Capo Sheet", pitchId: pitch.id });
    expect(opp(A).state).toBe("ASSETS_READY");

    // Assets for concept 1 starts from the page you liked; any other concept starts fresh.
    const assetsJob = (conceptId: number) => listJobs(db, {}).find((j) => j.stage === "assets" && Number(j.payload?.conceptId) === conceptId)!;
    const capoSection = assetsStage.promptVars(ctxFor(db, assetsJob(capo!.id).id)).pitch_page;
    expect(capoSection).toContain("The page the developer liked");
    expect(capoSection).toContain("Its files are already in `site/`");
    // Its run started from the pitch's files in site/.
    const run = db.select().from(schema.runs).all().find((r) => r.jobId === assetsJob(capo!.id).id)!;
    expect(readFileSync(path.join(run.workdir, "site", "transpose.js"), "utf8")).toBe(pitch.site!["transpose.js"]);

    goDeeper(db, opp(D).id, "LayoutLingo can't handle card-heavy rulebooks");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const [first, second] = conceptsFor(db, opp(D).id);
    expect(first!.pitchId).toBe(latestPitch(db, opp(D).id)!.id);
    expect(second!.pitchId).toBeNull();
    expect(assetsStage.promptVars(ctxFor(db, assetsJob(second!.id).id)).pitch_page).toBe("");
  });

  it("Go deeper on an idea Verify killed needs your reason, revives it and re-checks the evidence rule", async () => {
    const { db, opp } = await scouted();
    expect(() => goDeeper(db, opp(D).id, "  ")).toThrow(/say what it missed/);
    goDeeper(db, opp(D).id, "LayoutLingo can't handle card-heavy rulebooks");
    expect(opp(D).state).toBe("VERIFIED");
    const t = transitionsFor(db, opp(D).id).slice(-2);
    expect(t.map((x) => [x.fromState, x.toState, x.actor])).toEqual([
      ["KILLED", "DISCOVERED", "me"],
      ["DISCOVERED", "VERIFIED", "me"],
    ]);
    expect(t[0]!.reason).toBe("Revived from its pitch: LayoutLingo can't handle card-heavy rulebooks");
    expect(listJobs(db, { statuses: ["queued"] }).some((j) => j.stage === "concept" && j.opportunityId === opp(D).id)).toBe(true);
    expect(() => goDeeper(db, opp(B).id, "please")).toThrow(/rule killed it/);
  });

  it("Not for me kills with your reason (revivable), or agrees with Verify's kill without a new transition", async () => {
    const { db, opp } = await scouted();
    expect(passOnIdea(db, opp(A).id, "volunteers won't pay")).toEqual({ killed: true });
    expect(opp(A)).toMatchObject({ state: "KILLED", killReason: "Not for me, from its pitch: volunteers won't pay" });
    expect(reviveTarget(db, opp(A).id)).toMatchObject({ ok: true, to: "VERIFIED" });
    const before = transitionsFor(db, opp(C).id).length;
    expect(passOnIdea(db, opp(C).id, "")).toEqual({ killed: false });
    expect(transitionsFor(db, opp(C).id)).toHaveLength(before);
    expect(latestPitch(db, opp(C).id)).toMatchObject({ decision: "passed" });
    expect(firstLookQueue(db).map((i) => i.opp.title)).toEqual([D]);
    // You changed your mind: going deeper on what you passed revives it straight to where it was.
    goDeeper(db, opp(A).id, "a church musician asked me for exactly this");
    expect(opp(A).state).toBe("VERIFIED");
  });

  it("offers pitches for ideas judged before pitches existed, once", async () => {
    const { db, scheduler, opp } = await scouted({}, (db) => setSetting(db, "autoChain", { ...getSettings(db).autoChain, pitch: "off" }));
    expect(db.select().from(schema.pitches).all()).toHaveLength(0);
    expect(pitchBacklog(db).map((o) => o.title).sort()).toEqual([A, C, D].sort());
    expect(requestBacklogPitches(db)).toHaveLength(3);
    expect(pitchBacklog(db)).toEqual([]);
    expect(requestBacklogPitches(db)).toEqual([]);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(firstLookQueue(db)).toHaveLength(3);
    // Asking again writes a new version; the old one is superseded.
    requestPitch(db, opp(A).id);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(latestPitch(db, opp(A).id)).toMatchObject({ version: 2, status: "current" });
    expect(db.select().from(schema.pitches).all().filter((p) => p.opportunityId === opp(A).id && p.status === "superseded")).toHaveLength(1);
  });
});

describe("pitch recordings", () => {
  it("every demo pitch validates, and its page is one of the sample pages", async () => {
    const rec = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-pitch.json"), "utf8")) as { outputsByKey: Record<string, unknown>; siteDirByKey: Record<string, string> };
    for (const [key, out] of Object.entries(rec.outputsByKey)) {
      const parsed = PagePitchOutputSchema.parse(out);
      const name = rec.siteDirByKey[key]!.split("/")[2]!;
      expect(pageFixture(name).landing, key).toEqual(parsed.landing);
    }
  });

  it("a pitch with an invented source keeps the page and drops that signal", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
    for (const f of readdirSync(recordingsDir()).filter((x) => x.endsWith(".json"))) copyFileSync(path.join(recordingsDir(), f), path.join(dir, f));
    const rec = JSON.parse(readFileSync(path.join(dir, "demo-pitch.json"), "utf8"));
    rec.outputsByKey[A].digest.signals.push({ text: "invented", source_url: "https://nowhere.example.com/thread" });
    writeFileSync(path.join(dir, "demo-pitch.json"), JSON.stringify(rec));
    const { db, opp } = await scouted({ recordingsDir: dir });
    const p = latestPitch(db, opp(A).id)!;
    expect((p.digest as { signals: Array<{ text: string }> }).signals.map((s) => s.text)).not.toContain("invented");
    expect(p.lint.warnings.some((w) => w.includes("nowhere.example.com"))).toBe(true);
  });
});
