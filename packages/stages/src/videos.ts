import { VideoEditRequestSchema, VideoSourceOutputSchema, and, currentPitches, currentVideos, enqueueJob, eq, getJob, getPitch, getSettings, getVideo, inArray, nowIso, redactValue, schema, systemEvent, type FilmBrief, type Job, type Tx } from "@oe/core";
import { studioState } from "./video/film";

/**
 * Pitch videos: a Video job per pitch, queued right after the pitch is written (`settings.autoChain.video`) or on
 * request ("Make the video" / "Make another"). One active job per pitch.
 *
 * With `settings.videoStudio.brief` (the default), the request queues a Film brief job first: it finds the film and
 * its `apply` queues the Video job that builds it (`requestFilmBuild()`), so the two can run on different models.
 */

const ACTIVE = ["queued", "running", "blocked_no_harness", "paused"];
/** The jobs that make a pitch's film: the brief (when there is one), then the build. */
export const FILM_STAGES = ["film_brief", "video", "video_edit"] as const;

/** Bind feedback to the exact source version. An active remake/edit must finish before another can be requested. */
export function requestVideoEdit(db: Tx, input: unknown, key: string = nowIso()): { job: Job; created: boolean } {
  const request = VideoEditRequestSchema.parse(input);
  return db.transaction((tx) => {
    const video = getVideo(tx, request.videoId);
    const pitch = video && getPitch(tx, video.pitchId);
    if (!video || !pitch) throw new Error("That video no longer exists.");
    if (video.status !== "current" || pitch.status !== "current") throw new Error("That video was replaced. Open the current video before editing.");
    if (!Object.keys(video.files).length) throw new Error("That video has no saved composition to edit.");
    VideoSourceOutputSchema.parse(video.meta);
    if (request.notes.some((n) => n.at_sec > video.durationSec)) throw new Error("A feedback timestamp is past the end of the video.");
    const active = activeVideoJob(tx, pitch.id);
    if (active) throw new Error("A video job is already active for this pitch. Wait for it to finish before applying edits.");
    const sourceJob = video.jobId ? getJob(tx, video.jobId) : undefined;
    const inherited = sourceJob ? studioState(sourceJob) : null;
    const res = enqueueJob(tx, {
      stage: "video_edit",
      idempotencyKey: `video_edit:source:${video.id}:${key}`,
      opportunityId: video.opportunityId,
      payload: redactValue({
        pitchId: pitch.id, sourceVideoId: video.id, notes: request.notes,
        ...(sourceJob?.payload?.brief ? { brief: sourceJob.payload.brief } : {}),
        ...(inherited ? { studio: { ...inherited, renders: 0, lastRender: null, down: {} } } : {}),
      }),
      maxFailures: getSettings(tx).worker.maxFailures,
    });
    if (res.created) systemEvent(tx, res.job.id, `Video Editing requested for video #${video.id}: ${request.notes.length} timestamped note(s). Original kept until the edit passes its checks.`);
    return res;
  });
}

export function activeVideoJob(db: Tx, pitchId: number): Job | undefined {
  return db
    .select()
    .from(schema.jobs)
    .where(and(inArray(schema.jobs.stage, [...FILM_STAGES]), inArray(schema.jobs.status, ACTIVE)))
    .all()
    .find((j) => Number(j.payload?.pitchId) === pitchId);
}

/** Queues a video for a pitch (or returns the job already on it). `key` makes the auto-chained request idempotent. */
export function requestVideo(db: Tx, pitchId: number, key: string = nowIso()): { job: Job; created: boolean } {
  const pitch = getPitch(db, pitchId);
  if (!pitch) throw new Error(`pitch ${pitchId} not found`);
  if (pitch.status !== "current") throw new Error("That pitch was replaced by a newer one: make the video from the current pitch.");
  const existing = activeVideoJob(db, pitchId);
  if (existing) return { job: existing, created: false };
  const settings = getSettings(db);
  const brief = settings.videoStudio.brief;
  const stage = brief ? "film_brief" : "video";
  const res = enqueueJob(db, {
    stage,
    idempotencyKey: `${stage}:pitch:${pitchId}:${key}`,
    opportunityId: pitch.opportunityId,
    payload: { pitchId },
    priority: 0,
    maxFailures: settings.worker.maxFailures,
  });
  if (res.created) systemEvent(db, res.job.id, `${brief ? "Film brief" : "Video"} requested for pitch #${pitchId} (opportunity #${pitch.opportunityId}).`);
  return res;
}

/** Queues the Video job that builds a film from its brief (the brief job's `apply`; idempotent per brief job). */
export function requestFilmBuild(db: Tx, briefJob: Job, brief: FilmBrief): { job: Job; created: boolean } {
  const pitchId = Number(briefJob.payload?.pitchId);
  const res = enqueueJob(db, {
    stage: "video",
    idempotencyKey: `video:brief:${briefJob.id}`,
    opportunityId: briefJob.opportunityId,
    payload: { pitchId, brief, briefJobId: briefJob.id },
    priority: 0,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  if (res.created) systemEvent(db, res.job.id, `Video requested for pitch #${pitchId}: building the film from brief job #${briefJob.id}.`);
  return res;
}

/** The director's brief a Video job builds, when it has one. */
export function briefOf(job: Job): FilmBrief | null {
  const b = job.payload?.brief;
  return b && typeof b === "object" ? (b as FilmBrief) : null;
}

/** Current pitches with no current video and no video job on the way. */
export function videoBacklog(db: Tx): number[] {
  const videos = currentVideos(db);
  return [...currentPitches(db).values()].filter((p) => !videos.has(p.id) && !activeVideoJob(db, p.id)).map((p) => p.id);
}

export function requestBacklogVideos(db: Tx): number[] {
  return db.transaction((tx) => videoBacklog(tx).map((id) => requestVideo(tx, id).job.id));
}
