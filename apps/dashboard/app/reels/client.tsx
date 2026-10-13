"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Ellipsis, Info, Maximize, MessageCircle, Pencil, RefreshCw, Sparkles, Play, Volume2, VolumeX } from "lucide-react";
import type { TasteSource, TasteVerdict } from "@oe/core";
import type { ActionResult } from "../actions";
import type { Reel, ReelVersion } from "../../lib/reels";
import { REEL_BUCKETS, type ReelBucket } from "../../lib/meta";
import { ActionButton, Dialog, TasteButtons, VersionLike } from "../components/client";
import { rerunFilmAction } from "../actions";
import { VideoEditor } from "./video-editor";
import { ReelDecision } from "./decision";
import { haptic } from "../components/feel";

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
const usd = (n: number) => `$${n.toFixed(2)}`;
const shortModel = (m: string) => m.replace(/^claude-/, "").replace(/-(\d+)-(\d+)$/, " $1.$2");
const day = (iso: string) => new Date(iso).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * Pitch videos as reels, laid out like Instagram's: the film fills the frame, a few outline icons on the right, the
 * name and one line of caption at the bottom left. One per screen, snapped, swiped or scrolled; the reel on screen plays
 * and loops, the others stop and rewind. Sound follows one switch for the whole feed.
 * A reel with several versions of its film (remakes, edits, A/B builds) swipes left and right between them (dots at
 * the top), starting on the one you liked (else the latest); the heart likes the version on screen (one per brief).
 * ⋯ shows what the version cost and the rest (details, MP4, hide the UI). Press and hold the film to see it alone;
 * "Hide UI" keeps it that way, full screen, until a tap.
 * The switch at the top picks the list: New (undecided), Validated or Passed. A reel you decide on stays where it is
 * until you switch lists or leave, so the decision's answer stays on screen.
 * Keys: ↓/J next, ↑/K previous, ←/→ other versions, Space pause, M sound, F hide the UI, I info, O open the pitch.
 */
type Rate = (opportunityId: number, verdict: TasteVerdict | null, source: TasteSource) => Promise<ActionResult>;
type Like = (videoId: number, liked: boolean) => Promise<ActionResult>;

