import { describe, expect, it } from "vitest";
import { cancelJob, currentOpportunityVideo, eq, getJob, listOpportunities, opportunityVideos, schema } from "@oe/core";
import { filmJobObsolete, requestScout, requestVideoEdit, rerunFilm, savedBrief } from "../src";
import { pipeline } from "./helpers";

async function setup() {
  const p = await pipeline({ filmBrief: true });
  requestScout(p.db); await p.scheduler.runUntilIdle({ timeoutMs: 20000 });
  const opp = listOpportunities(p.db).find((o) => o.state === "VERIFIED")!;
  const video = currentOpportunityVideo(p.db, opp.id)!;
  return { ...p, opp, video };
}

it("rebuilds the selected brief without another brief run and keeps every version", async () => {
  const { db, scheduler, opp, video } = await setup();
  const originalBrief = savedBrief(db, video.jobId)!;
  const { job } = rerunFilm(db, video.id, "build");
  expect(job.stage).toBe("video");
  expect(job.payload).toMatchObject(originalBrief);
  expect(rerunFilm(db, video.id, "film")).toMatchObject({ created: false, job: { id: job.id } });
  expect(() => requestVideoEdit(db, { videoId: video.id, notes: [{ at_sec: 2, comment: "Edit" }] })).toThrow(/already active/);
  await scheduler.runUntilIdle({ timeoutMs: 20000 });
  expect(opportunityVideos(db, opp.id)).toHaveLength(2);
  expect(db.select().from(schema.jobs).where(eq(schema.jobs.stage, "film_brief")).all()).toHaveLength(1);
  // Select the older version: rebuild still uses its own brief, not whichever video is current.
  const older = rerunFilm(db, video.id, "build").job;
  expect(older.payload).toMatchObject(originalBrief);
  cancelJob(db, older.id);
  const fresh = rerunFilm(db, video.id, "film").job;
  expect(fresh.stage).toBe("film_brief");
  expect(fresh.payload).not.toHaveProperty("brief");
  await scheduler.runUntilIdle({ timeoutMs: 20000 });
  expect(db.select().from(schema.jobs).where(eq(schema.jobs.stage, "film_brief")).all()).toHaveLength(2);
  expect(opportunityVideos(db, opp.id)).toHaveLength(3);
});

it("edits a selected older version before any page exists, using the same source brief", async () => {
  const { db, scheduler, opp, video } = await setup();
  rerunFilm(db, video.id, "build"); await scheduler.runUntilIdle({ timeoutMs: 20000 });
  const { job } = requestVideoEdit(db, { videoId: video.id, notes: [{ at_sec: 2.375, comment: "Give this word more space" }] });
  expect(job.payload).toMatchObject({ sourceVideoId: video.id, notes: [{ at_sec: 2.375 }], expectedVideoId: currentOpportunityVideo(db, opp.id)?.id });
  expect(job.payload?.pitchId).toBeUndefined();
  await scheduler.runUntilIdle({ timeoutMs: 20000 });
  expect(getJob(db, job.id)).toMatchObject({ status: "done", result: { sourceVideoId: video.id } });
  const edited = currentOpportunityVideo(db, opp.id)!;
  expect(savedBrief(db, edited.jobId)?.brief).toEqual(savedBrief(db, video.jobId)?.brief);
  expect(db.select().from(schema.pitches).all()).toEqual([]);
});

it("rejects a stale result after another version becomes current", async () => {
  const { db, video } = await setup();
  const job = rerunFilm(db, video.id, "build").job;
  db.update(schema.videos).set({ status: "superseded" }).where(eq(schema.videos.id, video.id)).run();
  expect(filmJobObsolete(db, job)).toBe(true);
});
