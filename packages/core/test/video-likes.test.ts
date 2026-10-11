import { describe, expect, it } from "vitest";
import { makeCandidate } from "../src/testing";
import { createOpportunity, createVideo, currentVideo, enqueueJob, likeVideo, openTestDb, pitchVideos, videoBriefKey, type DB, type VideoOutput } from "../src";

const actor = { actor: { type: "system" as const, name: "t" }, reason: "t" };

function setup() {
  const db = openTestDb();
  const c = makeCandidate("Chord charts");
  const opp = createOpportunity(db, { title: c.title, oneLiner: c.one_liner, mechanismFamily: c.mechanism_family, state: "VERIFIED", candidate: c as unknown as Record<string, unknown> }, actor).id;
  const job = (key: string, payload: Record<string, unknown>) => enqueueJob(db, { stage: "video", idempotencyKey: key, opportunityId: opp, payload }).job.id;
  const film = (jobId: number) => createVideo(db, { opportunityId: opp, pitchId: 1, output: {} as VideoOutput, files: {}, report: {}, file: `job-${jobId}.mp4`, durationSec: 18, jobId });
  return { db, job, film };
}
const status = (db: DB) => pitchVideos(db, 1).map((v) => [v.id, v.status, !!v.likedAt]);

describe("liked versions", () => {
  it("one per brief: liking another moves it, and the liked one is the one shown first", () => {
    const { db, job, film } = setup();
    const a = film(job("a", { pitchId: 1, briefJobId: 10 }));
    const b = film(job("b", { pitchId: 1, briefJobId: 10, ab: "opus-low" }));
    const edit = film(job("e", { pitchId: 1, sourceVideoId: a.id }));
    expect(videoBriefKey(db, edit)).toBe("brief:10");
    expect(currentVideo(db, 1)?.id).toBe(edit.id);

    likeVideo(db, a.id, true);
    expect(currentVideo(db, 1)?.id).toBe(a.id);
    likeVideo(db, b.id, true);
    expect(status(db)).toEqual([
      [edit.id, "superseded", false],
      [b.id, "current", true],
      [a.id, "superseded", false],
    ]);
    // Unliking keeps it shown; nothing is liked.
    likeVideo(db, b.id, false);
    expect(currentVideo(db, 1)?.id).toBe(b.id);
    expect(pitchVideos(db, 1).some((v) => v.likedAt)).toBe(false);
  });

  it("a new version of a liked brief doesn't push the liked one aside; a new brief starts on its own film", () => {
    const { db, job, film } = setup();
    const a = film(job("a", { pitchId: 1, briefJobId: 10 }));
    likeVideo(db, a.id, true);
    const b = film(job("b", { pitchId: 1, briefJobId: 10 }));
    expect(b.status).toBe("superseded");
    expect(currentVideo(db, 1)?.id).toBe(a.id);
    const other = film(job("c", { pitchId: 1, briefJobId: 20 }));
    expect(currentVideo(db, 1)?.id).toBe(other.id);
    expect(pitchVideos(db, 1).find((v) => v.id === a.id)?.likedAt).toBeTruthy();
  });
});
