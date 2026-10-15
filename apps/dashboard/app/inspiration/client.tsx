"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bookmark, Check, Download, ExternalLink, Images, LoaderCircle, Pencil, Plus, RefreshCw, Search, Video } from "lucide-react";
import type { InspirationItem, InspirationMedia } from "@oe/core";
import { ActionButton, Dialog, RelTime, toast } from "../components/client";
import { EmptyState } from "../components/ui";
import { haptic } from "../components/feel";
import { importBookmarks, saveReferenceNotes, selectReference } from "./actions";

const ping = () => window.postMessage({ source: "oe-inspiration", type: "ping" }, window.location.origin);

export function InspirationLibrary({ items, lastImport }: { items: InspirationItem[]; lastImport: string | null }) {
  const [view, setView] = useState<"library" | "bookmarks">("library");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [limit, setLimit] = useState(48);
  const [connected, setConnected] = useState(false);
  const [setup, setSetup] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<InspirationItem | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const router = useRouter();
  useEffect(() => {
    const receive = async (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin || event.data?.source !== "oe-bookmark-extension") return;
      if (event.data.type === "ready") { setConnected(true); return; }
      if (event.data.type !== "result" || !pending.current || event.data.requestId !== pending.current) return;
      pending.current = null;
      clearTimeout(timer.current);
      try {
        if (!event.data.ok) throw new Error(typeof event.data.error === "string" ? event.data.error.slice(0, 500) : "Couldn't read your bookmarks.");
        const result = await importBookmarks({ posts: event.data.posts });
        if (!result.ok) throw new Error(result.error);
        setError(null); setView("bookmarks"); setLimit(48);
        haptic("success"); toast({ title: result.message ?? "Bookmarks imported" });
        router.refresh();
      } catch (err) {
        const message = (err as Error).message || "Import failed. Try again.";
        setError(message); toast({ tone: "crit", title: "Couldn't import bookmarks", description: message });
      } finally { setSyncing(false); }
    };
    const check = () => ping();
    window.addEventListener("message", receive);
    window.addEventListener("focus", check);
    const checks = [0, 500, 1500].map((ms) => setTimeout(check, ms));
    const node = root.current;
    return () => {
      window.removeEventListener("message", receive); window.removeEventListener("focus", check);
      checks.forEach(clearTimeout); clearTimeout(timer.current); pending.current = null; setSyncing(false);
      node?.querySelectorAll("video").forEach((v) => v.pause());
    };
  }, [router]);
  const sync = (mode: "recent" | "continue") => {
    if (!connected) { setSetup(true); return; }
    if (syncing) return;
    const requestId = crypto.randomUUID(); pending.current = requestId; setSyncing(true); setError(null);
    window.postMessage({ source: "oe-inspiration", type: "import", mode, requestId }, window.location.origin);
    timer.current = setTimeout(() => {
      pending.current = null; setSyncing(false);
      setError("The browser didn't answer. Reload the companion extension and this page, then try again.");
    }, 45000);
  };
  const savedCount = items.filter((i) => i.savedAt).length;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => (view === "bookmarks" || i.savedAt) &&
      (kind === "all" || i.media.some((m) => kind === "video" ? m.type !== "photo" : m.type === "photo")) &&
      (!q || `${i.text} ${i.author} ${i.username} ${i.notes}`.toLowerCase().includes(q)))
      .sort((a, b) => view === "library" ? (b.savedAt ?? "").localeCompare(a.savedAt ?? "") : 0);
  }, [items, view, query, kind]);
  const changeView = (next: typeof view) => {
    root.current?.querySelectorAll("video").forEach((v) => v.pause());
    setView(next); setLimit(48);
  };
  return <div ref={root} className="stack-lg">
    <section className="card inspiration-connection">
      <div className="inspiration-connection-copy"><span className="eyebrow">FROM YOUR X BOOKMARKS</span><h2>Your eye. Your reference shelf.</h2>
        <p className="muted small">Bring in what you’ve bookmarked, then keep the work that moves you. This library is private; film steering comes later.</p>
        <p className="xs faint">{lastImport ? <>Last import <RelTime iso={lastImport} /> · </> : null}{connected ? "Browser companion connected" : "Sync from desktop Chrome; browse and curate on any paired device."}</p>
      </div>
      <div className="inspiration-connection-actions">
        <button className="btn primary" disabled={syncing} onClick={() => sync("recent")}><RefreshCw className={syncing ? "spin" : ""} aria-hidden />{syncing ? "Reading bookmarks…" : lastImport ? "Refresh recent" : "Connect X bookmarks"}</button>
        {lastImport && connected && <button className="btn" disabled={syncing} onClick={() => sync("continue")}>Import more</button>}
        <button className="btn ghost" onClick={() => setSetup(true)}>Connection & setup</button>
      </div>
    </section>
    {syncing && <div className="callout info" role="status"><LoaderCircle className="spin" aria-hidden /><span>The companion is reading and scrolling your X Bookmarks tab. It will return here when done.</span></div>}
    {error && <div className="callout crit" role="alert"><span>{error}</span></div>}
    <div className="inspiration-toolbar">
      <div className="segmented" aria-label="Reference collection">
        <button aria-pressed={view === "library"} onClick={() => changeView("library")}><Images aria-hidden />Library <span className="count">{savedCount}</span></button>
        <button aria-pressed={view === "bookmarks"} onClick={() => changeView("bookmarks")}><Bookmark aria-hidden />Bookmarks <span className="count">{items.length}</span></button>
      </div>
      <div className="inspiration-filters"><label className="inspiration-search"><Search size={16} aria-hidden /><input className="input" aria-label="Search inspiration" placeholder="Search creators, words, notes…" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(48); }} /></label>
        <select className="select" aria-label="Media type" value={kind} onChange={(e) => { setKind(e.target.value); setLimit(48); }}><option value="all">All media</option><option value="video">Video</option><option value="photo">Images</option></select>
      </div>
    </div>
    {!shown.length ? <div className="card"><EmptyState icon={view === "library" ? Images : Bookmark} title={query || kind !== "all" ? "No matching references" : view === "library" ? "Make room for what moves you" : "Your bookmarks will land here"}
      action={query || kind !== "all" ? <button className="btn" onClick={() => { setQuery(""); setKind("all"); }}>Clear filters</button> : view === "library" && items.length ? <button className="btn primary" onClick={() => changeView("bookmarks")}>Choose from Bookmarks</button> : <button className="btn primary" disabled={syncing} onClick={() => sync("recent")}>Import bookmarks</button>}>
      {view === "library" ? "Save references from your bookmarks. Add a note about the texture, motion or sound you love." : "Open X Bookmarks in desktop Chrome, then import with the free companion."}
    </EmptyState></div> : <>
      <p className="xs faint">{shown.length} {shown.length === 1 ? "reference" : "references"}{view === "bookmarks" ? " · Choose what belongs in your library" : " · Saved by you"}</p>
      <div className="inspiration-grid">{shown.slice(0, limit).map((item) => <ReferenceCard key={item.postId} item={item} onNotes={() => setNotes(item)} />)}</div>
      {shown.length > limit && <button className="btn inspiration-more" onClick={() => setLimit((n) => n + 48)}>Show more references</button>}
    </>}
    <Dialog open={setup} onClose={() => setSetup(false)} title="Connect your X bookmarks" description="A small companion reads your bookmarks in desktop Chrome and brings them into this app. Free, with your existing X sign-in."
      footer={<button className="btn primary" onClick={() => { ping(); setSetup(false); }}>Done</button>}>
      <ol className="inspiration-steps">
        <li><a href="/inspiration/extension" className="btn"><Download aria-hidden />Download companion</a><p>Unzip the download on your computer.</p></li>
        <li>Open <code>chrome://extensions</code>, turn on Developer mode, choose <strong>Load unpacked</strong>, and select the unzipped folder.</li>
        <li>Open <a href="https://x.com/i/bookmarks" target="_blank" rel="noreferrer">X Bookmarks <ExternalLink size={12} aria-hidden /></a> in that Chrome profile and sign in normally.</li>
        <li>Open this app at <code>http://127.0.0.1:3000/inspiration</code> in the same Chrome profile (or your dashboard’s port), refresh, and click <strong>Import bookmarks</strong>.</li>
      </ol>
      <p className="small muted">Each click reads up to 100 visible posts as it scrolls. Refresh recent starts at the top; Import more continues down. Existing selections and notes stay saved.</p>
      <p className="small muted">The companion has no cookie access and sends data only to this local app. It never changes your X bookmarks. To disconnect, disable it in Chrome. Video streams that X keeps inside the player open with “Watch on X” so you can see and hear the original.</p>
    </Dialog>
    <ReferenceNotes item={notes} onClose={() => setNotes(null)} />
  </div>;
}

