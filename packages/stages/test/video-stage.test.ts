import { statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { requestBacklogVideos, requestScout, requestVideo, videoBacklog } from "../src";
import { currentPitches, currentVideo, eq, getSettings, schema, setSetting, type DB } from "./helpers";
import { pipeline } from "./helpers";

/** The Video stage in the pipeline: every new pitch gets a film, made by an agent and rendered without tokens. */

const runsOf = (db: DB, jobId: number) => db.select().from(schema.runs).where(eq(schema.runs.jobId, jobId)).all();
const videoJobs = (db: DB) => db.select().from(schema.jobs).where(eq(schema.jobs.stage, "video")).all();

describe("video stage", () => {
  it("films every new pitch from its page, read-only and offline, and stores the render", async () => {
    const { db, scheduler } = await pipeline();
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    const pitches = [...currentPitches(db).values()];
    expect(pitches.length).toBeGreaterThanOrEqual(3);
    for (const p of pitches) {
      const v = currentVideo(db, p.id)!;
      expect(v, `pitch #${p.id}`).toBeDefined();
      expect(v.file).toBe(`job-${v.jobId}.mp4`);
      expect(v.durationSec).toBe(35);
      expect(Object.keys(v.files)).toContain("film.js");
      expect((v.meta as { caption: string }).caption).toMatch(/in development/i);
    }
    const job = videoJobs(db)[0]!;
    expect(job.status).toBe("done");
    const run = runsOf(db, job.id)[0]!;
    expect(run.policy).toMatchObject({ web: "none", network: "none" });
    expect((run.policy as { writePaths: string[] }).writePaths).toContain("video/**");
    // The pitch page is there to read, not to change.
    const page = path.join(run.workdir, "page", "index.html");
    expect(statSync(page).mode & 0o222).toBe(0);
    expect(db.select().from(schema.notifications).all().some((n) => n.title === "New pitch videos to watch")).toBe(true);
  }, 60_000);

  it("can be switched off, then made on request: one job per pitch at a time, and a backlog for the rest", async () => {
    const { db, scheduler } = await pipeline();
    setSetting(db, "autoChain", { ...getSettings(db).autoChain, video: false });
    requestScout(db);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(videoJobs(db)).toHaveLength(0);
    const pitches = [...currentPitches(db).values()];
    expect(videoBacklog(db).sort()).toEqual(pitches.map((p) => p.id).sort());

    const first = requestVideo(db, pitches[0]!.id);
    expect(first.created).toBe(true);
    expect(requestVideo(db, pitches[0]!.id)).toMatchObject({ created: false, job: { id: first.job.id } });
    expect(requestBacklogVideos(db)).toHaveLength(pitches.length - 1);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(pitches.every((p) => currentVideo(db, p.id))).toBe(true);
    expect(videoBacklog(db)).toEqual([]);

    // Making another supersedes the old one.
    const old = currentVideo(db, pitches[0]!.id)!;
    requestVideo(db, pitches[0]!.id);
    await scheduler.runUntilIdle({ timeoutMs: 30_000 });
    expect(currentVideo(db, pitches[0]!.id)!.id).not.toBe(old.id);
    expect(db.select().from(schema.videos).where(eq(schema.videos.id, old.id)).get()!.status).toBe("superseded");
  }, 60_000);
});
