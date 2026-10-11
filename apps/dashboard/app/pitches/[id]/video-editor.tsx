"use client";

import { useRef, useState, useTransition, type PointerEvent } from "react";
import Link from "next/link";
import { Circle, LoaderCircle, Pause, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import type { VideoCircle, VideoFeedback } from "@oe/core";
import { editVideoAction } from "../../actions";
import { Dialog, toast } from "../../components/client";
import { haptic } from "../../components/feel";

const stamp = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;

export function VideoEditor({ videoId, src, poster, title, duration, busy }: { videoId: number; src: string; poster?: string; title: string; duration: number; busy: boolean }) {
  const main = useRef<HTMLVideoElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const openingTime = useRef(0);
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const [circleMode, setCircleMode] = useState(false);
  const [circle, setCircle] = useState<VideoCircle>();
  const [comment, setComment] = useState("");
  const [draftTime, setDraftTime] = useState<number | null>(null);
  const [notes, setNotes] = useState<VideoFeedback[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [jobId, setJobId] = useState<number>();
  const [pending, apply] = useTransition();
  const hasDraft = !!comment.trim() || !!circle;
  const total = notes.length + (comment.trim() ? 1 : 0);

  function pauseHere() {
    const p = player.current;
    p?.pause();
    const at = Math.min(duration, p?.currentTime ?? time);
    setTime(at);
    return at;
  }
  function beginNote() {
    const at = pauseHere();
    setDraftTime((t) => t ?? at);
    setSelected(null);
  }
  function seek(at: number) {
    if (hasDraft || pending) return;
    player.current?.pause();
    if (player.current) player.current.currentTime = at;
    setTime(at);
    setDraftTime(null);
    setCircleMode(false);
    setSelected(null);
  }
  function saveNote() {
    if (!comment.trim() || total > 30) return;
    setNotes((ns) => [...ns, { at_sec: draftTime ?? time, comment: comment.trim(), ...(circle ? { circle } : {}) }]);
    setComment("");
    setCircle(undefined);
    setDraftTime(null);
    setCircleMode(false);
    setError("");
    haptic("tick");
  }
  function point(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  }
  function draw(e: PointerEvent<SVGSVGElement>) {
    if (!start.current) return;
    const p = point(e), a = start.current;
    setCircle({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), width: Math.abs(p.x - a.x), height: Math.abs(p.y - a.y) });
  }
  const shown = circle ?? (selected !== null && Math.abs(time - (notes[selected]?.at_sec ?? -1)) < 0.06 ? notes[selected]?.circle : undefined);
  const close = () => { if (!pending) { player.current?.pause(); setOpen(false); } };

  return (
    <div className="fl-film-watch">
      <video ref={main} className="fl-film-player" src={src} poster={poster} controls playsInline preload="metadata" aria-label={title} />
      <button type="button" className="btn sm" disabled={busy} onClick={() => {
        main.current?.pause();
        openingTime.current = main.current?.currentTime ?? 0;
        setTime(openingTime.current);
        setReady(false);
        setSeeking(false);
        setPlaying(false);
        setError("");
        setSelected(null);
        setOpen(true);
      }}><Pencil aria-hidden /> Edit video</button>
      {jobId && <Link className="link small" href={`/jobs/${jobId}`}>Watch Video Editing job</Link>}
      <Dialog open={open} onClose={close} wide title="Edit video" description="Play, pause, and leave a note. To point at something, drag a circle over the paused frame. Every note is tied to this video's time." footer={
        <>
          <button className="btn" type="button" disabled={pending} onClick={close}>Close</button>
          <button className="btn primary" type="button" disabled={pending || busy || !total || total > 30 || (!!circle && (!comment.trim() || !circle.width || !circle.height))} onClick={() => apply(async () => {
            player.current?.pause();
            const submitted = [...notes, ...(comment.trim() ? [{ at_sec: draftTime ?? time, comment: comment.trim(), ...(circle ? { circle } : {}) }] : [])];
            setError("");
            try {
              const res = await editVideoAction({ videoId, notes: submitted });
              if (!res.ok) { setError(res.error); toast({ title: res.error, tone: "crit" }); return; }
              haptic("success");
              toast({ title: res.message ?? "Video Editing queued", tone: "good" });
              setJobId(res.jobId);
              setNotes([]); setComment(""); setCircle(undefined); setDraftTime(null); setCircleMode(false); setOpen(false);
            } catch {
              const message = "Couldn't submit edits. Your notes are still here; try Apply again.";
              setError(message); toast({ title: message, tone: "crit" });
            }
          })}>{pending ? <LoaderCircle className="spin" aria-hidden /> : <Pencil aria-hidden />} {pending ? "Applying…" : `Apply${total ? ` (${total})` : ""}`}</button>
        </>
      }>
        <div className="video-edit-grid">
          <div className="video-edit-playback">
            <div className="video-edit-frame">
              <video ref={player} src={src} poster={poster} playsInline preload="auto" aria-label="Video to edit" onLoadedMetadata={() => {
                if (player.current) player.current.currentTime = draftTime ?? openingTime.current;
              }} onLoadedData={() => setReady(true)} onSeeking={() => setSeeking(true)} onSeeked={() => setSeeking(false)} onError={() => { setReady(false); setError("Video couldn't load. Close the editor and try again."); }} onTimeUpdate={() => setTime(Math.min(duration, player.current?.currentTime ?? 0))} onPlay={() => { setPlaying(true); setSelected(null); }} onPause={() => setPlaying(false)} />
              <svg className={`video-edit-marks${circleMode && !playing && !pending && ready && !seeking ? " drawing" : ""}`} viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Circle an area of the paused video" onPointerDown={(e) => {
                if (!circleMode || playing || pending || !ready || seeking || e.button !== 0) return;
                e.preventDefault(); beginNote(); start.current = point(e); e.currentTarget.setPointerCapture(e.pointerId); setCircle(undefined);
              }} onPointerMove={draw} onPointerUp={(e) => {
                if (!start.current) return;
                const a = start.current, p = point(e);
                draw(e); start.current = null;
                if (Math.abs(p.x - a.x) < 0.01 || Math.abs(p.y - a.y) < 0.01) setCircle(undefined);
                if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
              }} onPointerCancel={() => { start.current = null; setCircle(undefined); }}>
                {shown && !seeking && <ellipse cx={(shown.x + shown.width / 2) * 100} cy={(shown.y + shown.height / 2) * 100} rx={shown.width * 50} ry={shown.height * 50} vectorEffect="non-scaling-stroke" />}
              </svg>
            </div>
            <div className="video-edit-controls">
              <button className="btn sm" type="button" disabled={pending || hasDraft} aria-label={playing ? "Pause video" : "Play video"} onClick={() => {
                if (playing) pauseHere();
                else { setDraftTime(null); setCircleMode(false); void player.current?.play().catch(() => setError("Video couldn't play. Try again.")); }
              }}>{playing ? <Pause aria-hidden /> : <Play aria-hidden />}</button>
              <span className="mono small" aria-live="off">{stamp(time)} / {stamp(duration)}</span>
              <input aria-label="Video time" type="range" min="0" max={duration} step="0.01" value={time} disabled={pending || hasDraft} onChange={(e) => seek(Number(e.target.value))} />
            </div>
          </div>
          <div className="video-edit-feedback">
            <div className="row wrap">
              <button type="button" className={`btn sm${circleMode ? " active" : ""}`} aria-pressed={circleMode} disabled={pending || !ready || seeking || notes.length >= 30} onClick={() => { beginNote(); setCircleMode((v) => !v); }}><Circle aria-hidden /> Circle something</button>
              {circle && <button type="button" className="btn sm ghost" disabled={pending} onClick={() => setCircle(undefined)}><X aria-hidden /> Clear circle</button>}
            </div>
            <label className="lbl" htmlFor={`video-comment-${videoId}`}>Comment at {stamp(draftTime ?? time)} {circle ? "· circled area" : "· no circle needed"}</label>
            <textarea id={`video-comment-${videoId}`} className="input" rows={3} maxLength={2000} value={comment} disabled={pending || !ready || seeking || notes.length >= 30} placeholder="What should change here?" onFocus={beginNote} onChange={(e) => { beginNote(); setComment(e.target.value); }} />
            <button type="button" className="btn sm" disabled={pending || !comment.trim() || total > 30 || (!!circle && (!circle.width || !circle.height))} onClick={saveNote}><Plus aria-hidden /> Add note</button>
            <p className="faint xs">{hasDraft ? "Add your note to keep playing or seeking. Apply also includes the comment you're writing." : circleMode ? "Drag around the area, then describe what to change." : "Comments about sound, timing or the whole shot don't need a circle."}</p>
            <div className="video-edit-notes" aria-label="Timestamped feedback">
              {notes.length === 0 ? <p className="small muted">No notes yet. Pause at a moment you want changed.</p> : notes.map((n, i) => (
                <div className="video-edit-note" key={i}>
                  <button className="video-edit-time mono small" type="button" disabled={pending || hasDraft} onClick={() => { seek(n.at_sec); setSelected(i); }}>{stamp(n.at_sec)}{n.circle ? " · circle" : " · comment"}</button>
                  <p className="small">{n.comment}</p>
                  <button type="button" className="btn icon sm ghost" aria-label={`Remove note ${i + 1}`} disabled={pending} onClick={() => { setNotes((ns) => ns.filter((_, j) => j !== i)); setSelected(null); }}><Trash2 aria-hidden /></button>
                </div>
              ))}
            </div>
            <p className="faint xs">Apply runs Video Editing using the model chosen on Harnesses. The current film stays here until the edit is ready.</p>
            {error && <p className="form-message err" role="alert">{error}</p>}
          </div>
        </div>
      </Dialog>
    </div>
  );
}
