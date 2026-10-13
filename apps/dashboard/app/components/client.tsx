"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { Check, ChevronRight, CircleCheck, CircleX, Copy, Ellipsis, Heart, Info, LoaderCircle, ThumbsDown, ThumbsUp, X, type LucideIcon } from "lucide-react";
import type { TasteSource, TasteVerdict } from "@oe/core";
import type { ActionResult } from "../actions";
import { haptic } from "./feel";
import { ago, dateTimeFull, until } from "../../lib/format";

/** Re-renders the server components every `ms` while the tab is visible, so boards and panels stay live. */
export function AutoRefresh({ ms = 3000 }: { ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, ms);
    return () => clearInterval(t);
  }, [router, ms]);
  return null;
}

// ─────────────────────────── toasts ───────────────────────────

type ToastTone = "good" | "crit" | "info";
interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
  /** One follow-up, such as Undo. */
  action?: { label: string; run: () => void };
}
const toastListeners = new Set<(t: ToastItem) => void>();
let toastSeq = 0;

export function toast(t: { tone?: ToastTone; title: string; description?: string; action?: ToastItem["action"] }): void {
  const item = { id: ++toastSeq, tone: t.tone ?? "good", title: t.title, description: t.description, action: t.action };
  for (const l of toastListeners) l(item);
}