function ReferenceCard({ item, onNotes }: { item: InspirationItem; onNotes: () => void }) {
  const url = `https://x.com/${item.username}/status/${item.postId}`;
  return <article className="card inspiration-card">
    {!!item.media.length && <div className="inspiration-media-strip">{item.media.map((m, index) => <ReferenceMedia key={index} media={m} source={url} />)}</div>}
    <div className="inspiration-card-body">
      <div className="inspiration-credit"><strong>{item.author}</strong><a href={url} target="_blank" rel="noreferrer" aria-label={`Open @${item.username}'s post on X`}>@{item.username}<ExternalLink size={12} aria-hidden /></a></div>
      {item.text && <p className="inspiration-post-text">{item.text}</p>}
      {item.notes && <p className="inspiration-note"><Pencil size={12} aria-hidden />{item.notes}</p>}
      <div className="inspiration-card-actions">
        <ActionButton className={`btn sm ${item.savedAt ? "" : "primary"}`} action={async () => { const result = await selectReference(item.postId, !item.savedAt); if (result.ok) haptic("success"); return result; }}
          confirm={item.savedAt ? { title: "Remove from Library?", body: "It will stay in Bookmarks with your notes, so you can add it again.", confirmLabel: "Remove" } : undefined}
          icon={item.savedAt ? <Check aria-hidden /> : <Plus aria-hidden />}>{item.savedAt ? "In library" : "Add to library"}</ActionButton>
        <button className="btn sm ghost" onClick={onNotes}><Pencil aria-hidden />Notes</button>
      </div>
    </div>
  </article>;
}
function ReferenceMedia({ media, source }: { media: InspirationMedia; source: string }) {
  const [failed, setFailed] = useState(false);
  return <div className="inspiration-media">
    {media.type === "photo" && media.url && !failed ? <img src={media.url} alt={media.alt || "Bookmarked artwork"} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> :
      media.type !== "photo" && media.url && !failed ? <video src={media.url} poster={media.preview ?? undefined} controls playsInline preload="none" aria-label={media.alt || "Bookmarked film"} onError={() => setFailed(true)} /> : <>
        {media.preview && !failed ? <img src={media.preview} alt={media.alt || "Bookmarked film preview"} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <div className="inspiration-unavailable">{media.type === "photo" ? <Images aria-hidden /> : <Video aria-hidden />}<span>Preview unavailable</span></div>}
        <a className="btn sm inspiration-watch" href={source} target="_blank" rel="noreferrer">{media.type === "photo" ? "View on X" : "Watch on X"}<ExternalLink aria-hidden /></a>
      </>}
  </div>;
}
function ReferenceNotes({ item, onClose }: { item: InspirationItem | null; onClose: () => void }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (item) { setText(item.notes); setError(null); } }, [item]);
  return <Dialog open={!!item} onClose={() => !pending && onClose()} title="What draws you in?" description={item ? `Your notes on @${item.username}’s reference.` : ""}
    footer={<><button className="btn" disabled={pending} onClick={onClose}>Cancel</button><button className="btn primary" disabled={pending} onClick={() => start(async () => {
      try {
        if (!item) return;
        const result = await saveReferenceNotes(item.postId, text);
        if (!result.ok) { setError(result.error); return; }
        haptic("success"); toast({ title: "Notes saved" }); onClose();
      } catch { setError("Couldn't save. Try again."); }
    })}>{pending && <LoaderCircle className="spin" aria-hidden />}Save notes</button></>}>
    <label className="field"><span className="field-label">What you like</span><textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={2000} placeholder="The texture, the slow reveal, how the sound follows the motion…" autoFocus /></label>
    <p className="xs faint">{text.length}/2,000 · For your collection. Film steering comes later.</p>{error && <p className="field-error" role="alert">{error}</p>}
  </Dialog>;
}
