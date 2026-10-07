import { and, currentPitches, currentVideos, enqueueJob, eq, getPitch, getSettings, inArray, nowIso, schema, systemEvent, type Job, type Tx } from "@oe/core";

/**
 * Pitch videos: a Video job per pitch, queued right after the pitch is written (`settings.autoChain.video`) or on
 * request ("Make the video" / "Make another"). One active job per pitch.
 */

const ACTIVE = ["queued", "running", "blocked_no_harness", "paused"];

export function activeVideoJob(db: Tx, pitchId: number): Job | undefined {
  return db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.stage, "video"), inArray(schema.jobs.status, ACTIVE)))
    .all()
    .find((j) => Number(j.payload?.pitchId) === pitchId);
}

/** Queues a video for a pitch (or returns the one already queued). `key` makes the auto-chained request idempotent. */
export function requestVideo(db: Tx, pitchId: number, key: string = nowIso()): { job: Job; created: boolean } {
  const pitch = getPitch(db, pitchId);
  if (!pitch) throw new Error(`pitch ${pitchId} not found`);
  if (pitch.status !== "current") throw new Error("That pitch was replaced by a newer one: make the video from the current pitch.");
  const existing = activeVideoJob(db, pitchId);
  if (existing) return { job: existing, created: false };
  const res = enqueueJob(db, {
    stage: "video",
    idempotencyKey: `video:pitch:${pitchId}:${key}`,
    opportunityId: pitch.opportunityId,
    payload: { pitchId },
    priority: 0,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  if (res.created) systemEvent(db, res.job.id, `Video requested for pitch #${pitchId} (opportunity #${pitch.opportunityId}).`);
  return res;
}

/** Current pitches with no current video and no video job on the way. */
export function videoBacklog(db: Tx): number[] {
  const videos = currentVideos(db);
  return [...currentPitches(db).values()].filter((p) => !videos.has(p.id) && !activeVideoJob(db, p.id)).map((p) => p.id);
}

export function requestBacklogVideos(db: Tx): number[] {
  return db.transaction((tx) => videoBacklog(tx).map((id) => requestVideo(tx, id).job.id));
}
