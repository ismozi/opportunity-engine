import { VIDEO_DURATION, VideoEditRequestSchema, VideoSourceOutputSchema, currentVideo, eq, getPitch, getVideo, schema, systemEvent, type VideoOutput } from "@oe/core";
import type { StageContext, StageModule } from "../types";
import { placeFeedbackFrames } from "../video/feedback";
import { writeFilesInto } from "./page-common";
import { VIDEO_DIR, videoStage } from "./video";

function sourceFor(ctx: StageContext) {
  const request = VideoEditRequestSchema.parse({ videoId: ctx.job.payload?.sourceVideoId, notes: ctx.job.payload?.notes });
  const video = getVideo(ctx.db, request.videoId);
  if (!video || video.pitchId !== Number(ctx.job.payload?.pitchId)) throw new Error("Video Editing job has no matching source video");
  return { video, notes: request.notes, output: VideoSourceOutputSchema.parse(video.meta) };
}

/** A focused revision of a saved film, using the same studio, renderer and checks as its original build. */
export const videoEditStage: StageModule<VideoOutput> = {
  ...videoStage,
  stage: "video_edit",
  promptName: "video-edit",
  setupWorkdir(ctx, workdir) {
    const { video, notes, output } = sourceFor(ctx);
    videoStage.setupWorkdir!(ctx, workdir);
    writeFilesInto(workdir, VIDEO_DIR, video.files, false);
    writeFilesInto(workdir, ".", { "output.json": JSON.stringify(output, null, 2) }, false);
    writeFilesInto(workdir, "source", { "output.json": JSON.stringify(output, null, 2) }, true);
    const frames = placeFeedbackFrames(workdir, video, notes);
    if (!frames.length) systemEvent(ctx.db, ctx.job.id, "Source MP4 is missing: feedback stills unavailable; editing from the saved composition and timestamped notes.");
    writeFilesInto(workdir, "feedback", {
      "notes.json": JSON.stringify({ sourceVideoId: video.id, duration_sec: video.durationSec, coordinates: "Fractions of the full frame, origin top left; circle is an ellipse's bounding box. at_sec is source playback time, shared by the comment and its optional circle.", notes: notes.map((n, i) => ({ number: i + 1, ...n, ...(frames[i] ? { frame: frames[i] } : {}) })) }, null, 2),
    }, true);
  },
  promptVars(ctx) {
    const { video, notes, output } = sourceFor(ctx);
    const vars = videoStage.promptVars(ctx);
    const max = Math.max(VIDEO_DURATION.max, video.durationSec);
    return {
      ...vars,
      max_sec: String(max),
      video_contract: vars.video_contract!.replace(`${VIDEO_DURATION.min}–${VIDEO_DURATION.max} s`, `${VIDEO_DURATION.min}–${max} s`),
      source_output: JSON.stringify(output, null, 2),
      feedback: JSON.stringify(notes.map((n, i) => ({ number: i + 1, ...n })), null, 2),
    };
  },
  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.videos.id }).from(schema.videos).where(eq(schema.videos.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", videoId: existing.id };
    const { video } = sourceFor(ctx);
    if (getPitch(tx, video.pitchId)?.status !== "current" || currentVideo(tx, video.pitchId)?.id !== video.id) return { skipped: "a newer pitch or video exists; apply feedback to its current video" };
    return { ...videoStage.apply(tx, ctx, output, run), sourceVideoId: video.id };
  },
};
