import "server-only";
import { currentPitches, currentVideos, getOpportunity, type DB, type LandingInput } from "@oe/core";
import { firstLookQueue } from "@oe/stages";
import { briefFor } from "./first-look";
import type { Tone } from "./meta";

/** One pitch video in the Reels feed: serializable, for the client player. */
export interface Reel {
  oppId: number;
  pitchId: number;
  product: string;
  handle: string;
  video: string;
  poster: string | null;
  durationSec: number;
  chip: { tone: Tone; label: string; title: string };
  /** Waiting for your first look (in the Pitches queue). */
  waiting: boolean;
  decided: string | null;
  /** The post text the Video agent wrote for the film, else the pitch's one-line digest. */
  caption: string;
  quotes: Array<{ text: string; host: string; url: string; date: string | null; verified: boolean }>;
  signals: Array<{ text: string; host: string; url: string; date: string | null }>;
}

const handleOf = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 24) || "pitch";

/**
 * Every current pitch that has a video, as a reel: the ones waiting for your first look first (in the queue's order),
 * then the rest, newest first. Built from stored data only (no agent runs).
 */
export function reelFeed(database: DB): Reel[] {
  const videos = currentVideos(database);
  const queue = firstLookQueue(database);
  const waiting = new Set(queue.map((i) => i.opp.id));
  const rest = [...currentPitches(database).values()]
    .filter((p) => !waiting.has(p.opportunityId))
    .sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt))
    .map((pitch) => ({ pitch, opp: getOpportunity(database, pitch.opportunityId) }))
    .filter((x): x is { pitch: typeof x.pitch; opp: NonNullable<typeof x.opp> } => !!x.opp);
  const reels: Reel[] = [];
  for (const { opp, pitch } of [...queue.map((i) => ({ pitch: i.pitch, opp: i.opp })), ...rest]) {
    const video = videos.get(pitch.id);
    if (!video) continue;
    const brief = briefFor(database, opp, pitch);
    const product = (brief.landing as LandingInput | null)?.product_name ?? opp.title;
    const meta = (video.meta ?? {}) as { caption?: string };
    reels.push({
      oppId: opp.id,
      pitchId: pitch.id,
      product,
      handle: handleOf(product),
      video: `/videos/${video.file}`,
      poster: video.poster ? `/videos/${video.poster}` : null,
      durationSec: video.durationSec,
      chip: brief.chip,
      waiting: waiting.has(opp.id),
      decided: pitch.decision === "interested" ? "You went deeper" : pitch.decision === "passed" ? "You passed" : null,
      caption: meta.caption ?? brief.digest?.tldr ?? opp.oneLiner ?? "",
      quotes: brief.quotes,
      signals: brief.signals,
    });
  }
  return reels;
}
