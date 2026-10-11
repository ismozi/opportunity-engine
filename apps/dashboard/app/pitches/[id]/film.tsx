import Link from "next/link";
import { Clapperboard, Download, LoaderCircle, RefreshCw } from "lucide-react";
import { currentVideo, type DB, type Pitch } from "@oe/core";
import { activeVideoJob } from "@oe/stages";
import { makeVideoAction } from "../../actions";
import { ActionButton, CopyButton, Elapsed } from "../../components/client";
import { videoVersions } from "../../../lib/video-versions";
import { FilmVersions } from "./film-versions";
import { VideoEditor } from "./video-editor";

/**
 * The pitch's motion film, beside its page: what someone scrolling a feed would see first. Rendered by the Video stage
 * (an agent writes it, the renderer turns it into an MP4); served from the videos dir by /videos/<file>.
 */
export function PitchFilm({ database, pitch, taste }: { database: DB; pitch: Pitch; taste?: React.ReactNode }) {
  const video = currentVideo(database, pitch.id);
  const versions = videoVersions(database, pitch.id);
  const versionCount = versions.reduce((n, g) => n + g.versions.length, 0);
  const job = activeVideoJob(database, pitch.id);
  const meta = (video?.meta ?? {}) as { title?: string; caption?: string; hook?: string };
  // What the studio generated for it: the track, images and sounds, and what they cost.
  const report = (video?.report ?? {}) as { music?: { provider?: string }; media?: { images?: string[]; sounds?: string[]; spentUsd?: number } };
  const madeWith = report.media
    ? [
        report.music ? "a generated track" : null,
        report.media.images?.length ? `${report.media.images.length} image${report.media.images.length > 1 ? "s" : ""}` : null,
        report.media.sounds?.length ? `${report.media.sounds.length} sound${report.media.sounds.length > 1 ? "s" : ""}` : null,
      ].filter(Boolean)
    : [];
  const making = job && (
    <p className="small muted fl-film-status">
      <LoaderCircle className="spin" aria-hidden /> {job.stage === "video_edit" ? "Editing its video" : video ? "Making another" : "Making its video"}
      {job.stage === "film_brief" ? ": writing its brief" : ""}
      {job.status === "running" ? (
        <>
          {" "}
          on {job.currentHarness} · <Elapsed since={job.startedAt ?? job.updatedAt} />
        </>
      ) : (
        ` · ${job.status.replace(/_/g, " ")}`
      )}{" "}
      <Link href={`/jobs/${job.id}`} className="link">
        Watch
      </Link>
    </p>
  );

  if (!video) {
    return (
      <section className="fl-sec" aria-label="Video">
        <h2 className="fl-h">
          <Clapperboard aria-hidden /> Video
        </h2>
        {making || (
          <div className="fl-film-empty">
            <p className="small muted">A short vertical film for feeds: an agent writes it from this page, then it&apos;s rendered here with its soundtrack. No web access.</p>
            <ActionButton action={makeVideoAction.bind(null, pitch.id)} className="btn sm" icon={<Clapperboard aria-hidden />}>
              Make its video
            </ActionButton>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="fl-sec" aria-label="Video">
      <h2 className="fl-h">
        <Clapperboard aria-hidden /> Video
        <span className="faint xs">{Math.round(video.durationSec)} s · sound on</span>
      </h2>
      <div className="fl-film">
        <VideoEditor key={video.id} videoId={video.id} src={`/videos/${video.file}`} poster={video.poster ? `/videos/${video.poster}` : undefined} title={meta.title ?? "Pitch video"} duration={video.durationSec} busy={!!job || pitch.status !== "current"} />
        <div className="fl-film-side">
          {meta.title && <p className="fl-film-title">{meta.title}</p>}
          {report.media && (
            <p className="faint xs">
              {madeWith.length ? `Made with ${madeWith.join(", ")}` : "Made in code"}
              {typeof report.media.spentUsd === "number" && report.media.spentUsd > 0 ? ` · $${report.media.spentUsd.toFixed(2)}` : ""}
            </p>
          )}
          {meta.caption && (
            <>
              <p className="small">{meta.caption}</p>
              <CopyButton text={meta.caption} label="Copy caption" className="btn sm" />
            </>
          )}
          <div className="fl-film-actions">
            {taste}
            <a className="btn sm" href={`/videos/${video.file}?download`} download>
              <Download aria-hidden /> MP4
            </a>
            {!job && (
              <ActionButton action={makeVideoAction.bind(null, pitch.id)} className="btn sm ghost" icon={<RefreshCw aria-hidden />} title="An agent writes a new film; this one is kept until it's done">
                Make another
              </ActionButton>
            )}
          </div>
          {making}
        </div>
      </div>
      {versionCount > 1 && <FilmVersions groups={versions} />}
    </section>
  );
}