export function ReelFeed({ reels: all, bucket, at, rate, like }: { reels: Reel[]; bucket: ReelBucket; at?: number; rate: Rate; like: Like }) {
  const [show, setShow] = useState(bucket);
  const lastBucket = useRef(bucket);
  useLayoutEffect(() => {
    // A link with another ?show= (or ?at= in another list) switches; a cached tab coming back keeps its list.
    if (lastBucket.current !== bucket) setShow(bucket);
    lastBucket.current = bucket;
  }, [bucket]);
  /** Reels shown in this list keep their place after a decision moves them to another one, until the list changes. */
  const kept = useRef<{ show: ReelBucket; ids: Set<number> }>({ show, ids: new Set() });
  const reels = useMemo(() => {
    const k = kept.current;
    if (k.show !== show) kept.current = { show, ids: new Set() };
    const list = all.filter((r) => r.bucket === show || kept.current.ids.has(r.oppId));
    kept.current.ids = new Set(list.map((r) => r.oppId));
    return list;
  }, [all, show]);
  const counts = useMemo(() => Object.fromEntries(REEL_BUCKETS.map((b) => [b.key, all.filter((r) => r.bucket === b.key).length])) as Record<ReelBucket, number>, [all]);
  const start = Math.max(0, reels.findIndex((r) => r.oppId === at));
  const page = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(start);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [quotes, setQuotes] = useState<Reel | null>(null);
  const [info, setInfo] = useState<{ reel: Reel; version: ReelVersion; index: number; at: number } | null>(null);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [editors, setEditors] = useState<Record<number, { reel: Reel; version: ReelVersion; at: number }>>({});
  /** The UI hidden: the film alone (full screen where the browser allows) until a tap, F or Esc. */
  const [bare, setBare] = useState(false);
  const mutedByBrowser = useCallback(() => setMuted(true), []);
  /** The version on screen per reel (pitch id → video id), by id: a like reorders the versions under it. */
  const [picked, setPicked] = useState<Record<number, number>>({});
  const turn = useCallback((reel: Reel | undefined, delta: number) => {
    if (!reel || reel.versions.length < 2) return;
    setPicked((p) => {
      const at = Math.max(0, reel.versions.findIndex((v) => v.id === p[reel.oppId]));
      const next = Math.max(0, Math.min(reel.versions.length - 1, at + delta));
      if (next === at) return p;
      haptic("tick");
      return { ...p, [reel.oppId]: reel.versions[next]!.id };
    });
  }, []);

  const hideUi = useCallback((on: boolean) => {
    setBare(on);
    try {
      if (on && !document.fullscreenElement) void page.current?.requestFullscreen?.().catch(() => {});
      if (!on && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    } catch {
      // no Fullscreen API (some WebViews): the UI is hidden all the same
    }
  }, []);
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setBare(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const go = useCallback(
    (i: number) => {
      const el = scroller.current?.children[Math.max(0, Math.min(reels.length - 1, i))] as HTMLElement | undefined;
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [reels.length],
  );

  // Hiding or showing the UI changes every reel's height: stay on the same reel.
  const activeIdea = useRef<number | undefined>(reels[start]?.oppId);
  const activeRef = useRef(active);
  const lastAt = useRef(at);
  activeRef.current = active;
  useLayoutEffect(() => {
    // An explicit ?at= link still selects its idea; simply showing a cached tab must not reset the feed.
    if (lastAt.current !== at && at !== undefined) activeIdea.current = at;
    lastAt.current = at;
  }, [at]);
  const switchTo = (b: ReelBucket) => {
    if (b === show) return;
    haptic("tick");
    activeIdea.current = all.find((r) => r.bucket === b)?.oppId;
    activeRef.current = 0;
    setActive(0);
    setShow(b);
  };
  // Activity hides cached tabs rather than removing them. Stop global chrome and transient sheets while hidden;
  // keep version selection, editor drafts, sound and the active idea for when the tab returns.
  useLayoutEffect(() => {
    document.documentElement.dataset.reels = "true";
    return () => {
      delete document.documentElement.dataset.reels;
      setQuotes(null); setInfo(null); setEditId(null); setDecisionOpen(false); setBare(false);
    };
  }, []);
  useLayoutEffect(() => {
    const at = reels.findIndex((r) => r.oppId === activeIdea.current);
    const index = at >= 0 ? at : activeRef.current;
    (scroller.current?.children[index] as HTMLElement | undefined)?.scrollIntoView({ block: "start" });
    if (index !== activeRef.current) setActive(index);
  }, [bare, reels]);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) {
          const at = Number((e.target as HTMLElement).dataset.index);
          activeIdea.current = reels[at]?.oppId; setActive(at);
        }
      },
      { root, threshold: 0.6 },
    );
    for (const c of Array.from(root.children)) io.observe(c);
    return () => io.disconnect();
  }, [reels]);

  // A new reel starts playing, and the address follows it (a refresh or coming back from its details lands on it).
  const lastActive = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (lastActive.current !== active) {
      setPaused(false);
      if (lastActive.current !== undefined) haptic("tick");
      lastActive.current = active;
    }
    const r = reels[active];
    window.history.replaceState(null, "", `?show=${show}${r ? `&at=${r.oppId}` : ""}`);
  }, [active, show, reels]);

  const versionOf = useCallback(
    (r: Reel) => {
      const index = Math.max(0, r.versions.findIndex((v) => v.id === picked[r.oppId]));
      return { version: r.versions[index], index };
    },
    [picked],
  );
  const openInfo = useCallback(
    (r: Reel | undefined) => {
      const { version, index } = r ? versionOf(r) : { version: undefined, index: 0 };
      if (r && version) setInfo({ reel: r, version, index, at: scroller.current?.querySelector<HTMLVideoElement>(`section[data-index="${active}"] video`)?.currentTime ?? 0 });
    },
    [versionOf, active],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (quotes || info || editId !== null || decisionOpen || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "j" || e.key === "ArrowDown" || e.key === "PageDown") go(active + 1);
      else if (k === "k" || e.key === "ArrowUp" || e.key === "PageUp") go(active - 1);
      else if (k === "l" || e.key === "ArrowRight") turn(reels[active], 1);
      else if (k === "h" || e.key === "ArrowLeft") turn(reels[active], -1);
      else if (e.key === " ") setPaused((p) => !p);
      else if (k === "m") setMuted((m) => !m);
      else if (k === "f") hideUi(!bare);
      else if (e.key === "Escape" && bare) hideUi(false);
      else if (k === "i") openInfo(reels[active]);
      else if (k === "o" && reels[active]) window.location.assign(`/pitches/${reels[active]!.oppId}`);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, bare, go, hideUi, info, openInfo, quotes, reels, turn, editId, decisionOpen]);

  const sheetOpen = quotes !== null || info !== null || editId !== null || decisionOpen;
  const emptyText = REEL_BUCKETS.find((b) => b.key === show)?.empty;
  return (
    <div className={`reels-page${bare ? " bare" : ""}`} ref={page}>
      <div className="reels-switch" role="group" aria-label="Which films">
        {REEL_BUCKETS.map((b) => (
          <button key={b.key} type="button" aria-pressed={show === b.key} onClick={() => switchTo(b.key)} title={`${b.label}: ${counts[b.key]}`}>
            {b.label}
            {counts[b.key] > 0 && b.key === "new" && <span className="reels-switch-count">{counts[b.key]}</span>}
          </button>
        ))}
      </div>
      {reels.length === 0 && (
        <div className="reels-empty" role="status">
          <p>{emptyText}</p>
        </div>
      )}
      <div className="reels" ref={scroller} aria-label="Idea films">
        {reels.map((r, i) => (
          <section key={r.oppId} className="reel" data-index={i} aria-label={`${r.product}, ${i + 1} of ${reels.length}`}>
            <ReelPlayer
              reel={r}
              active={i === active}
              load={Math.abs(i - active) <= 1}
              paused={paused || sheetOpen}
              muted={muted}
              bare={bare}
              onTogglePause={() => setPaused((p) => !p)}
              onToggleMute={() => setMuted((m) => !m)}
              onShowUi={() => hideUi(false)}
              onMutedByBrowser={mutedByBrowser}
              onQuotes={() => setQuotes(r)}
              onInfo={() => openInfo(r)}
              rate={rate}
              like={like}
              versionId={picked[r.oppId]}
              onTurn={(d) => turn(r, d)}
              onDecisionModal={setDecisionOpen}
            />
          </section>
        ))}
      </div>
      <div className="reels-nav" aria-label="Move between videos">
        <button type="button" className="reels-nav-btn" onClick={() => go(active - 1)} disabled={active === 0} aria-label="Previous video (K)" title="Previous (K)">
          <ChevronUp aria-hidden />
        </button>
        <button type="button" className="reels-nav-btn" onClick={() => go(active + 1)} disabled={active >= reels.length - 1} aria-label="Next video (J)" title="Next (J)">
          <ChevronDown aria-hidden />
        </button>
      </div>

      <Dialog open={info !== null} onClose={() => setInfo(null)} title={info?.reel.product} description={info && info.reel.versions.length > 1 ? `Version ${info.index + 1} of ${info.reel.versions.length} · ${info.version.kind}` : "This film"}>
        {info && <InfoSheet reel={reels.find((r) => r.oppId === info.reel.oppId) ?? info.reel} version={info.version} onEdit={() => {
          const selected = info;
          setEditors((e) => ({ ...e, [selected.version.id]: selected }));
          setInfo(null); setEditId(selected.version.id); haptic("tap");
        }} onHideUi={() => {
          setInfo(null);
          hideUi(true);
        }} />}
      </Dialog>

      {Object.values(editors).map((e) => <VideoEditor key={e.version.id} videoId={e.version.id} src={e.version.video} poster={e.version.poster ?? undefined} title={`${e.reel.product} · ${e.version.kind}`} duration={e.version.durationSec} busy={!!reels.find((r) => r.oppId === e.reel.oppId)?.job} open={editId === e.version.id} onClose={() => setEditId(null)} initialTime={e.at} />)}

      <Dialog open={quotes !== null} onClose={() => setQuotes(null)} title={quotes ? `${quotes.product}: the people asking` : undefined} description="From the research sources. Open one to read it in context.">
        {quotes && (
          <div className="reel-sheet">
            {quotes.quotes.map((q) => (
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
            {quotes.signals.length > 0 && (
              <ol className="signals">
                {quotes.signals.map((s) => (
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
            {quotes.quotes.length === 0 && quotes.signals.length === 0 && <p className="muted small">No quotes or signals were stored for this idea.</p>}
            <Link href={`/pitches/${quotes.oppId}`} className="btn primary block">
              See details
            </Link>
          </div>
        )}
      </Dialog>
    </div>
  );
}

/** ⋯: what the version on screen cost and how it was made, then the rest of what a reel can do. */
function InfoSheet({ reel, version, onHideUi, onEdit }: { reel: Reel; version: ReelVersion; onHideUi: () => void; onEdit: () => void }) {
  const model = version.model ? `${shortModel(version.model)}${version.effort ? ` · ${version.effort}` : ""}${version.advisor ? ` + ${shortModel(version.advisor)} advisor` : ""}` : "—";
  return (
    <div className="reel-sheet">
      <dl className="reel-cost">
        <dt>Model</dt>
        <dd>{model}</dd>
        <dt>Agent runs</dt>
        <dd title="At API prices; on a subscription it is a share of your plan's usage, not a charge">{usd(version.agentUsd)}</dd>
        <dt>Generated media</dt>
        <dd>{usd(version.mediaUsd)}</dd>
        <dt>Total</dt>
        <dd>
          <strong>{usd(version.agentUsd + version.mediaUsd)}</strong>
        </dd>
        <dt>Length</dt>
        <dd>{Math.round(version.durationSec)} s</dd>
        <dt>Made</dt>
        <dd>{day(version.createdAt)}</dd>
      </dl>
      <p className="xs faint">Agent runs at API prices: on a subscription they use your plan&apos;s quota instead of being charged.</p>
      {reel.job && <p className="small muted" role="status">{reel.job.stage === "video_edit" ? "Editing this film" : reel.job.stage === "film_brief" ? "Finding its new film" : "Building its film"} · {reel.job.status.replace(/_/g, " ")} · <Link href={`/jobs/${reel.job.id}`} className="link">Watch job</Link></p>}
      <div className="reel-sheet-actions">
        <button type="button" className="btn" disabled={!!reel.job || !version.editable || reel.status === "final"} onClick={onEdit}><Pencil aria-hidden /> Edit this version</button>
        <ActionButton action={rerunFilmAction.bind(null, version.id, "build")} className="btn" disabled={!!reel.job || !version.hasBrief || reel.status === "final"} icon={<RefreshCw aria-hidden />} confirm={{ title: "Rebuild this brief?", body: "Make another version from this film's saved Film brief, using the Video model on Harnesses. Uses quota and the usual media budget; the current film stays until the new version passes its checks.", confirmLabel: "Rebuild" }}>Rebuild this brief</ActionButton>
        <ActionButton action={rerunFilmAction.bind(null, version.id, "film")} className="btn" disabled={!!reel.job || reel.status === "final"} icon={<Sparkles aria-hidden />} confirm={{ title: "Find a new film?", body: "Run Film brief and then Video for this idea, using their models on Harnesses. Uses quota and the usual media budget; all existing versions are kept.", confirmLabel: "Find and build" }}>Find a new film</ActionButton>
        {!version.hasBrief && <p className="xs faint">This version predates Film brief. Find a new film to give it one.</p>}
        <Link href={`/pitches/${reel.oppId}`} className="btn primary">
          <Info aria-hidden /> See details
        </Link>
        <a href={`${version.video}?download`} download className="btn">
          <Download aria-hidden /> MP4
        </a>
        <button type="button" className="btn" onClick={onHideUi}>
          <Maximize aria-hidden /> Hide UI
        </button>
      </div>
    </div>
  );
}

function ReelPlayer({
  reel,
  active,
  load,
  paused,
  muted,
  bare,
  onTogglePause,
  onToggleMute,
  onShowUi,
  onMutedByBrowser,
  onQuotes,
  onInfo,
  rate,
  like,
  versionId,
  onTurn,
  onDecisionModal,
}: {
  reel: Reel;
  active: boolean;
  load: boolean;
  paused: boolean;
  muted: boolean;
  bare: boolean;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onShowUi: () => void;
  onMutedByBrowser: () => void;
  onQuotes: () => void;
  onInfo: () => void;
  rate: Rate;
  like: Like;
  /** The version on screen; the first (liked, else latest) when unset or gone. */
  versionId: number | undefined;
  onTurn: (delta: number) => void;
  onDecisionModal: (open: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const [more, setMore] = useState(false);
  /** Pressing and holding the film hides the UI while held (and pauses nothing). */
  const [held, setHeld] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  const playing = active && !paused;
  const versions = reel.versions.length
    ? reel.versions
    : [{ id: 0, video: reel.video, poster: reel.poster, durationSec: reel.durationSec, liked: false, briefKey: "none", kind: "Film", caption: null, model: null, effort: null, advisor: null, agentUsd: 0, mediaUsd: 0, createdAt: "", hasBrief: false, editable: false } satisfies ReelVersion];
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
  const gesture = useRef<{ x: number; y: number; consumed: boolean } | null>(null);
  const caption = shown.caption ?? reel.caption;
  const captionVersion = useRef(shown.id);
  useEffect(() => {
    if (captionVersion.current !== shown.id) setMore(false);
    captionVersion.current = shown.id;
  }, [shown.id]);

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
    let hidden = false;
    v.play().then(() => { if (hidden) v.pause(); }).catch(() => {
      // Autoplay with sound was refused (no interaction yet): play muted and let the sound button turn it on.
      if (!hidden && !v.muted) {
        onMutedByBrowser();
        v.muted = true;
        v.play().then(() => { if (hidden) v.pause(); }).catch(() => {});
      }
    });
    // Hidden cached videos must be silent; preserve their playback position for returning to Reels.
    return () => { hidden = true; v.pause(); };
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

  const endHold = () => {
    window.clearTimeout(holdTimer.current);
    setHeld(false);
  };
  const commentCount = reel.quotes.length + reel.signals.length;

  return (
    <div className={`reel-frame${held ? " held" : ""}`}>
      <div
        className="reel-stage"
        onPointerDown={(e) => {
          gesture.current = { x: e.clientX, y: e.clientY, consumed: false };
          window.clearTimeout(holdTimer.current);
          holdTimer.current = window.setTimeout(() => {
            if (gesture.current) gesture.current.consumed = true;
            setHeld(true);
            haptic("tick");
          }, 350);
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (g && !held && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 10) window.clearTimeout(holdTimer.current);
        }}
        onPointerUp={(e) => {
          endHold();
          const g = gesture.current;
          if (!g || versions.length < 2) return;
          const dx = e.clientX - g.x;
          const dy = e.clientY - g.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            g.consumed = true;
            onTurn(dx < 0 ? 1 : -1);
          }
        }}
        onPointerCancel={endHold}
        onContextMenu={(e) => e.preventDefault()}
      >
        {load ? (
          <video key={shown.id} ref={video} className="reel-video reel-version-in" src={shown.video} poster={shown.poster ?? undefined} loop playsInline preload={active ? "auto" : "metadata"} aria-label={`Video for ${reel.product}${versions.length > 1 ? `, version ${versionIndex + 1} of ${versions.length}` : ""}`} />
        ) : (
          shown.poster && <img className="reel-video" src={shown.poster} alt="" />
        )}
        <button
          type="button"
          className="reel-tap"
          onClick={() => {
            if (gesture.current?.consumed) {
              gesture.current = null;
              return;
            }
            if (bare) onShowUi();
            else onTogglePause();
          }}
          aria-label={bare ? "Show the UI" : paused && active ? "Play" : "Pause"}
          aria-pressed={!bare && paused && active}
        >
          {paused && active && !bare && (
            <span className="reel-paused" aria-hidden>
              <Play />
            </span>
          )}
        </button>

        <div className="reel-ui">
          {versions.length > 1 && (
            <>
              <div className="reel-dots" aria-live="polite" aria-label={`Version ${versionIndex + 1} of ${versions.length}: ${shown.kind}${liked[shown.id] ? ", your favourite" : ""}`}>
                {versions.map((v, i) => (
                  <span key={v.id} className={`reel-dot${i === versionIndex ? " on" : ""}${liked[v.id] ? " fave" : ""}`} />
                ))}
              </div>
              <button type="button" className="reel-turn prev" onClick={() => onTurn(-1)} disabled={versionIndex === 0} aria-label="Previous version (←)" title="Previous version (←)">
                <ChevronLeft aria-hidden />
              </button>
              <button type="button" className="reel-turn next" onClick={() => onTurn(1)} disabled={versionIndex >= versions.length - 1} aria-label="Next version (→)" title="Next version (→)">
                <ChevronRight aria-hidden />
              </button>
            </>
          )}
          <button type="button" className="reel-sound" onClick={onToggleMute} aria-label={muted ? "Turn sound on (M)" : "Turn sound off (M)"} aria-pressed={!muted} title={muted ? "Sound on (M)" : "Sound off (M)"}>
            {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
          </button>
          <div className="reel-scrim" aria-hidden />
          <div className={`reel-info${more ? " expanded" : ""}`}>
            <div className="reel-author">
              <Link href={`/pitches/${reel.oppId}`} className="reel-handle">
                {reel.handle}
              </Link>
              <span className="reel-tag" title={reel.chip.title}>
                {reel.decided ?? reel.chip.label}
              </span>
            </div>
            <button type="button" className={`reel-caption ${more ? "open" : ""}`} aria-expanded={more}
              onClick={() => { setMore((m) => !m); haptic("tick"); }}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onPointerMove={(e) => e.stopPropagation()}
              onKeyDown={(e) => { if ([" ", "Enter", "ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(e.key)) e.stopPropagation(); }}>
              {caption}
            </button>
            <ReelDecision reel={reel} videoId={shown.id} onModal={onDecisionModal} />
            {reel.job && <Link href={`/jobs/${reel.job.id}`} className="reel-waiting xs">{reel.job.stage === "video_edit" ? "Editing" : reel.job.stage === "film_brief" ? "Finding a new film" : "Building"} · {reel.job.status.replace(/_/g, " ")} →</Link>}
          </div>
        </div>
        <div className="reel-progress" aria-hidden>
          <span ref={fill} />
        </div>
      </div>

      <div className="reel-rail">
        <TasteButtons initial={reel.taste} action={(v, src) => rate(reel.oppId, v, src)} source="reel" variant="reel" />
        {shown.id > 0 && <VersionLike key={shown.id} initial={!!liked[shown.id]} action={(on) => like(shown.id, on)} onChange={(on) => onLike(shown, on)} variant="reel" />}
        <button type="button" className="reel-act" onClick={onQuotes} title="The people asking for it" aria-label={`The people asking for it (${commentCount})`}>
          <span className="reel-act-icon">
            <MessageCircle aria-hidden />
          </span>
          <span className="reel-act-count">{commentCount}</span>
        </button>
        <button type="button" className="reel-act" onClick={onInfo} title="Cost and more (I)" aria-label="What this version cost, and more">
          <span className="reel-act-icon">
            <Ellipsis aria-hidden />
          </span>
        </button>
      </div>
    </div>
  );
}
