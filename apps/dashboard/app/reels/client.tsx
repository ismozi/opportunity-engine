"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Info, MessageCircle, Play, Volume2, VolumeX } from "lucide-react";
import type { TasteSource, TasteVerdict } from "@oe/core";
import type { ActionResult } from "../actions";
import type { Reel, ReelVersion } from "../../lib/reels";
import { Dialog, TasteButtons, VersionLike } from "../components/client";
import { haptic } from "../components/feel";

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/**
 * Pitch videos as reels: one per screen, snapped, swiped or scrolled. The reel on screen plays and loops; the others
 * stop and rewind. Sound follows one switch for the whole feed (browsers may start it muted until you interact).
 * A reel with several versions of its film (remakes, edits, A/B builds) swipes left and right between them, starting
 * on the one you liked (else the latest); the heart likes the version on screen (one per brief).
 * Keys: ↓/J next, ↑/K previous, ←/→ other versions, Space pause, M sound, O open the pitch.
 */
type Rate = (opportunityId: number, verdict: TasteVerdict | null, source: TasteSource) => Promise<ActionResult>;
type Like = (videoId: number, liked: boolean) => Promise<ActionResult>;

export function ReelFeed({ reels, start, rate, like }: { reels: Reel[]; start: number; rate: Rate; like: Like }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(start);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [sheet, setSheet] = useState<Reel | null>(null);
  const mutedByBrowser = useCallback(() => setMuted(true), []);
  /** The version on screen per reel (pitch id → video id), by id: a like reorders the versions under it. */
  const [picked, setPicked] = useState<Record<number, number>>({});
  const turn = useCallback((reel: Reel | undefined, delta: number) => {
    if (!reel || reel.versions.length < 2) return;
    setPicked((p) => {
      const at = Math.max(0, reel.versions.findIndex((v) => v.id === p[reel.pitchId]));
      const next = Math.max(0, Math.min(reel.versions.length - 1, at + delta));
      if (next === at) return p;
      haptic("tick");
      return { ...p, [reel.pitchId]: reel.versions[next]!.id };
    });
  }, []);

  const go = useCallback(
    (i: number) => {
      const el = scroller.current?.children[Math.max(0, Math.min(reels.length - 1, i))] as HTMLElement | undefined;
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [reels.length],
  );

  useEffect(() => {
    (scroller.current?.children[start] as HTMLElement | undefined)?.scrollIntoView({ block: "start" });
  }, [start]);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.index));
      },
      { root, threshold: 0.6 },
    );
    for (const c of Array.from(root.children)) io.observe(c);
    return () => io.disconnect();
  }, [reels]);

  // A new reel starts playing, and the address follows it (a refresh or coming back from its details lands on it).
  const firstActive = useRef(true);
  useEffect(() => {
    setPaused(false);
    if (firstActive.current) firstActive.current = false;
    else haptic("tick"); // each reel lands with a tick
    const r = reels[active];
    if (r) window.history.replaceState(null, "", `?at=${r.oppId}`);
  }, [active, reels]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "j" || e.key === "ArrowDown" || e.key === "PageDown") go(active + 1);
      else if (k === "k" || e.key === "ArrowUp" || e.key === "PageUp") go(active - 1);
      else if (k === "l" || e.key === "ArrowRight") turn(reels[active], 1);
      else if (k === "h" || e.key === "ArrowLeft") turn(reels[active], -1);
      else if (e.key === " ") setPaused((p) => !p);
      else if (k === "m") setMuted((m) => !m);
      else if (k === "o" && reels[active]) window.location.assign(`/pitches/${reels[active]!.oppId}`);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, go, reels, sheet, turn]);

  return (
    <div className="reels-page">
      <div className="reels" ref={scroller} aria-label="Pitch videos">
        {reels.map((r, i) => (
          <section key={r.pitchId} className="reel" data-index={i} aria-label={`${r.product}, ${i + 1} of ${reels.length}`}>
            <ReelPlayer
              reel={r}
              active={i === active}
              load={Math.abs(i - active) <= 1}
              paused={paused || sheet !== null}
              muted={muted}
              onTogglePause={() => setPaused((p) => !p)}
              onToggleMute={() => setMuted((m) => !m)}
              onMutedByBrowser={mutedByBrowser}
              onQuotes={() => setSheet(r)}
              rate={rate}
              like={like}
              versionId={picked[r.pitchId]}
              onTurn={(d) => turn(r, d)}
            />
          </section>
        ))}
      </div>
      <div className="reels-nav" aria-label="Move between videos">
        <button type="button" className="reels-nav-btn" onClick={() => go(active - 1)} disabled={active === 0} aria-label="Previous video (K)" title="Previous (K)">
          <ChevronUp aria-hidden />
        </button>
        <span className="reels-count xs" aria-live="polite">
          {active + 1} / {reels.length}
        </span>
        <button type="button" className="reels-nav-btn" onClick={() => go(active + 1)} disabled={active >= reels.length - 1} aria-label="Next video (J)" title="Next (J)">
          <ChevronDown aria-hidden />
        </button>
      </div>

      <Dialog open={sheet !== null} onClose={() => setSheet(null)} title={sheet ? `${sheet.product}: the people asking` : undefined} description="From the sources Scout and Verify found. Open one to read it in context.">
        {sheet && (
          <div className="reel-sheet">
            {sheet.quotes.map((q) => (
              <figure key={q.url + q.text} className="their-words">
                <blockquote>{q.text}</blockquote>
                <figcaption>
                  <a href={q.url} target="_blank" rel="noreferrer">
                    {q.host}
                  </a>
                  {q.date ? ` · ${q.date}` : ""}
                  {!q.verified && " · not verified"}
                </figcaption>
              </figure>
            ))}
            {sheet.signals.length > 0 && (
              <ol className="signals">
                {sheet.signals.map((s) => (
                  <li key={s.url + s.text}>
                    <span>{s.text}</span>
                    <a href={s.url} target="_blank" rel="noreferrer" className="src">
                      {s.host}
                      {s.date ? ` · ${s.date}` : ""}
                    </a>
                  </li>
                ))}
              </ol>
            )}
            {sheet.quotes.length === 0 && sheet.signals.length === 0 && <p className="muted small">No quotes or signals were stored for this idea.</p>}
            <Link href={`/pitches/${sheet.oppId}`} className="btn primary block">
              See details
            </Link>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function ReelPlayer({
  reel,
  active,
  load,
  paused,
  muted,
  onTogglePause,
  onToggleMute,
  onMutedByBrowser,
  onQuotes,
  rate,
  like,
  versionId,
  onTurn,
}: {
  reel: Reel;
  active: boolean;
  load: boolean;
  paused: boolean;
  muted: boolean;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onMutedByBrowser: () => void;
  onQuotes: () => void;
  rate: Rate;
  like: Like;
  /** The version on screen; the first (liked, else latest) when unset or gone. */
  versionId: number | undefined;
  onTurn: (delta: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const [more, setMore] = useState(false);
  const playing = active && !paused;
  const versions = reel.versions.length ? reel.versions : [{ id: 0, video: reel.video, poster: reel.poster, durationSec: reel.durationSec, liked: false, briefKey: "none", kind: "Film", caption: null } satisfies ReelVersion];
  const versionIndex = Math.max(0, versions.findIndex((v) => v.id === versionId));
  const shown = versions[versionIndex]!;
  // Likes move within a brief at once (the server keeps one per brief too).
  const [liked, setLiked] = useState<Record<number, boolean>>(() => Object.fromEntries(versions.map((v) => [v.id, v.liked])));
  useEffect(() => setLiked(Object.fromEntries(reel.versions.map((v) => [v.id, v.liked]))), [reel.versions]);
  const onLike = (v: ReelVersion, on: boolean) =>
    setLiked((l) => {
      const next = { ...l, [v.id]: on };
      if (on) for (const o of versions) if (o.id !== v.id && o.briefKey === v.briefKey) next[o.id] = false;
      return next;
    });
  // A horizontal swipe on the film turns to another version (and isn't a tap); vertical moves stay the feed's.
  const swipe = useRef<{ x: number; y: number; swiped: boolean } | null>(null);
  const caption = shown.caption ?? reel.caption;

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.muted = muted;
    if (!playing) {
      v.pause();
      if (!active) {
        v.currentTime = 0;
        setMore(false);
      }
      return;
    }
    v.play().catch(() => {
      // Autoplay with sound was refused (no interaction yet): play muted and let the sound button turn it on.
      if (!v.muted) {
        onMutedByBrowser();
        v.muted = true;
        v.play().catch(() => {});
      }
    });
  }, [playing, active, muted, load, onMutedByBrowser, shown.id]);

  // The progress line under the video, smooth while it plays.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = video.current;
      if (v && fill.current && v.duration) fill.current.style.transform = `scaleX(${v.currentTime / v.duration})`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const commentCount = reel.quotes.length + reel.signals.length;

  return (
    <div className="reel-frame">
      <div
        className="reel-stage"
        onPointerDown={(e) => {
          swipe.current = { x: e.clientX, y: e.clientY, swiped: false };
        }}
        onPointerUp={(e) => {
          const s = swipe.current;
          if (!s || versions.length < 2) return;
          const dx = e.clientX - s.x;
          const dy = e.clientY - s.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            s.swiped = true;
            onTurn(dx < 0 ? 1 : -1);
          }
        }}
      >
        {load ? (
          <video key={shown.id} ref={video} className="reel-video reel-version-in" src={shown.video} poster={shown.poster ?? undefined} loop playsInline preload={active ? "auto" : "metadata"} aria-label={`Video for ${reel.product}${versions.length > 1 ? `, version ${versionIndex + 1} of ${versions.length}` : ""}`} />
        ) : (
          shown.poster && <img className="reel-video" src={shown.poster} alt="" />
        )}
        {versions.length > 1 && (
          <div className="reel-versions" aria-label="Versions of this film">
            <button type="button" className="reel-versions-btn" onClick={() => onTurn(-1)} disabled={versionIndex === 0} aria-label="Previous version (←)" title="Previous version (←)">
              <ChevronLeft aria-hidden />
            </button>
            <span className="reel-versions-label xs" aria-live="polite">
              {liked[shown.id] ? "♥ " : ""}
              {versionIndex + 1} / {versions.length} · {shown.kind}
            </span>
            <button type="button" className="reel-versions-btn" onClick={() => onTurn(1)} disabled={versionIndex >= versions.length - 1} aria-label="Next version (→)" title="Next version (→)">
              <ChevronRight aria-hidden />
            </button>
          </div>
        )}
        <button
          type="button"
          className="reel-tap"
          onClick={() => {
            if (swipe.current?.swiped) {
              swipe.current = null;
              return;
            }
            onTogglePause();
          }}
          aria-label={paused && active ? "Play" : "Pause"}
          aria-pressed={paused && active}
        >
          {paused && active && (
            <span className="reel-paused" aria-hidden>
              <Play />
            </span>
          )}
        </button>

        <div className="reel-scrim" aria-hidden />
        <div className="reel-info">
          <div className="reel-author">
            <span className="reel-avatar" aria-hidden>
              {reel.product.slice(0, 1).toUpperCase()}
            </span>
            <Link href={`/pitches/${reel.oppId}`} className="reel-handle">
              {reel.handle}
            </Link>
            <span className={`pill ${reel.decided || reel.chip.tone === "muted" ? "plain" : reel.chip.tone}`} title={reel.chip.title}>
              {reel.decided ?? reel.chip.label}
            </span>
          </div>
          <p className={`reel-caption ${more ? "open" : ""}`}>{caption}</p>
          {!more && caption.length > 90 && (
            <button type="button" className="reel-more" onClick={() => setMore(true)}>
              more
            </button>
          )}
          {reel.waiting && (
            <Link href={`/pitches/${reel.oppId}`} className="reel-waiting xs" transitionTypes={["nav-forward"]}>
              Waiting for your first look · Decide →
            </Link>
          )}
        </div>
        <div className="reel-progress" aria-hidden>
          <span ref={fill} />
        </div>
      </div>

      <div className="reel-rail">
        <TasteButtons initial={reel.taste} action={(v, src) => rate(reel.oppId, v, src)} source="reel" variant="reel" />
        {shown.id > 0 && versions.length > 1 && <VersionLike key={shown.id} initial={!!liked[shown.id]} action={(on) => like(shown.id, on)} onChange={(on) => onLike(shown, on)} variant="reel" />}
        <Link href={`/pitches/${reel.oppId}`} className="reel-act" title="See details (O)">
          <span className="reel-act-icon">
            <Info aria-hidden />
          </span>
          <span className="reel-act-label">Details</span>
        </Link>
        <button type="button" className="reel-act" onClick={onQuotes} title="The people asking for it">
          <span className="reel-act-icon">
            <MessageCircle aria-hidden />
          </span>
          <span className="reel-act-label">{commentCount}</span>
        </button>
        <button type="button" className="reel-act" onClick={onToggleMute} title={muted ? "Sound on (M)" : "Sound off (M)"} aria-label={muted ? "Turn sound on" : "Turn sound off"} aria-pressed={!muted}>
          <span className="reel-act-icon">{muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}</span>
          <span className="reel-act-label">{muted ? "Muted" : "Sound"}</span>
        </button>
        <a href={`${shown.video}?download`} download className="reel-act" title="Download the MP4">
          <span className="reel-act-icon">
            <Download aria-hidden />
          </span>
          <span className="reel-act-label">MP4</span>
        </a>
      </div>
    </div>
  );
}
