import { and, desc, eq, inArray } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { jobs, videos, type Video } from "./db/schema";
import type { PageFiles } from "./schemas/page";
import type { VideoOutput } from "./schemas/video";

/**
 * Videos: a short motion film per pitch, so an idea can be judged (and later promoted) the way its customers would
 * meet it in a feed. One current video per pitch; a remake supersedes it.
 */

export function createVideo(
  tx: Tx,
  input: { opportunityId: number; pitchId?: number | null; output: VideoOutput; files: PageFiles; report: Record<string, unknown>; file: string; poster?: string | null; durationSec: number; jobId?: number | null; runId?: number | null },
): Video {
  // A version you liked stays the one shown first when another is built from the same brief (an edit, an A/B build).
  const key = input.jobId ? briefKeyOfJob(tx, input.jobId) : null;
  const current = currentOpportunityVideo(tx, input.opportunityId);
  const keepLiked = key !== null && !!current?.likedAt && videoBriefKey(tx, current) === key;
  const older = keepLiked
    ? []
    : tx
        .select({ id: videos.id })
        .from(videos)
        .where(and(eq(videos.opportunityId, input.opportunityId), eq(videos.status, "current")))
        .all()
        .map((v) => v.id);
  if (older.length) tx.update(videos).set({ status: "superseded" }).where(inArray(videos.id, older)).run();
  return tx
    .insert(videos)
    .values({
      opportunityId: input.opportunityId,
      pitchId: input.pitchId ?? null,
      jobId: input.jobId ?? null,
      runId: input.runId ?? null,
      meta: input.output as unknown as Record<string, unknown>,
      files: input.files,
      report: input.report,
      file: input.file,
      poster: input.poster ?? null,
      durationSec: input.durationSec,
      status: keepLiked ? "superseded" : "current",
      createdAt: nowIso(),
    })
    .returning()
    .get();
}

export const getVideo = (db: Tx, id: number) => db.select().from(videos).where(eq(videos.id, id)).get();

/** The current video of a pitch, if any. */
export const currentVideo = (db: Tx, pitchId: number): Video | undefined =>
  db.select().from(videos).where(and(eq(videos.pitchId, pitchId), eq(videos.status, "current"))).orderBy(desc(videos.id)).get();

/** Every video of a pitch, newest first (current and superseded): its versions. */
export const pitchVideos = (db: Tx, pitchId: number): Video[] => db.select().from(videos).where(eq(videos.pitchId, pitchId)).orderBy(desc(videos.id)).all();

export const opportunityVideos = (db: Tx, opportunityId: number): Video[] => db.select().from(videos).where(eq(videos.opportunityId, opportunityId)).orderBy(desc(videos.id)).all();
export const currentOpportunityVideo = (db: Tx, opportunityId: number): Video | undefined =>
  db.select().from(videos).where(and(eq(videos.opportunityId, opportunityId), eq(videos.status, "current"))).orderBy(desc(videos.id)).get();
export function currentOpportunityVideos(db: Tx): Map<number, Video> {
  const out = new Map<number, Video>();
  for (const v of db.select().from(videos).where(eq(videos.status, "current")).orderBy(desc(videos.id)).all()) if (!out.has(v.opportunityId)) out.set(v.opportunityId, v);
  return out;
}

/** Makes one of a pitch's videos its current one (the others become superseded). Returns it, or undefined. */
export function makeVideoCurrent(tx: Tx, videoId: number): Video | undefined {
  const video = getVideo(tx, videoId);
  if (!video) return undefined;
  tx.update(videos).set({ status: "superseded" }).where(and(eq(videos.opportunityId, video.opportunityId), eq(videos.status, "current"))).run();
  return tx.update(videos).set({ status: "current" }).where(eq(videos.id, videoId)).returning().get();
}

/**
 * Which brief a video belongs to: `brief:<film brief job id>` for a film built from a Film brief (A/B builds of it
 * too), an edit's source's brief, or `none` for films made without one. Versions of a brief share it.
 */
export function videoBriefKey(db: Tx, video: Pick<Video, "jobId">): string {
  return video.jobId ? briefKeyOfJob(db, video.jobId) : "none";
}

function briefKeyOfJob(db: Tx, jobId: number, depth = 0): string {
  const job = db.select({ payload: jobs.payload }).from(jobs).where(eq(jobs.id, jobId)).get();
  const brief = Number(job?.payload?.briefJobId);
  if (Number.isInteger(brief) && brief > 0) return `brief:${brief}`;
  const source = Number(job?.payload?.sourceVideoId);
  const src = Number.isInteger(source) && depth < 10 ? getVideo(db, source) : undefined;
  return src?.jobId ? briefKeyOfJob(db, src.jobId, depth + 1) : "none";
}

/** The version of a brief you liked, if any. */
export function likedVideo(db: Tx, pitchId: number, briefKey: string): Video | undefined {
  return db
    .select()
    .from(videos)
    .where(eq(videos.pitchId, pitchId))
    .all()
    .find((v) => v.likedAt && videoBriefKey(db, v) === briefKey);
}

/**
 * Likes (or unlikes) one version. One liked version per brief: liking another moves the like. A liked version becomes
 * the pitch's current video (shown first in Reels and on the pitch, and the one Video Editing starts from).
 */
export function likeVideo(tx: Tx, videoId: number, liked: boolean): Video | undefined {
  const video = getVideo(tx, videoId);
  if (!video) return undefined;
  if (!liked) return tx.update(videos).set({ likedAt: null }).where(eq(videos.id, videoId)).returning().get();
  const key = videoBriefKey(tx, video);
  for (const v of opportunityVideos(tx, video.opportunityId)) {
    if (v.id !== videoId && v.likedAt && videoBriefKey(tx, v) === key) tx.update(videos).set({ likedAt: null }).where(eq(videos.id, v.id)).run();
  }
  tx.update(videos).set({ likedAt: nowIso() }).where(eq(videos.id, videoId)).run();
  return makeVideoCurrent(tx, videoId);
}

/** Current videos by pitch id. */
export function currentVideos(db: Tx): Map<number, Video> {
  const out = new Map<number, Video>();
  for (const v of db.select().from(videos).where(eq(videos.status, "current")).orderBy(desc(videos.id)).all()) if (v.pitchId !== null && !out.has(v.pitchId)) out.set(v.pitchId, v);
  return out;
}

/** The latest videos made, newest first (any status): what the next film should not repeat. */
export const recentVideos = (db: Tx, limit = 6): Video[] => db.select().from(videos).orderBy(desc(videos.id)).limit(limit).all();

/** Whether a file name is one the videos dir may serve (what createVideo stores: `job-<id>.mp4` / `.jpg`). */
export const VIDEO_FILE_NAME = /^job-\d{1,9}\.(mp4|jpg)$/;