const TOAST_ICON: Record<ToastTone, LucideIcon> = { good: CircleCheck, crit: CircleX, info: Info };

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const add = (t: ToastItem) => {
      setItems((xs) => [...xs.slice(-3), t]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), t.tone === "crit" ? 9000 : t.action ? 8000 : 4500);
    };
    toastListeners.add(add);
    return () => {
      toastListeners.delete(add);
    };
  }, []);
  return (
    <div className="toaster" aria-live="polite" aria-atomic="false">
      {items.map((t) => {
        const Icon = TOAST_ICON[t.tone];
        return (
          <div key={t.id} className={`toast ${t.tone}`} role={t.tone === "crit" ? "alert" : "status"}>
            <Icon aria-hidden />
            <div>
              <div className="t-title">{t.title}</div>
              {t.description && <div className="t-desc">{t.description}</div>}
            </div>
            {t.action && (
              <button type="button" className="toast-action" onClick={() => { setItems((xs) => xs.filter((x) => x.id !== t.id)); t.action!.run(); }}>
                {t.action.label}
              </button>
            )}
            <button type="button" aria-label="Dismiss" onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Server actions that call redirect() surface as a special error the router handles; let it through. */
function isNavigation(err: unknown): boolean {
  const digest = (err as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_NOT_FOUND"));
}

// ─────────────────────────── folds ───────────────────────────

const foldKey = (id: string) => `oe-fold:${id}`;

/**
 * A section whose body collapses from its header. Open by default; the choice is remembered on this device
 * (localStorage, a convenience only: without it every fold starts open). `extra` sits in the header beside the
 * toggle (it may hold its own controls).
 */
export function Fold({
  id,
  head,
  extra,
  children,
  className = "fold",
  headClassName = "fold-head",
  bodyClassName = "fold-body",
  label,
}: {
  id: string;
  head: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  headClassName?: string;
  bodyClassName?: string;
  /** Accessible name of the section. */
  label?: string;
}) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  useLayoutEffect(() => {
    try {
      if (localStorage.getItem(foldKey(id)) === "closed") setOpen(false);
    } catch {
      // storage blocked: start open
    }
  }, [id]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    haptic("tick");
    try {
      if (next) localStorage.removeItem(foldKey(id));
      else localStorage.setItem(foldKey(id), "closed");
    } catch {
      // storage blocked: the fold still works for this visit
    }
  };
  return (
    <section className={className} data-open={open} aria-label={label}>
      <div className={headClassName}>
        <button type="button" className="fold-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
          <ChevronRight className="fold-chevron" aria-hidden />
          {head}
        </button>
        {extra}
      </div>
      <div id={bodyId} className={bodyClassName} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/**
 * A "Needs you" item with a dismiss button: it hides at once, the server remembers it (so it stays hidden on every
 * device and in the nav counts), and the toast offers Undo.
 */
export function DismissibleItem({ dismiss, title, className = "attn", children }: { dismiss: (dismissed: boolean) => Promise<ActionResult>; title: string; className?: string; children: React.ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const [, start] = useTransition();
  const set = (dismissed: boolean) => {
    setHidden(dismissed);
    if (dismissed) haptic("tap");
    start(async () => {
      try {
        const res = await dismiss(dismissed);
        if (!res.ok) throw new Error(res.error);
        if (dismissed) toast({ tone: "info", title: "Dismissed", description: title, action: { label: "Undo", run: () => set(false) } });
      } catch (err) {
        setHidden(!dismissed);
        toast({ tone: "crit", title: "That didn't work", description: (err as Error).message });
      }
    });
  };
  if (hidden) return null;
  return (
    <div className={className}>
      {children}
      <button type="button" className="attn-dismiss" onClick={() => set(true)} aria-label={`Dismiss: ${title}`} title="Dismiss">
        <X aria-hidden />
      </button>
    </div>
  );
}

// ─────────────────────────── time ───────────────────────────

/** "5 min ago" / "in 12 min", kept fresh; the exact time is in the tooltip. */
export function RelTime({ iso, mode = "ago", prefix }: { iso: string | null | undefined; mode?: "ago" | "until"; prefix?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!iso) return <span className="faint">—</span>;
  return (
    <time dateTime={iso} title={dateTimeFull(iso)} suppressHydrationWarning>
      {prefix}
      {mode === "ago" ? ago(iso) : until(iso)}
    </time>
  );
}

/** Time since `since`, ticking every second (running jobs). */
export function Elapsed({ since }: { since: string | null | undefined }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!since) return <span className="faint">—</span>;
  const s = Math.max(0, Math.round((now - Date.parse(since)) / 1000));
  const text = s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return (
    <span className="tabular" suppressHydrationWarning>
      {text}
    </span>
  );
}

// ─────────────────────────── dialogs ───────────────────────────

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  wide,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // A cached route is hidden, so its native modal must leave the top layer too.
  useLayoutEffect(() => {
    const d = ref.current;
    return () => {
      if (d?.open) { d.close(); closeRef.current(); }
    };
  }, []);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? "wide" : ""} ${className ?? ""}`}
      aria-labelledby={title ? titleId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // click on the backdrop
      }}
    >
      {open && (
        <>
          <div className="dialog-body">
            {title && (
              <h2 className="dialog-title" id={titleId}>
                {title}
              </h2>
            )}
            {description && <div className="dialog-desc">{description}</div>}
            {children}
          </div>
          {footer && <div className="dialog-foot">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

/**
 * A button that runs a server action, optionally behind a confirmation dialog. An ActionResult (or `success`)
 * becomes a toast; a redirecting action just navigates.
 */
export function ActionButton({
  action,
  children,
  className = "btn",
  title,
  confirm,
  success,
  disabled,
  icon,
}: {
  action: () => Promise<unknown>;
  children?: React.ReactNode;
  className?: string;
  title?: string;
  confirm?: { title: string; body?: React.ReactNode; confirmLabel?: string; danger?: boolean };
  success?: string;
  disabled?: boolean;
  /** A rendered icon element (<RefreshCw />): components can't cross from server to client components. */
  icon?: React.ReactNode;
}) {
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const run = () =>
    start(async () => {
      try {
        const res = (await action()) as ActionResult | undefined | void;
        setAsking(false);
        if (res && typeof res === "object" && "ok" in res) {
          if (res.ok) toast({ title: res.message ?? success ?? "Done" });
          else toast({ tone: "crit", title: "That didn't work", description: res.error });
        } else if (success) toast({ title: success });
      } catch (err) {
        if (isNavigation(err)) throw err;
        setAsking(false);
        toast({ tone: "crit", title: "That didn't work", description: (err as Error).message });
      }
    });
  return (
    <>
      <button
        type="button"
        className={className}
        title={title}
        aria-label={!children ? title : undefined}
        disabled={pending || disabled}
        onClick={() => (confirm ? setAsking(true) : run())}
        aria-busy={pending}
      >
        {pending && !confirm ? <LoaderCircle className="spin" aria-hidden /> : icon}
        {children}
      </button>
      {confirm && (
        <Dialog
          open={asking}
          onClose={() => !pending && setAsking(false)}
          title={confirm.title}
          description={confirm.body}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setAsking(false)} disabled={pending}>
                Cancel
              </button>
              <button type="button" className={`btn ${confirm.danger ? "danger" : "primary"}`} onClick={run} disabled={pending} autoFocus>
                {pending && <LoaderCircle className="spin" aria-hidden />}
                {confirm.confirmLabel ?? "Confirm"}
              </button>
            </>
          }
        />
      )}
    </>
  );
}

/** Opens a dialog that asks for a reason, then calls a form action (Kill, Park, Unpark, Reject…). */
export function ReasonButton({
  action,
  label,
  title,
  description,
  placeholder,
  confirmLabel,
  danger,
  required = true,
  field = "reason",
  className = "btn",
  icon,
  open: controlledOpen,
  onOpenChange,
  hideTrigger,
}: {
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  label?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  placeholder?: string;
  confirmLabel: string;
  danger?: boolean;
  required?: boolean;
  field?: string;
  className?: string;
  icon?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = (v: boolean) => (onOpenChange ? onOpenChange(v) : setLocalOpen(v));
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () => {
    if (required && !text.trim()) {
      setError("Please give a reason. It is logged with the change.");
      return;
    }
    const fd = new FormData();
    fd.set(field, text.trim());
    start(async () => {
      try {
        const res = await action(null, fd);
        if (res.ok) {
          setOpen(false);
          setText("");
          setError(null);
          toast({ title: res.message ?? "Done" });
        } else setError(res.error);
      } catch (err) {
        if (isNavigation(err)) throw err;
        setError((err as Error).message);
      }
    });
  };
  return (
    <>
      {!hideTrigger && (
        <button type="button" className={className} onClick={() => setOpen(true)}>
          {icon}
          {label}
        </button>
      )}
      <Dialog
        open={open}
        onClose={() => !pending && setOpen(false)}
        title={title}
        description={description}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </button>
            <button type="button" className={`btn ${danger ? "danger" : "primary"}`} onClick={submit} disabled={pending}>
              {pending && <LoaderCircle className="spin" aria-hidden />}
              {confirmLabel}
            </button>
          </>
        }
      >
        <label className="field">
          <span className="field-label">
            Reason {!required && <span className="opt">(optional)</span>}
          </span>
          <textarea
            className="textarea"
            rows={3}
            value={text}
            placeholder={placeholder}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
            }}
            autoFocus
          />
          {error ? <span className="field-error">{error}</span> : <span className="field-help">Saved in the history with the time.<span className="keys-only"> ⌘↵ to submit.</span></span>}
        </label>
      </Dialog>
    </>
  );
}

// ─────────────────────────── menus ───────────────────────────

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onSelect?: () => void;
  href?: string;
  danger?: boolean;
  hint?: string;
  separatorBefore?: boolean;
}

export function Menu({ items, label = "More actions", align = "right", trigger }: { items: MenuItem[]; label?: string; align?: "right" | "left"; trigger?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="popover-anchor" ref={ref}>
      <button type="button" className={trigger ? "btn" : "btn icon"} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {trigger ?? <Ellipsis aria-hidden />}
      </button>
      {open && (
        <div className={`popover below ${align === "right" ? "right" : "left-edge"}`} role="menu">
          {items.map((it) => (
            <div key={it.label}>
              {it.separatorBefore && <div className="menu-sep" />}
              {it.href ? (
                <Link href={it.href} className={`menu-item ${it.danger ? "danger" : ""}`} role="menuitem" onClick={() => setOpen(false)}>
                  {it.icon && <it.icon aria-hidden />}
                  {it.label}
                  {it.hint && <span className="hint">{it.hint}</span>}
                </Link>
              ) : (
                <button
                  type="button"
                  className={`menu-item ${it.danger ? "danger" : ""}`}
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    it.onSelect?.();
                  }}
                >
                  {it.icon && <it.icon aria-hidden />}
                  {it.label}
                  {it.hint && <span className="hint">{it.hint}</span>}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── buttons & forms ───────────────────────────

export function SubmitButton({ children, className = "btn primary", pendingText }: { children: React.ReactNode; className?: string; pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending && <LoaderCircle className="spin" aria-hidden />}
      {pending ? (pendingText ?? children) : children}
    </button>
  );
}

export function CopyButton({ text, label = "Copy", className = "btn sm", iconOnly }: { text: string; label?: string; className?: string; iconOnly?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast({ tone: "crit", title: "Couldn't copy", description: "Select the text and copy it by hand." });
    }
  }, [text]);
  return (
    <button type="button" className={`${className} ${iconOnly ? "icon" : ""}`} onClick={copy} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {!iconOnly && (copied ? "Copied" : label)}
    </button>
  );
}

/**
 * A form bound to a server action that returns ActionResult. Keeps what you typed after a validation error and
 * shows the result next to the button (or as a toast).
 */
export function ActionForm({
  action,
  children,
  submitLabel = "Save",
  submitClassName = "btn primary",
  className,
  footerClassName = "row",
  toastOnSuccess,
}: {
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  submitLabel?: React.ReactNode;
  submitClassName?: string;
  className?: string;
  footerClassName?: string;
  toastOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(async (prev: ActionResult | null, fd: FormData) => {
    const res = await action(prev, fd);
    if (toastOnSuccess && res.ok) toast({ title: res.message ?? "Saved" });
    return res;
  }, null);
  const [, start] = useTransition();
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        start(() => formAction(data));
      }}
    >
      {children}
      <div className={footerClassName} style={{ marginTop: 12 }}>
        <button type="submit" className={submitClassName} disabled={pending} aria-busy={pending}>
          {pending && <LoaderCircle className="spin" aria-hidden />}
          {submitLabel}
        </button>
        {state && !state.ok && <span className="form-message err">{state.error}</span>}
        {state?.ok && state.message && !toastOnSuccess && <span className="form-message ok">{state.message}</span>}
      </div>
    </form>
  );
}

/**
 * Like / dislike on an idea: your taste, which steers Scout. Tapping the pressed one clears it. The answer shows at
 * once (and reverts with a toast if saving fails). `reel` draws it as two buttons for the Reels rail.
 */
export function TasteButtons({
  initial,
  action,
  source,
  variant = "inline",
  label,
}: {
  initial: TasteVerdict | null;
  action: (verdict: TasteVerdict | null, source: TasteSource) => Promise<ActionResult>;
  source: TasteSource;
  variant?: "inline" | "compact" | "reel";
  label?: string;
}) {
  const [verdict, setVerdict] = useState(initial);
  const [pending, start] = useTransition();
  useEffect(() => setVerdict(initial), [initial]);
  const pick = (v: TasteVerdict) => {
    const next = verdict === v ? null : v;
    const before = verdict;
    setVerdict(next);
    haptic(next ? "success" : "tick");
    start(async () => {
      try {
        const res = await action(next, source);
        if (!res.ok) throw new Error(res.error);
        if (next) toast({ tone: "info", title: res.message ?? "Saved" });
      } catch (err) {
        setVerdict(before);
        toast({ tone: "crit", title: "That didn't work", description: (err as Error).message });
      }
    });
  };
  const items = [
    { v: "like" as const, icon: <ThumbsUp aria-hidden />, text: "Like", title: "My kind of idea: Scout looks for more like it" },
    { v: "dislike" as const, icon: <ThumbsDown aria-hidden />, text: "Dislike", title: "Not my kind: Scout steers away from ideas like it" },
  ];
  if (variant === "reel") {
    return (
      <>
        {items.map((i) => (
          <button key={i.v} type="button" className={`reel-act taste-${i.v}`} onClick={() => pick(i.v)} aria-pressed={verdict === i.v} title={i.title}>
            <span className="reel-act-icon">{i.icon}</span>
            <span className="reel-act-label">{verdict === i.v ? (i.v === "like" ? "Liked" : "Disliked") : i.text}</span>
          </button>
        ))}
      </>
    );
  }
  return (
    <div className={`taste ${variant}`} role="group" aria-label={label ?? "Your taste"} aria-busy={pending}>
      {label && <span className="taste-label xs">{label}</span>}
      {items.map((i) => (
        <button key={i.v} type="button" className={`taste-btn taste-${i.v}`} onClick={() => pick(i.v)} aria-pressed={verdict === i.v} title={i.title} aria-label={variant === "compact" ? i.text : undefined}>
          {i.icon}
          {variant !== "compact" && <span>{verdict === i.v ? (i.v === "like" ? "Liked" : "Disliked") : i.text}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * Like one version of a pitch's video (a heart; the thumbs are about the idea). One liked version per brief: it is the
 * one shown first on the pitch and in Reels. Optimistic, with a haptic; reverts on error.
 */
export function VersionLike({
  initial,
  action,
  variant = "button",
  onChange,
}: {
  initial: boolean;
  action: (liked: boolean) => Promise<ActionResult>;
  variant?: "button" | "reel";
  /** Told the new state at once (Reels moves the like within the brief). */
  onChange?: (liked: boolean) => void;
}) {
  const [liked, setLiked] = useState(initial);
  const [, start] = useTransition();
  useEffect(() => setLiked(initial), [initial]);
  const toggle = () => {
    const next = !liked;
    setLiked(next);
    onChange?.(next);
    haptic(next ? "success" : "tick");
    start(async () => {
      try {
        const res = await action(next);
        if (!res.ok) throw new Error(res.error);
        if (next) toast({ tone: "info", title: res.message ?? "Liked" });
      } catch (err) {
        setLiked(!next);
        onChange?.(!next);
        toast({ tone: "crit", title: "That didn't work", description: (err as Error).message });
      }
    });
  };
  const title = liked ? "Your favourite version of this brief: shown first" : "Like this version: it is shown first (one per brief)";
  if (variant === "reel") {
    return (
      <button type="button" className="reel-act version-like" onClick={toggle} aria-pressed={liked} title={title}>
        <span className="reel-act-icon">
          <Heart aria-hidden />
        </span>
        <span className="reel-act-label">{liked ? "Faved" : "Fave"}</span>
      </button>
    );
  }
  return (
    <button type="button" className="btn sm version-like" onClick={toggle} aria-pressed={liked} title={title}>
      <Heart aria-hidden /> {liked ? "Liked version" : "Like version"}
    </button>
  );
}
