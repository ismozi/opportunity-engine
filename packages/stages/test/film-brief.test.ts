import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FilmBriefSchema, VideoOutputSchema, recordingsDir, updateHarnessSettings } from "@oe/core";
import { activeFilmJob, briefOf, filmBriefStage, requestFilm, videoStage } from "../src";
import type { StageContext } from "../src/types";
import { listOpportunities, currentOpportunityVideo, eq, getSettings, pipeline, quickRenderVideo, schema, setSetting, type DB } from "./helpers";
import { requestScout } from "../src";

/** The Film brief: a director finds the film in its own run (its own model), then the Video job builds that film. */

const jobsOf = (db: DB, stage: string) => db.select().from(schema.jobs).where(eq(schema.jobs.stage, stage)).all();
const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).all();
const demoBrief = () => FilmBriefSchema.parse(JSON.parse(readFileSync(path.join(recordingsDir(), "demo-film-brief.json"), "utf8")).output);

describe("film brief", () => {
  it("finds every new pitch's film in its own run, then the Video job builds that film from it", async () => {
    const { db, scheduler } = await pipeline({ filmBrief: true });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitches = listOpportunities(db).filter((o) => o.state === "VERIFIED");
    expect(pitches).toHaveLength(1);
    const briefs = jobsOf(db, "film_brief");
    const builds = jobsOf(db, "video");
    expect(briefs).toHaveLength(pitches.length);
    expect(builds).toHaveLength(pitches.length);
    for (const p of pitches) expect(currentOpportunityVideo(db, p.id), `pitch #${p.id}`).toBeDefined();

    const brief = briefs[0]!;
    expect(brief.status).toBe("done");
    const build = builds.find((j) => j.payload?.briefJobId === brief.id)!;
    expect(build.payload).toMatchObject({ brief: { form: "ink-doodle" } });
    expect(brief.result).toMatchObject({ videoJobId: build.id, form: "ink-doodle" });

    // The brief's run: its own prompt, no studio, no shell, no web; the product card to read, not to change (never the page's files).
    const [briefRun] = runsOf(db, brief.id);
    expect(briefRun!.promptVersion.split("@")[0]).toBe("film-brief");
    expect(briefRun!.policy).toMatchObject({ web: "none", network: "none", shell: false, writePaths: ["output.json"] });
    expect(statSync(path.join(briefRun!.workdir, "product.json")).mode & 0o222).toBe(0);
    expect(existsSync(path.join(briefRun!.workdir, "page"))).toBe(false);

    // The build's run: the video prompt with the brief as its goal, and the brief in plan/, read-only.
    const [buildRun] = runsOf(db, build.id);
    expect(buildRun!.promptVersion.split("@")[0]).toBe("video");
    const file = path.join(buildRun!.workdir, "plan", "brief.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ form: "ink-doodle", formal_rule: expect.any(String) });
    expect(statSync(file).mode & 0o222).toBe(0);
  }, 60_000);

  it("runs the brief and the build on the models chosen for each stage", async () => {
    const { db, scheduler } = await pipeline({ filmBrief: true });
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    for (const id of ["fake", "fake-b"]) {
      updateHarnessSettings(db, id, { stageModels: { film_brief: { model: "strong-model" }, video: { model: "cheap-model" } } });
    }
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = listOpportunities(db).filter((o) => o.state === "VERIFIED")[0]!;
    const { job } = requestFilm(db, pitch.id);
    expect(job.stage).toBe("film_brief");
    // One job on a pitch's film at a time: asking again while the brief is written returns it.
    expect(activeFilmJob(db, pitch.id)?.id).toBe(job.id);
    expect(requestFilm(db, pitch.id)).toMatchObject({ created: false, job: { id: job.id } });
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const build = jobsOf(db, "video").find((j) => j.payload?.briefJobId === job.id)!;
    expect(build.status).toBe("done");
    expect(runsOf(db, job.id).map((r) => r.model)).toEqual(["strong-model"]);
    expect(runsOf(db, build.id).map((r) => r.model)).toEqual(["cheap-model"]);
    expect(activeFilmJob(db, pitch.id)).toBeUndefined();
  }, 60_000);

  it("queues the build directly when the brief is switched off", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = listOpportunities(db).filter((o) => o.state === "VERIFIED")[0]!;
    expect(requestFilm(db, pitch.id).job.stage).toBe("video");
  }, 60_000);

  it("gives the build the brief instead of the forms to choose from, and warns when it changes the form unsaid", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitch = listOpportunities(db).filter((o) => o.state === "VERIFIED")[0]!;
    const brief = { ...demoBrief(), form: "paper-theatre" };
    const ctx = { db, job: { id: 998, stage: "video", opportunityId: pitch.id, payload: { brief } }, settings: getSettings(db), now: new Date(), today: "2026-10-10", renderVideo: quickRenderVideo } as unknown as StageContext;
    expect(briefOf(ctx.job)?.form).toBe("paper-theatre");
    const vars = videoStage.promptVars(ctx);
    expect(vars.direction).toContain("The film has been found");
    expect(vars.direction).toContain('"formal_rule"');
    expect(vars.direction).toContain("(`paper-theatre`)");
    expect(vars.direction).not.toContain("Dealt for this film");

    const sample = JSON.parse(readFileSync(path.join(recordingsDir(), "..", "video", "capo-sheet", "output.json"), "utf8"));
    const files = { "index.html": "<p>x</p>" };
    const unsaid = await videoStage.validate!(ctx, VideoOutputSchema.parse(sample), { files });
    expect(unsaid.warnings.join("\n")).toMatch(/form "ink-doodle" isn't the brief's \("paper-theatre"\) and brief.departures doesn't say why/);
    const said = await videoStage.validate!(ctx, VideoOutputSchema.parse({ ...sample, brief: { ...sample.brief, departures: "Paper theatre needed cutouts the budget couldn't cover." } }), { files });
    expect(said.warnings.join("\n")).not.toMatch(/isn't the brief's/);

    // Without a brief, the build finds the film itself from the dealt hand.
    const own = videoStage.promptVars({ ...ctx, job: { ...ctx.job, opportunityId: pitch.id, payload: {} } } as unknown as StageContext);
    expect(own.direction).toContain("Dealt for this film: **");
  }, 60_000);

  it("checks the brief: a beat after the end is an error, an unknown or mismatched form a warning", async () => {
    const ctx = {} as StageContext;
    const brief = demoBrief();
    expect((await filmBriefStage.validate!(ctx, brief, {})).errors).toEqual([]);
    const late = await filmBriefStage.validate!(ctx, { ...brief, beats: [...brief.beats, { at_sec: 30, scene: "x", sound: "y" }] }, {});
    expect(late.errors.join("\n")).toMatch(/the last beat starts at 30 s, at or after the film's end \(24 s\)/);
    const odd = await filmBriefStage.validate!(ctx, { ...brief, form: "slideshow" }, {});
    expect(odd.warnings.join("\n")).toMatch(/form "slideshow" is neither a listed form/);
    expect(odd.warnings.join("\n")).toMatch(/isn't the chosen concept's \("ink-doodle"\)/);
  });

  it("lints only what the brief wrote, never the product card's research text", async () => {
    const { db, scheduler } = await pipeline({ filmBrief: true });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const job = jobsOf(db, "film_brief")[0]!;
    // A real promise (job #378): "available now" is about a library book, not the product.
    const promise = "Push alerts when a title becomes available now at any card you hold.";
    db.update(schema.jobs).set({ payload: { ...job.payload, productCard: { ...(job.payload?.productCard as object), promise } } }).where(eq(schema.jobs.id, job.id)).run();
    const ctx = { db, job, settings: getSettings(db) } as unknown as StageContext;
    const brief = demoBrief();
    expect((await filmBriefStage.validate!(ctx, { ...brief, product_name: "HoldScout" }, {})).errors).toEqual([]);
  }, 60_000);
});
