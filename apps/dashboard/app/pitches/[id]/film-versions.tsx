"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleCheck, Layers, Play } from "lucide-react";
import type { VideoBriefGroup, VideoVersion } from "../../../lib/video-versions";
import { likeVideoAction } from "../../actions";
import { VersionLike } from "../../components/client";

const usd = (n: number) => `$${n.toFixed(2)}`;
const shortModel = (m: string) => m.replace(/^claude-/, "").replace(/-(\d+)-(\d+)$/, " $1.$2");
const day = (iso: string) => new Date(iso).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * Every video of a pitch, grouped by the brief it was built from (remakes, edits and A/B builds of the same brief),
 * so earlier versions can be watched next to the current one. Liking one (one per brief) makes it the one shown first.
 */
export function FilmVersions({ groups }: { groups: VideoBriefGroup[] }) {
  const count = groups.reduce((n, g) => n + g.versions.length, 0);
  const [playing, setPlaying] = useState<number | null>(null);
  return (
    <details className="film-versions">
      <summary className="btn sm ghost">
        <Layers aria-hidden /> All versions ({count})
      </summary>
      {groups.map((g) => (
        <div key={g.briefJobId ?? "none"} className="film-versions-group">
          <p className="xs faint film-versions-brief">
            {g.briefJobId ? (
              <>
                <Link href={`/jobs/${g.briefJobId}`} className="link">
                  Brief #{g.briefJobId}
                </Link>
                {g.form ? ` · ${g.form}` : ""}
              </>
            ) : (
              "Made without a separate brief"
            )}
          </p>
          <ul className="film-versions-list">
            {g.versions.map((v) => (
              <Version key={v.id} v={v} playing={playing === v.id} onPlay={() => setPlaying(v.id)} />
            ))}
          </ul>
        </div>
      ))}
    </details>
  );
}

function Version({ v, playing, onPlay }: { v: VideoVersion; playing: boolean; onPlay: () => void }) {
  const model = v.model ? `${shortModel(v.model)}${v.effort ? ` ${v.effort}` : ""}${v.advisor ? ` + ${shortModel(v.advisor)} advisor` : ""}` : null;
  return (
    <li className={`film-version${v.current ? " current" : ""}`}>
      <div className="film-version-media">
        {playing ? (
          <video className="fl-film-player" src={`/videos/${v.file}`} poster={v.poster ? `/videos/${v.poster}` : undefined} controls autoPlay playsInline />
        ) : (
          <button type="button" className="film-version-poster" onClick={onPlay} aria-label={`Play version #${v.id}`}>
            {v.poster ? <img src={`/videos/${v.poster}`} alt="" loading="lazy" /> : null}
            <Play aria-hidden />
          </button>
        )}
      </div>
      <div className="film-version-info">
        <p className="small">
          <strong>#{v.id}</strong> · {v.kind}
          {v.current && (
            <span className="status good film-version-current" title="The version shown first on the pitch and in Reels">
              <CircleCheck aria-hidden /> Shown first
            </span>
          )}
        </p>
        {v.title && <p className="small">{v.title}</p>}
        <p className="xs faint">{[model, `${Math.round(v.durationSec)} s`, `agent ${usd(v.agentUsd)}`, v.mediaUsd ? `media ${usd(v.mediaUsd)}` : null, day(v.createdAt)].filter(Boolean).join(" · ")}</p>
        <div className="fl-film-actions">
          <VersionLike key={`${v.id}:${v.liked}`} initial={v.liked} action={likeVideoAction.bind(null, v.id)} />
          {v.jobId && (
            <Link href={`/jobs/${v.jobId}`} className="btn sm ghost">
              Job #{v.jobId}
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}
