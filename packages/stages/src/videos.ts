import { FilmBriefSchema, VideoEditRequestSchema, VideoSourceOutputSchema, and, currentOpportunityVideo, currentOpportunityVideos, enqueueJob, eq, getJob, getOpportunity, getPitch, getSettings, getVideo, ideaReview, inArray, listOpportunities, nowIso, redactValue, schema, systemEvent, type FilmBrief, type Job, type Tx } from "@oe/core";
import { firstLookStatus } from "./first-look";
import { studioState } from "./video/film";
import { createHash } from "node:crypto";

function researchKey(opp: NonNullable<ReturnType<typeof getOpportunity>>): string {
  return createHash("sha256").update(JSON.stringify([opp.candidate, opp.verification])).digest("hex").slice(0, 24);
}

/**
 * Idea films: Verify survivors are filmed before any page. Manual edits and reruns share one active job per idea.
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
    const pitch = video?.pitchId ? getPitch(tx, video.pitchId) : undefined;
    if (!video) throw new Error("That video no longer exists.");
    const opp = getOpportunity(tx, video.opportunityId);
    if (!opp || firstLookStatus(tx, opp) === "final" || opp.state === "PARKED") throw new Error("That idea cannot have its film edited.");
    if (!Object.keys(video.files).length) throw new Error("That video has no saved composition to edit.");
    VideoSourceOutputSchema.parse(video.meta);
    if (request.notes.some((n) => n.at_sec > video.durationSec)) throw new Error("A feedback timestamp is past the end of the video.");
    const active = activeFilmJob(tx, video.opportunityId);
    if (active) throw new Error("A video job is already active for this idea. Wait for it to finish before applying edits.");
    const sourceJob = video.jobId ? getJob(tx, video.jobId) : undefined;
    const inherited = sourceJob ? studioState(sourceJob) : null;
    const res = enqueueJob(tx, {
      stage: "video_edit",
      idempotencyKey: `video_edit:source:${video.id}:${key}`,
      opportunityId: video.opportunityId,
      payload: redactValue({
        ...(pitch ? { pitchId: pitch.id } : {}), sourceVideoId: video.id, notes: request.notes,
        expectedVideoId: currentOpportunityVideo(tx, video.opportunityId)?.id ?? null,
        researchKey: researchKey(opp), ideaState: opp.state,
        ...(sourceJob?.payload?.productCard ? { productCard: sourceJob.payload.productCard } : {}),
        ...(sourceJob?.payload?.brief ? { brief: sourceJob.payload.brief } : {}),
        ...(inherited ? { studio: { ...inherited, renders: 0, lastRender: null, down: {} } } : {}),
      }),
      maxFailures: getSettings(tx).worker.maxFailures,
    });
    if (res.created) systemEvent(tx, res.job.id, `Video Editing requested for video #${video.id}: ${request.notes.length} timestamped note(s). Original kept until the edit passes its checks.`);
    return res;
  });
}

export function activeFilmJob(db: Tx, opportunityId: number): Job | undefined {
  return db.select().from(schema.jobs).where(and(eq(schema.jobs.opportunityId, opportunityId), inArray(schema.jobs.stage, [...FILM_STAGES]), inArray(schema.jobs.status, ACTIVE))).get();
}

/** Compatibility for old pitch links and hand-made film tooling. All jobs now lock the idea, not the page. */
export function activeVideoJob(db: Tx, pitchId: number): Job | undefined {
  const pitch = getPitch(db, pitchId);
  return pitch ? activeFilmJob(db, pitch.opportunityId) : undefined;
}

/** Whether a result still belongs to this idea and the film version the request started from. */
export function filmJobObsolete(db: Tx, job: Job): boolean {
  const opp = job.opportunityId ? getOpportunity(db, job.opportunityId) : undefined;
  if (!opp || firstLookStatus(db, opp) === "final" || opp.state === "PARKED") return true;
  if (job.payload?.researchKey && job.payload.researchKey !== researchKey(opp)) return true;
  if (opp.state === "KILLED" && job.payload?.ideaState && job.payload.ideaState !== "KILLED") return true;
  if (Object.hasOwn(job.payload ?? {}, "expectedVideoId") && (currentOpportunityVideo(db, opp.id)?.id ?? null) !== job.payload?.expectedVideoId) return true;
  return false;
}

