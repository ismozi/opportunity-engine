"use client";

import { useState, useTransition } from "react";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // clipboard unavailable (insecure context): select-and-copy still works on the text itself
        }
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

export function RunButton({ action, children, className = "primary", title }: { action: () => Promise<void>; children: React.ReactNode; className?: string; title?: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className={className} disabled={pending} title={title} onClick={() => start(() => action())}>
      {pending ? "Working…" : children}
    </button>
  );
}

export function SyncButton({ sync }: { sync: () => Promise<{ ok: boolean; message?: string; error?: string }> }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="row">
      <button
        type="button"
        className="small"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await sync();
            setMsg(r.ok ? (r.message ?? "Synced.") : (r.error ?? "Sync failed"));
          })
        }
      >
        {pending ? "Syncing…" : "Sync now"}
      </button>
      {msg && <span className="small muted">{msg}</span>}
    </span>
  );
}
