import { and, desc, eq, inArray } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { videos, type Video } from "./db/schema";
import type { PageFiles } from "./schemas/page";
import type { VideoOutput } from "./schemas/video";

/**
 * Videos: a short motion film per pitch, so an idea can be judged (and later promoted) the way its customers would
 * meet it in a feed. One current video per pitch; a remake supersedes it.
 */

export function createVideo(
  tx: Tx,
  input: { opportunityId: number; pitchId: number; output: VideoOutput; files: PageFiles; report: Record<string, unknown>; file: string; poster?: string | null; durationSec: number; jobId?: number | null; runId?: number | null },
): Video {
  const older = tx
    .select({ id: videos.id })
    .from(videos)
    .where(and(eq(videos.pitchId, input.pitchId), eq(videos.status, "current")))
    .all()
    .map((v) => v.id);
  if (older.length) tx.update(videos).set({ status: "superseded" }).where(inArray(videos.id, older)).run();
  return tx
    .insert(videos)
    .values({
      opportunityId: input.opportunityId,
      pitchId: input.pitchId,
      jobId: input.jobId ?? null,
      runId: input.runId ?? null,
      meta: input.output as unknown as Record<string, unknown>,
      files: input.files,
      report: input.report,
      file: input.file,
      poster: input.poster ?? null,
      durationSec: input.durationSec,
      status: "current",
      createdAt: nowIso(),
    })
    .returning()
    .get();
}

export const getVideo = (db: Tx, id: number) => db.select().from(videos).where(eq(videos.id, id)).get();

/** The current video of a pitch, if any. */
export const currentVideo = (db: Tx, pitchId: number): Video | undefined =>
  db.select().from(videos).where(and(eq(videos.pitchId, pitchId), eq(videos.status, "current"))).orderBy(desc(videos.id)).get();

/** Current videos by pitch id. */
export function currentVideos(db: Tx): Map<number, Video> {
  const out = new Map<number, Video>();
  for (const v of db.select().from(videos).where(eq(videos.status, "current")).orderBy(desc(videos.id)).all()) if (!out.has(v.pitchId)) out.set(v.pitchId, v);
  return out;
}

/** The latest videos made, newest first (any status): what the next film should not repeat. */
export const recentVideos = (db: Tx, limit = 6): Video[] => db.select().from(videos).orderBy(desc(videos.id)).limit(limit).all();

/** Whether a file name is one the videos dir may serve (what createVideo stores: `job-<id>.mp4` / `.jpg`). */
export const VIDEO_FILE_NAME = /^job-\d{1,9}\.(mp4|jpg)$/;
