"use client";

import { useEffect, useState, useTransition } from "react";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import type { ActionResult } from "../actions";
import { toast } from "../components/client";

/** Edit a prompt file; saving writes the file and records the new version (its content hash). ⌘S saves. */
export function PromptEditor({ name, content, save, terms }: { name: string; content: string; save: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>; terms: string[] }) {
  const [text, setText] = useState(content);
  const [base, setBase] = useState(content);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = text !== base;
  const named = terms.filter((t) => text.includes(t));

  useEffect(() => {
    setText(content);
    setBase(content);
  }, [content]);

  const submit = () => {
    if (!dirty || pending) return;
    const fd = new FormData();
    fd.set("content", text);
    start(async () => {
      const res = await save(null, fd);
      if (res.ok) {
        setBase(text);
        setError(null);
        toast({ title: `${name} saved`, description: res.message });
      } else setError(res.error);
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="stack-sm">
      {named.length > 0 && (
        <div className="callout warn">
          <TriangleAlert aria-hidden />
          <div>Names a specific tool or harness ({named.join(", ")}). Prompts must stay harness-neutral so any adapter can run them.</div>
        </div>
      )}
      <textarea className="textarea code" value={text} onChange={(e) => setText(e.target.value)} rows={30} spellCheck={false} aria-label={`${name} prompt`} style={{ minHeight: 520 }} />
      <div className="row">
        <span className="faint xs">
          {text.split("\n").length} lines · keep <code>{"{output_path}"}</code> and <code>{"{output_schema}"}</code>
        </span>
        <span className="spacer" />
        {error && <span className="form-message err">{error}</span>}
        {dirty && !error && <span className="faint xs">Unsaved changes<span className="keys-only"> · ⌘S</span></span>}
        {dirty && (
          <button type="button" className="btn sm ghost" onClick={() => (setText(base), setError(null))} disabled={pending}>
            Discard
          </button>
        )}
        <button type="button" className="btn primary sm" onClick={submit} disabled={!dirty || pending}>
          {pending && <LoaderCircle className="spin" aria-hidden />}
          Save new version
        </button>
      </div>
    </div>
  );
}
