import {
  CONCEPT_NOTICE,
  PageLandingSchema,
  VIDEO_DURATION,
  VideoOutputSchema,
  createVideo,
  eq,
  getOpportunity,
  getPitch,
  lintPageText,
  notify,
  schema,
  trademarkTermsFor,
  type PageLanding,
  type Pitch,
  type VideoOutput,
} from "@oe/core";
import { fontCatalog } from "../landing/fonts";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule } from "../types";
import { VIDEO_CONTRACT, readVideoStatic, renderVideo, type VideoReport } from "../video/render";
import { opportunityBrief } from "./concept";
import { writeFilesInto } from "./page-common";

/**
 * Video: a short vertical motion film for a pitch, to stop someone scrolling and send them to the page's waitlist.
 * The agent writes a composition in `video/` (HTML, CSS, JS on the oe/video.js runtime, with a Web Audio score) from
 * the idea and its pitch page (copied read-only into `page/`); validation renders it to an MP4 with no tokens
 * (headless Chromium, ffmpeg) and checks it: render errors, the honesty lint on every text it shows, the concept
 * notice on the last frame, a real soundtrack. Errors go to the repair run. No web access.
 */

export const VIDEO_DIR = "video";
export const PAGE_REF_DIR = "page";
export const RUNTIME_REF_DIR = "reference";

function pitchFor(ctx: StageContext): Pitch {
  const id = Number(ctx.job.payload?.pitchId);
  const pitch = Number.isInteger(id) ? getPitch(ctx.db, id) : undefined;
  if (!pitch) throw new Error(`video job #${ctx.job.id} has no pitch`);
  return pitch;
}

const landingOf = (pitch: Pitch): PageLanding => PageLandingSchema.parse(pitch.landing);

/** The render's base name in the videos dir: one per job, so a retry overwrites its own file only. */
export const videoName = (jobId: number) => `job-${jobId}`;

export const videoStage: StageModule<VideoOutput> = {
  stage: "video",
  promptName: "video",
  schema: VideoOutputSchema,
  writesPage: true,
  siteDir: VIDEO_DIR,
  validatingNote: "Rendering the video (headless Chromium frames, the Web Audio score, ffmpeg) and checking it…",
  policy(outputFile) {
    const base = defaultPolicy("video", outputFile);
    return { ...base, web: "none", network: "none", writePaths: [...base.writePaths, `${VIDEO_DIR}/**`] };
  },

  setupWorkdir(ctx, workdir) {
    const pitch = pitchFor(ctx);
    if (pitch.site) writeFilesInto(workdir, PAGE_REF_DIR, pitch.site, true);
    writeFilesInto(workdir, PAGE_REF_DIR, { "landing.json": JSON.stringify(pitch.landing, null, 2) }, true);
    // The runtime, to read (real runs went looking for it): the renderer adds the real one as video/oe/video.js.
    writeFilesInto(workdir, RUNTIME_REF_DIR, { "oe-video.js": readVideoStatic() }, true);
  },

  promptVars(ctx) {
    const pitch = pitchFor(ctx);
    const opp = getOpportunity(ctx.db, pitch.opportunityId);
    if (!opp) throw new Error(`video job #${ctx.job.id}: opportunity ${pitch.opportunityId} not found`);
    const landing = landingOf(pitch);
    return {
      today: ctx.today,
      product_name: landing.product_name,
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
      landing_json: JSON.stringify(pitch.landing, null, 2),
      digest_json: JSON.stringify(pitch.digest, null, 2),
      page_dir: pitch.site ? `${PAGE_REF_DIR}/ (index.html and its files, plus landing.json)` : `${PAGE_REF_DIR}/landing.json (this pitch has no page files)`,
      video_contract: VIDEO_CONTRACT,
      fonts: fontCatalog(),
      notice: CONCEPT_NOTICE,
      min_sec: String(VIDEO_DURATION.min),
      max_sec: String(VIDEO_DURATION.max),
      trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
    };
  },

  async validate(ctx, output, { files }) {
    if (!files) return { errors: [`${VIDEO_DIR}/ is missing: write the composition into ${VIDEO_DIR}/`], warnings: [] };
    const pitch = pitchFor(ctx);
    const opp = getOpportunity(ctx.db, pitch.opportunityId);
    const landing = landingOf(pitch);
    const trademarks = trademarkTermsFor(ctx.settings, opp);
    const report = await (ctx.renderVideo ?? renderVideo)({
      files,
      fonts: output.fonts,
      landing,
      trademarks,
      durationSec: output.duration_sec,
      name: videoName(ctx.job.id),
    });
    const caption = lintPageText(output.caption, landing, trademarks).errors.filter((e) => e.startsWith("page:")).map((e) => e.replace(/^page:/, "caption:"));
    if (/https?:\/\/|www\./i.test(output.caption)) caption.push("caption: no link (it is added when the page is published)");
    const errors = [...report.errors, ...caption];
    if (!errors.length && !report.file) errors.push("the video was not written (render produced no file)");
    return { errors, warnings: report.warnings, extra: { video: report } };
  },

  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.videos.id }).from(schema.videos).where(eq(schema.videos.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", videoId: existing.id };
    const pitch = pitchFor(ctx);
    const report = run.extra?.video as VideoReport | undefined;
    if (!report?.file) throw new Error("no rendered video to store");
    const video = createVideo(tx, {
      opportunityId: pitch.opportunityId,
      pitchId: pitch.id,
      output,
      files: run.files ?? {},
      report: report as unknown as Record<string, unknown>,
      file: report.file,
      poster: report.poster ?? null,
      durationSec: report.durationSec ?? output.duration_sec,
      jobId: ctx.job.id,
      runId: run.runId,
    });
    notify(tx, {
      kind: "info",
      title: "New pitch videos to watch",
      body: `“${landingOf(pitch).product_name}”: ${output.title}`,
      link: "/pitches",
      dedupeKey: "videos:new",
    });
    return { videoId: video.id, pitchId: pitch.id, file: report.file, seconds: report.durationSec, renderMs: report.renderMs };
  },
};