export function requestFilm(db: Tx, opportunityId: number, key: string = nowIso(), forceBrief = false): { job: Job; created: boolean } {
  return db.transaction((tx) => {
    const opp = getOpportunity(tx, opportunityId);
    if (!opp) throw new Error(`opportunity ${opportunityId} not found`);
    const st = firstLookStatus(tx, opp);
    if (st === "final" || st === "unjudged" || opp.state === "PARKED") throw new Error("Research must pass the checks (or you must revive the judgment) before a film is made.");
    const existing = activeFilmJob(tx, opportunityId);
    if (existing) return { job: existing, created: false };
    const stage = forceBrief || getSettings(tx).videoStudio.brief ? "film_brief" : "video";
    const res = enqueueJob(tx, {
      stage, idempotencyKey: `${stage}:opp:${opportunityId}:${key}`, opportunityId,
      payload: { researchKey: researchKey(opp), ideaState: opp.state, expectedVideoId: currentOpportunityVideo(tx, opportunityId)?.id ?? null },
      maxFailures: getSettings(tx).worker.maxFailures,
    });
    if (res.created) systemEvent(tx, res.job.id, `${stage === "film_brief" ? "Film brief" : "Video"} requested for idea #${opportunityId}.`);
    return res;
  });
}

export function requestVideo(db: Tx, pitchId: number, key: string = nowIso()): { job: Job; created: boolean } {
  const pitch = getPitch(db, pitchId);
  if (!pitch || pitch.status !== "current") throw new Error("That pitch was replaced: make the video from the current pitch.");
  return requestFilm(db, pitch.opportunityId, key);
}

/** Build again from exactly the selected version's brief, or commission a new brief and build. */
export function rerunFilm(db: Tx, videoId: number, mode: "build" | "film", key: string = nowIso()): { job: Job; created: boolean } {
  return db.transaction((tx) => {
    const video = getVideo(tx, videoId);
    if (!video) throw new Error("That film no longer exists.");
    const active = activeFilmJob(tx, video.opportunityId);
    if (active) return { job: active, created: false };
    if (mode === "film") return requestFilm(tx, video.opportunityId, key, true);
    const brief = savedBrief(tx, video.jobId);
    if (!brief) throw new Error("This version has no saved Film brief. Find a new film instead.");
    const opp = getOpportunity(tx, video.opportunityId)!;
    if (firstLookStatus(tx, opp) === "final" || opp.state === "PARKED") throw new Error("This idea cannot have a new film.");
    return enqueueJob(tx, {
      stage: "video", idempotencyKey: `video:rebuild:${videoId}:${key}`, opportunityId: video.opportunityId,
      payload: { ...brief, ...(video.pitchId ? { pitchId: video.pitchId } : {}), ...(video.jobId && getJob(tx, video.jobId)?.payload?.productCard ? { productCard: getJob(tx, video.jobId)!.payload!.productCard } : {}), researchKey: researchKey(opp), ideaState: opp.state, expectedVideoId: currentOpportunityVideo(tx, opp.id)?.id ?? null },
      maxFailures: getSettings(tx).worker.maxFailures,
    });
  });
}

export function savedBrief(db: Tx, jobId: number | null, depth = 0): { brief: FilmBrief; briefJobId?: number } | null {
  if (!jobId || depth > 10) return null;
  const job = getJob(db, jobId);
  if (!job) return null;
  const parsed = FilmBriefSchema.safeParse(job.payload?.brief);
  if (parsed.success) return { brief: parsed.data, ...(job.payload?.briefJobId ? { briefJobId: Number(job.payload.briefJobId) } : {}) };
  const source = getVideo(db, Number(job.payload?.sourceVideoId));
  return source ? savedBrief(db, source.jobId, depth + 1) : null;
}

/** Automatic continuation of a finished brief. */
export function requestFilmBuild(db: Tx, briefJob: Job, brief: FilmBrief): { job: Job; created: boolean } {
  const payload = getJob(db, briefJob.id)?.payload ?? briefJob.payload ?? {};
  const card = payload.productCard as Record<string, unknown> | undefined;
  const { job, created } = enqueueJob(db, {
    stage: "video", idempotencyKey: `video:brief:${briefJob.id}`, opportunityId: briefJob.opportunityId,
    payload: { ...payload, ...(card && brief.product_name ? { productCard: { ...card, product_name: brief.product_name } } : {}), brief, briefJobId: briefJob.id },
    maxFailures: getSettings(db).worker.maxFailures,
  });
  if (created) systemEvent(db, job.id, `Building the film from brief job #${briefJob.id}.`);
  return { job, created };
}

/** The director's brief a Video job builds, when it has one. */
export function briefOf(job: Job): FilmBrief | null {
  const b = job.payload?.brief;
  return b && typeof b === "object" ? (b as FilmBrief) : null;
}

/** Verify survivors with no film and no decision; legacy pages are never a requirement. */
export function videoBacklog(db: Tx): number[] {
  const videos = currentOpportunityVideos(db);
  return listOpportunities(db).filter((o) => o.state === "VERIFIED" && !ideaReview(db, o.id) && !videos.has(o.id) && !activeFilmJob(db, o.id)).map((o) => o.id);
}

export function requestBacklogVideos(db: Tx): number[] {
  return db.transaction((tx) => videoBacklog(tx).map((id) => requestFilm(tx, id).job.id));
}
