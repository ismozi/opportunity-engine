import "server-only";
import { currentPitches, currentOpportunityVideos, getOpportunity, getJob, getVideo, ideaReview, tasteByOpportunity, type DB, type LandingInput, type TasteVerdict } from "@oe/core";
import { activeFilmJob, firstLookStatus, reelReviewQueue, savedBrief } from "@oe/stages";
import { briefFor } from "./first-look";
import type { ReelBucket, Tone } from "./meta";
import { opportunityVideoVersions } from "./video-versions";

/** One version of a reel's video: swiped left and right. */
export interface ReelVersion {
  id: number;
  video: string;
  poster: string | null;
  durationSec: number;
  liked: boolean;
  /** Versions of the same brief share it: one liked version per brief. */
  briefKey: string;
  /** "Film", "Edit of #12", "A/B: opus-low". */
  kind: string;
  caption: string | null;
  /** What it cost (the Info sheet): the agent runs (plan-equivalent dollars) and its generated media. */
  model: string | null;
  effort: string | null;
  advisor: string | null;
  agentUsd: number;
  mediaUsd: number;
  createdAt: string;
  hasBrief: boolean;
  editable: boolean;
}

/** One pitch video in the Reels feed: serializable, for the client player. */
export interface Reel {
  oppId: number;
  pitchId: number | null;
  status: ReturnType<typeof firstLookStatus>;
  job: { id: number; stage: string; status: string } | null;
  product: string;
  handle: string;
  video: string;
  poster: string | null;
  durationSec: number;
  chip: { tone: Tone; label: string; title: string };
  /** Waiting for your first look (in the Pitches queue). */
  waiting: boolean;
  decided: string | null;
  bucket: ReelBucket;
  /** Your like or dislike on the idea. */
  taste: TasteVerdict | null;
  /** The post text the Video agent wrote for the film, else the pitch's one-line digest. */
  caption: string;
  quotes: Array<{ text: string; host: string; url: string; date: string | null; verified: boolean }>;
  signals: Array<{ text: string; host: string; url: string; date: string | null }>;
  /** Every version of the pitch's video: the one shown first (liked, else latest; the current one), then newest first. */
  versions: ReelVersion[];
}

const handleOf = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 24) || "pitch";

/**
 * Every current pitch that has a video, newest film first regardless of first-look or decision status.
 * Built from stored data only (no agent runs).
 */
export function reelFeed(database: DB): Reel[] {
  const videos = [...currentOpportunityVideos(database).values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const pitches = currentPitches(database);
  const waiting = new Set(reelReviewQueue(database).map((i) => i.opp.id));
  const taste = tasteByOpportunity(database);
  const reels: Reel[] = [];
  for (const video of videos) {
    const pitch = pitches.get(video.opportunityId);
    const opp = getOpportunity(database, video.opportunityId);
    if (!opp) continue;
    const brief = briefFor(database, opp, pitch);
    const card = video.jobId ? getJob(database, video.jobId)?.payload?.productCard as { product_name?: string } | undefined : undefined;
    const product = card?.product_name ?? (brief.landing as LandingInput | null)?.product_name ?? opp.title;
    const meta = (video.meta ?? {}) as { caption?: string };
    const all = opportunityVideoVersions(database, opp.id);
    const job = activeFilmJob(database, opp.id);
    const review = ideaReview(database, opp.id);
    const status = firstLookStatus(database, opp);
    const bucket: ReelBucket =
      review?.decision === "validated" || (!review && status === "beyond") ? "validated" : review?.decision === "passed" || (!review && status === "final") ? "passed" : "new";
    const versions: ReelVersion[] = [...all.filter((v) => v.id === video.id), ...all.filter((v) => v.id !== video.id)].map((v) => ({
      id: v.id,
      video: `/videos/${v.file}`,
      poster: v.poster ? `/videos/${v.poster}` : null,
      durationSec: v.durationSec,
      liked: v.liked,
      briefKey: v.briefKey,
      kind: v.kind,
      caption: v.caption,
      model: v.model,
      effort: v.effort,
      advisor: v.advisor,
      agentUsd: v.agentUsd,
      mediaUsd: v.mediaUsd,
      createdAt: v.createdAt,
      hasBrief: !!savedBrief(database, v.jobId),
      editable: Object.keys(getVideo(database, v.id)?.files ?? {}).length > 0,
    }));
    reels.push({
      oppId: opp.id,
      pitchId: pitch?.id ?? null,
      status,
      job: job ? { id: job.id, stage: job.stage, status: job.status } : null,
      product,
      handle: handleOf(product),
      video: `/videos/${video.file}`,
      poster: video.poster ? `/videos/${video.poster}` : null,
      durationSec: video.durationSec,
      chip: brief.chip,
      waiting: waiting.has(opp.id),
      decided: review?.decision === "validated" ? "Validated" : review?.decision === "passed" ? "Passed" : null,
      bucket,
      taste: taste.get(opp.id) ?? null,
      caption: meta.caption ?? brief.digest?.tldr ?? opp.oneLiner ?? "",
      quotes: brief.quotes,
      signals: brief.signals,
      versions,
    });
  }
  return reels;
}
