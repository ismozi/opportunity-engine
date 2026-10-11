import "server-only";
import { eq, getJob, pitchVideos, opportunityVideos, schema, videoBriefKey, type DB } from "@oe/core";

type Video = typeof schema.videos.$inferSelect;

/** One video of a pitch, as the versions list and Reels show it. Serializable (goes to client components). */
export interface VideoVersion {
  id: number;
  file: string;
  poster: string | null;
  durationSec: number;
  /** Shown first: the version you liked, else the latest. */
  current: boolean;
  liked: boolean;
  /** Versions of the same brief share it (`brief:<job id>` or `none`): one liked version per brief. */
  briefKey: string;
  createdAt: string;
  title: string | null;
  caption: string | null;
  /** "Film", "Edit of #12", or "A/B: opus-low". */
  kind: string;
  jobId: number | null;
  model: string | null;
  effort: string | null;
  advisor: string | null;
  /** What the agent runs of its job cost (plan-equivalent dollars), and what its generated media cost. */
  agentUsd: number;
  mediaUsd: number;
}

/** A brief and the versions built from it (or edited from those), newest first. */
export interface VideoBriefGroup {
  briefJobId: number | null;
  form: string | null;
  versions: VideoVersion[];
}

/** Every version of a pitch's video, newest first. Derived from stored data only. */
export function pitchVideoVersions(database: DB, pitchId: number): VideoVersion[] {
  return pitchVideos(database, pitchId).map((v) => version(database, v));
}

export function opportunityVideoVersions(database: DB, opportunityId: number): VideoVersion[] {
  return opportunityVideos(database, opportunityId).map((v) => version(database, v));
}

/**
 * A pitch's videos grouped by the brief they were built from: films built from a Film brief, A/B builds of the same
 * brief, and edits of either (an edit belongs to its source's brief).
 */
export function videoVersions(database: DB, pitchId: number): VideoBriefGroup[] {
  const groups = new Map<string, VideoBriefGroup>();
  for (const v of pitchVideoVersions(database, pitchId)) {
    let group = groups.get(v.briefKey);
    if (!group) {
      const briefJobId = v.briefKey.startsWith("brief:") ? Number(v.briefKey.slice(6)) : null;
      const form = briefJobId ? getJob(database, briefJobId)?.result?.form : null;
      group = { briefJobId, form: typeof form === "string" ? form : null, versions: [] };
      groups.set(v.briefKey, group);
    }
    group.versions.push(v);
  }
  return [...groups.values()];
}

function version(database: DB, v: Video): VideoVersion {
  const job = v.jobId ? getJob(database, v.jobId) : undefined;
  const runs = v.jobId ? database.select().from(schema.runs).where(eq(schema.runs.jobId, v.jobId)).all() : [];
  const main = runs.find((r) => !r.isRepair && r.status !== "interrupted") ?? runs[0];
  const override = job?.payload?.modelOverride as { advisor?: unknown } | undefined;
  const ab = typeof job?.payload?.ab === "string" ? job.payload.ab : null;
  const source = Number(job?.payload?.sourceVideoId);
  const meta = (v.meta ?? {}) as { title?: unknown; caption?: unknown };
  const report = (v.report ?? {}) as { media?: { spentUsd?: unknown } };
  return {
    id: v.id,
    file: v.file,
    poster: v.poster,
    durationSec: v.durationSec,
    current: v.status === "current",
    liked: !!v.likedAt,
    briefKey: videoBriefKey(database, v),
    createdAt: v.createdAt,
    title: typeof meta.title === "string" ? meta.title : null,
    caption: typeof meta.caption === "string" ? meta.caption : null,
    kind: ab ? `A/B: ${ab}` : job?.stage === "video_edit" && Number.isInteger(source) ? `Edit of #${source}` : "Film",
    jobId: v.jobId,
    model: main?.model ?? null,
    effort: main?.effort ?? null,
    advisor: typeof override?.advisor === "string" && override.advisor !== "off" ? override.advisor : null,
    agentUsd: runs.reduce((sum, r) => sum + (r.usd ?? 0), 0),
    mediaUsd: typeof report.media?.spentUsd === "number" ? report.media.spentUsd : 0,
  };
}
