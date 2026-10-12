"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, Copy, Menu, MessageCircle, PanelLeftClose, Plus, RotateCcw, Sparkles, Square, X } from "lucide-react";
import type { ChatChoice } from "@oe/core";
import type { ChatAgent, ChatSnapshot } from "../../../../lib/chat";
import { toast } from "../../../components/client";
import { haptic } from "../../../components/feel";
import { ChatMarkdown } from "./markdown";
import { replyAction, send, setModel } from "./actions";

const starters = [
  ["Understand the idea", "Explain this idea simply. Who is it for, and what would they actually use it for?"],
  ["Challenge the assumptions", "What are the weakest assumptions in this idea? Be honest about what the research does and doesn't prove."],
  ["Compare the alternatives", "How is this different from the closest alternatives? Does the wedge really hold?"],
  ["Plan a first test", "What's the smallest useful test I can run before building this?"],
];
const active = (s?: string) => !!s && ["queued", "running", "blocked_no_harness", "paused"].includes(s);

export function IdeaChat({ idea, initial, agents }: { idea: { id: number; title: string; description: string }; initial: ChatSnapshot; agents: ChatAgent[] }) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState(initial);
  const [choice, setChoice] = useState<ChatChoice>({ harness: initial.chat?.harness ?? agents[0]?.id ?? "", model: initial.chat?.model ?? undefined });
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [saving, start] = useTransition();
  const [modelSaving, setModelSaving] = useState(false);
  const [nearBottom, setNearBottom] = useState(true);
  const [historyHidden, setHistoryHidden] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [customModel, setCustomModel] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLDetailsElement>(null);
  const request = useRef<{ id: string; content: string } | null>(null);
  const sending = useRef(false);
  const bottom = useRef(true);
  const chatId = snapshot.chat?.id;
  const reply = snapshot.reply;
  const busy = active(reply?.status);
  const draftKey = `oe-idea-chat-draft:${idea.id}:${chatId ?? "new"}`;
  const agent = agents.find(a => a.id === choice.harness);
  const modelLabel = agent?.models.find(m => m.id === choice.model)?.label ?? choice.model ?? agent?.defaultModel ?? "Default model";

  useEffect(() => {
    try { setDraft(sessionStorage.getItem(draftKey) ?? ""); } catch { /* storage optional */ }
  }, [draftKey]);
  useEffect(() => {
    try { if (draft) sessionStorage.setItem(draftKey, draft); else sessionStorage.removeItem(draftKey); } catch { /* storage optional */ }
  }, [draft, draftKey]);
  useLayoutEffect(() => {
    const el = composer.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; }
  }, [draft]);
  useEffect(() => {
    const el = scroller.current;
    if (el && bottom.current) el.scrollTop = el.scrollHeight;
  }, [snapshot.messages.length, reply?.status]);

  // Activity tears down these effects when a cached chat is hidden.
  useEffect(() => {
    let alive = true; let inFlight = false; let controller: AbortController | undefined;
    const refresh = async () => {
      if (!alive || inFlight || sending.current || document.visibilityState !== "visible") return;
      inFlight = true; controller = new AbortController();
      try {
        const res = await fetch(`/api/ideas/${idea.id}/chat${chatId ? `?thread=${chatId}` : ""}`, { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error("Could not load conversation");
        const data = await res.json() as ChatSnapshot;
        if (alive && !sending.current) { setSnapshot(data); setOffline(false); }
      } catch { if (alive) setOffline(true); }
      finally { inFlight = false; }
    };
    const timer = setInterval(() => void refresh(), busy ? 1000 : 5000);
    const wake = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", wake); window.addEventListener("online", wake);
    void refresh();
    return () => { alive = false; controller?.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake); history.current?.close(); if (picker.current) picker.current.open = false; };
  }, [idea.id, chatId, busy]);
  useEffect(() => {
    const vv = window.visualViewport;
    const resize = () => {
      if (viewport.current && vv) { viewport.current.style.height = `${vv.height}px`; viewport.current.style.top = `${vv.offsetTop}px`; }
    };
    resize(); vv?.addEventListener("resize", resize); vv?.addEventListener("scroll", resize);
    return () => { vv?.removeEventListener("resize", resize); vv?.removeEventListener("scroll", resize); };
  }, []);
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (picker.current && !picker.current.contains(e.target as Node)) picker.current.open = false; };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && picker.current) picker.current.open = false; };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", key); };
  }, []);

  async function choose(next: ChatChoice) {
    if (modelSaving) return;
    setModelSaving(true); setError(null);
    try {
      if (chatId) { const res = await setModel(chatId, next); if (!res.ok) throw new Error(res.error); }
      setChoice(next); if (picker.current) picker.current.open = false; haptic("tick");
      toast({ title: "Model changed", description: "Applies to your next reply." });
    } catch (e) { setError((e as Error).message); }
    finally { setModelSaving(false); }
  }
  function submit(text = draft) {
    const content = text.trim();
    if (!content || busy || sending.current || snapshot.paused || !choice.harness || modelSaving) return;
    sending.current = true; setError(null); bottom.current = true; setNearBottom(true);
    if (request.current?.content !== content) request.current = { id: crypto.randomUUID(), content };
    start(async () => {
      try {
        const res = await send({ opportunityId: idea.id, chatId, requestId: request.current!.id, content, choice });
        if (!res.ok) { setError(res.error); return; }
        request.current = null; setDraft("");
        try { sessionStorage.removeItem(draftKey); } catch { /* optional */ }
        setSnapshot(res.snapshot); haptic("tap");
        if (!chatId && window.location.pathname === `/opportunities/${idea.id}/chat`) { window.history.replaceState(null, "", `/opportunities/${idea.id}/chat?thread=${res.snapshot.chat!.id}`); }
        composer.current?.focus();
      } catch { setError("Couldn't send. Your message is still here; try again."); }
      finally { sending.current = false; }
    });
  }
  function act(kind: "stop" | "retry") {
    if (!chatId || !reply || saving) return;
    start(async () => {
      try { const res = await replyAction(chatId, reply.id, kind); if (res.ok) { setSnapshot(res.snapshot); setError(null); haptic("tap"); } else setError(res.error); }
      catch { setError("Couldn't reach the dashboard. Try again."); }
    });
  }
  function openThread(id?: number) {
    if (sending.current) return;
    history.current?.close();
    if (id === undefined) {
      setSnapshot({ chat: null, conversations: snapshot.conversations, messages: [], reply: null, paused: snapshot.paused });
      setDraft(""); setError(null); request.current = null; bottom.current = true; setNearBottom(true);
      try { sessionStorage.removeItem(`oe-idea-chat-draft:${idea.id}:new`); } catch { /* optional */ }
    }
    router.push(`/opportunities/${idea.id}/chat${id ? `?thread=${id}` : "?thread=new"}`, { scroll: false }); }
  const conversationList = <>
    <Link className="chat-back" href={`/pitches/${idea.id}`}><ArrowLeft size={18} aria-hidden />Back to idea</Link>
    <button className="chat-new" onClick={() => openThread()}><Plus size={19} aria-hidden />New chat</button>
    <div className="chat-history-label">Chats about this idea</div>
    <nav className="chat-history-list" aria-label="Conversations">{snapshot.conversations.map(c => <button key={c.id} className={c.id === chatId ? "selected" : ""} onClick={() => openThread(c.id)} aria-current={c.id === chatId ? "page" : undefined}><MessageCircle size={16} aria-hidden /><span>{c.title}</span></button>)}
    {!snapshot.conversations.length && <p className="chat-history-empty">Your conversations will appear here.</p>}</nav>
    <div className="chat-history-foot"><Sparkles size={18} aria-hidden /><span>Opportunity Engine<br /><small>Private idea discussions</small></span><Link className="chat-icon" href="/harnesses" aria-label="Configure agents and models"><ChevronDown size={18} aria-hidden /></Link></div>
  </>;
  return <div className={`idea-chat ${historyHidden ? "history-hidden" : ""}`} ref={viewport}>
    <aside className="chat-history" aria-label="Chat history">{conversationList}</aside>
    <dialog className="chat-history-drawer" ref={history} aria-label="Chat history" onClick={e => { if (e.target === e.currentTarget) history.current?.close(); }}><div><button className="chat-icon chat-drawer-close" onClick={() => history.current?.close()} aria-label="Close chat history"><X aria-hidden /></button>{conversationList}</div></dialog>
    <section className="chat-conversation" aria-label={`Chat about ${idea.title}`}>
      <header className="chat-header">
        <button className="chat-icon chat-desktop-toggle" onClick={() => setHistoryHidden(v => !v)} aria-label={historyHidden ? "Show chat history" : "Hide chat history"}><PanelLeftClose aria-hidden /></button>
        <button className="chat-icon chat-mobile-toggle" onClick={() => history.current?.showModal()} aria-label="Open chat history"><Menu aria-hidden /></button>
        <details className="chat-model-picker" ref={picker}>
          <summary aria-label={`Change chat model, current model: ${modelLabel}`}><span>{modelLabel}<small>{agent?.label ?? "Choose an agent"}</small></span><ChevronDown size={16} aria-hidden /></summary>
          <div className="chat-model-menu"><div className="chat-menu-heading">Choose a model <small>For the next reply</small></div>
            {agents.map(a => <div className="chat-model-group" key={a.id}><div className="chat-agent-label">{a.label}<small>{a.status.replaceAll("_", " ")}</small></div>
              {[{ id: "", label: a.defaultModel ? `Default · ${a.defaultModel}` : "Default model", note: null }, ...a.models].map(m => <button key={m.id} disabled={modelSaving} onClick={() => void choose({ harness: a.id, model: m.id || undefined })}><span>{m.label}{m.note && <small>{m.note}</small>}</span>{choice.harness === a.id && (choice.model ?? "") === m.id && <Check size={16} aria-hidden />}</button>)}
            </div>)}
            {agent?.allowCustom && <form className="chat-custom-model" onSubmit={e => { e.preventDefault(); if (customModel.trim()) void choose({ harness: choice.harness, model: customModel.trim() }); }}><label htmlFor="custom-chat-model">Another model on {agent.label}</label><div><input id="custom-chat-model" value={customModel} onChange={e => setCustomModel(e.target.value)} placeholder="Model ID" maxLength={200} /><button type="submit" disabled={!customModel.trim() || modelSaving}>Use</button></div></form>}
            {!agents.length && <p>No enabled agents. <Link href="/harnesses">Open Harnesses</Link> to configure one.</p>}
          </div>
        </details>
        <Link className="chat-idea-link" href={`/pitches/${idea.id}`} title={idea.title}><span>{idea.title}</span><ArrowLeft size={16} aria-hidden /></Link>
        <button className="chat-icon" onClick={() => openThread()} aria-label="New chat"><Plus aria-hidden /></button>
      </header>
      <div className="chat-scroll" ref={scroller} onScroll={() => { const el = scroller.current!; bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100; setNearBottom(bottom.current); }}>
        {!snapshot.messages.length ? <div className="chat-welcome"><span className="chat-welcome-icon"><Sparkles size={28} aria-hidden /></span><p className="chat-eyebrow">LET’S THINK IT THROUGH</p><h1>What would you like to know?</h1><p className="chat-about">{idea.title}</p><p className="chat-welcome-detail">The agent has this idea’s saved research, sources, scores and concerns. Ask a question, explore the opportunity, or pressure-test it.</p><div className="chat-starters">{starters.map(([label, question]) => <button key={label} disabled={saving || snapshot.paused || !agents.length} onClick={() => { setDraft(question!); composer.current?.focus(); }}><span>{label}</span><ArrowUp size={17} aria-hidden /></button>)}</div></div>
          : <div className="chat-messages" role="log" aria-live="polite" aria-relevant="additions">{snapshot.messages.map(m => m.role === "user" ? <article className="chat-user" key={m.id} aria-label="Your message"><div>{m.content}</div></article> : <article className="chat-assistant" key={m.id} aria-label="Agent reply"><ChatMarkdown source={m.content} /><div className="chat-answer-tools"><button className="chat-icon" aria-label={copied === m.id ? "Reply copied" : "Copy reply"} onClick={async () => { try { await navigator.clipboard.writeText(m.content); setCopied(m.id); toast({ title: "Reply copied" }); } catch { toast({ title: "Could not copy", description: "Select the reply text to copy it." }); } }}>{copied === m.id ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />}</button><small>{m.model ?? "Default model"} · {m.harness}</small></div></article>)}
            {busy && <div className="chat-thinking" role="status"><span className="chat-thinking-dot" />{reply?.status === "running" ? "Thinking…" : reply?.status === "paused" ? "Paused. Resume agents to continue." : reply?.status === "blocked_no_harness" ? "Waiting for your selected agent" : "Waiting for the agent…"}{reply?.status === "blocked_no_harness" && <p>{reply.detail} <Link href="/harnesses">Open Harnesses</Link></p>}</div>}
            {reply && ["failed", "cancelled"].includes(reply.status) && <div className="chat-reply-error" role="status"><span>{reply.status === "cancelled" ? "Reply stopped." : "The agent couldn't finish this reply."}</span>{reply.status === "failed" && <Link href={`/jobs/${reply.id}`}>View details</Link>}<button onClick={() => act("retry")} disabled={saving || snapshot.paused}><RotateCcw size={15} aria-hidden />Try again</button></div>}
          </div>}
      </div>
      <div className="chat-compose-area">
        {!nearBottom && <button className="chat-jump chat-icon" aria-label="Jump to latest message" onClick={() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); }}><ArrowDown size={18} aria-hidden /></button>}
        {(error || offline || snapshot.paused || !agents.length) && <p className="chat-notice" role="status">{error ?? (offline ? "Connection lost. Your draft is safe; reconnecting…" : snapshot.paused ? "Agents are paused. Resume from the dashboard to send." : "Enable an agent on the Harnesses page to start chatting.")} {(!agents.length || snapshot.paused) && <Link href="/harnesses">Open dashboard</Link>}</p>}
        <form className="chat-composer" onSubmit={e => { e.preventDefault(); submit(); }}>
          <textarea ref={composer} aria-label="Message about this idea" placeholder="Ask anything about this idea" value={draft} maxLength={12000} rows={1} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); submit(); } }} />
          <div className="chat-composer-bottom"><span><MessageCircle size={15} aria-hidden />Idea research included</span>{busy ? <button type="button" className="chat-send" aria-label="Stop reply" disabled={saving} onClick={() => act("stop")}><Square size={16} fill="currentColor" aria-hidden /></button> : <button className="chat-send" type="submit" aria-label="Send message" disabled={!draft.trim() || saving || modelSaving || snapshot.paused || !choice.harness}><ArrowUp size={20} aria-hidden /></button>}</div>
        </form>
        <p className="chat-fineprint">Answers use saved research. Check important claims. <span>Uses your selected agent’s quota.</span></p>
      </div>
    </section>
  </div>;
}
