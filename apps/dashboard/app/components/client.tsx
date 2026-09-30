"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "../actions";

/** Re-renders the server components every `ms` so the board and panels stay live. */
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

const LINKS = [
  ["/", "Board"],
  ["/jobs", "Jobs"],
  ["/harnesses", "Harnesses"],
  ["/budget", "Budget"],
  ["/coverage", "Coverage"],
  ["/prompts", "Prompts"],
  ["/settings", "Settings"],
] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav className="nav">
      {LINKS.map(([href, label]) => {
        const active = href === "/" ? path === "/" || path.startsWith("/opportunities") : path.startsWith(href);
        return (
          <Link key={href} href={href} className={active ? "active" : undefined}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

export function SubmitButton({ children, className, pendingText }: { children: React.ReactNode; className?: string; pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? (pendingText ?? "Working…") : children}
    </button>
  );
}

/** A button that runs a server action after an optional confirm(). */
export function ActionButton({
  action,
  children,
  className,
  confirmText,
  title,
}: {
  action: () => Promise<void>;
  children: React.ReactNode;
  className?: string;
  confirmText?: string;
  title?: string;
}) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={className}
      title={title}
      disabled={pending}
      onClick={() => {
        if (confirmText && !window.confirm(confirmText)) return;
        start(() => action());
      }}
    >
      {pending ? "…" : children}
    </button>
  );
}

export function KillSwitchButton({ engaged, toggle }: { engaged: boolean; toggle: (engaged: boolean) => Promise<void> }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={`killswitch${engaged ? " engaged" : ""}`}
      disabled={pending}
      title={engaged ? "All jobs are paused. Click to resume." : "Pause every job immediately (running agents are stopped)."}
      onClick={() => {
        if (!engaged && !window.confirm("Engage the kill switch? Every running agent is stopped and all jobs are paused.")) return;
        start(() => toggle(!engaged));
      }}
    >
      {pending ? "…" : engaged ? "▶ Resume all" : "■ Kill switch"}
    </button>
  );
}

export interface NotificationView {
  id: number;
  title: string;
  body: string;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export function NotificationsMenu({ items, markAllRead }: { items: NotificationView[]; markAllRead: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = items.filter((n) => !n.readAt).length;
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  return (
    <div className="notif" ref={ref}>
      <button type="button" className="ghost" onClick={() => setOpen((o) => !o)} aria-label="Notifications">
        🔔{unread > 0 && <span className="badge bad">{unread}</span>}
      </button>
      {open && (
        <div className="panel notif-panel">
          <div className="panel-head">
            <strong>Notifications</strong>
            <span className="spacer" />
            {unread > 0 && (
              <ActionButton className="small" action={markAllRead}>
                Mark all read
              </ActionButton>
            )}
          </div>
          {items.length === 0 && <div className="notif-item muted">Nothing yet.</div>}
          {items.map((n) => (
            <div key={n.id} className={`notif-item${n.readAt ? "" : " unread"}`}>
              <div>{n.link ? <Link href={n.link}>{n.title}</Link> : <strong>{n.title}</strong>}</div>
              {n.body && <div className="small muted">{n.body}</div>}
              <div className="small faint">{new Date(n.createdAt).toLocaleString("en-CA", { hour12: false })}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A form bound to a server action returning ActionResult; shows the error or success message inline. */
export function ActionForm({
  action,
  children,
  submitLabel = "Save",
  submitClassName = "primary small",
  className,
}: {
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  submitLabel?: string;
  submitClassName?: string;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [, start] = useTransition();
  // Submitting through onSubmit (not <form action>) so React does not reset the fields: after a validation
  // error you keep what you typed.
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
      <div className="row" style={{ marginTop: 8 }}>
        <button type="submit" className={submitClassName} disabled={pending}>
          {pending ? "Working…" : submitLabel}
        </button>
        {state && !state.ok && <span className="form-error">{state.error}</span>}
        {state?.ok && state.message && <span className="form-ok">{state.message}</span>}
      </div>
    </form>
  );
}
