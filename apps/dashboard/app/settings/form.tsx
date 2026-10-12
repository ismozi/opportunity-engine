"use client";

import { useMemo, useState, useTransition } from "react";
import { LoaderCircle, X } from "lucide-react";
import type { ActionResult } from "../actions";
import { toast } from "../components/client";

type FormAction = (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
type Json = Record<string, unknown>;

export interface FieldSpec {
  /** Settings key this field belongs to. */
  key: string;
  /** Path inside the key's value ([] = the value itself). */
  path: string[];
  label: string;
  type: "text" | "email" | "textarea" | "int" | "number" | "percent" | "currency" | "minutes" | "seconds" | "switch" | "tags" | "choice" | "json" | "stage-limits";
  help?: string;
  unit?: string;
  placeholder?: string;
  optional?: boolean;
  /** Fields sharing a row (field-row grid). */
  row?: string;
  options?: Array<{ value: string; title: string; desc?: string }>;
  rows?: number;
}

const get = (obj: unknown, path: string[]): unknown => path.reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);
function set(obj: unknown, path: string[], value: unknown): unknown {
  if (path.length === 0) return value;
  const base = obj && typeof obj === "object" && !Array.isArray(obj) ? { ...(obj as Json) } : {};
  base[path[0]!] = set(base[path[0]!], path.slice(1), value);
  return base;
}
const fid = (f: FieldSpec) => `${f.key}.${f.path.join(".")}`;
const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

type Raw = string | boolean | string[] | Record<string, Record<string, string>>;

function toRaw(f: FieldSpec, v: unknown): Raw {
  switch (f.type) {
    case "switch":
      return Boolean(v);
    case "tags":
      return Array.isArray(v) ? (v as string[]) : [];
    case "percent":
      return typeof v === "number" ? String(round(v * 100, 2)) : "";
    case "minutes":
      return typeof v === "number" ? String(round(v / 60, 2)) : "";
    case "json":
      return JSON.stringify(v ?? null, null, 2);
    case "stage-limits": {
      const out: Record<string, Record<string, string>> = {};
      for (const [stage, lim] of Object.entries((v ?? {}) as Record<string, { maxTurns?: number; timeoutSec?: number; maxUsd?: number }>)) {
        out[stage] = { maxTurns: String(lim.maxTurns ?? ""), timeoutMin: lim.timeoutSec != null ? String(round(lim.timeoutSec / 60, 2)) : "", maxUsd: lim.maxUsd != null ? String(lim.maxUsd) : "" };
      }
      return out;
    }
    default:
      return v == null ? "" : String(v);
  }
}

function fromRaw(f: FieldSpec, raw: Raw): { value?: unknown; error?: string } {
  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
  switch (f.type) {
    case "switch":
    case "tags":
      return { value: raw };
    case "int": {
      const n = num(raw as string);
      return Number.isInteger(n) ? { value: n } : { error: `${f.label}: enter a whole number` };
    }
    case "number":
    case "currency":
    case "seconds": {
      const n = num(raw as string);
      if (Number.isNaN(n)) return f.optional && (raw as string).trim() === "" ? { value: undefined } : { error: `${f.label}: enter a number` };
      return { value: f.type === "seconds" ? Math.round(n) : n };
    }
    case "percent": {
      const n = num(raw as string);
      return Number.isNaN(n) ? { error: `${f.label}: enter a percentage` } : { value: round(n / 100, 6) };
    }
    case "minutes": {
      const n = num(raw as string);
      return Number.isNaN(n) ? { error: `${f.label}: enter minutes` } : { value: Math.round(n * 60) };
    }
    case "json":
      try {
        return { value: JSON.parse(raw as string) };
      } catch (err) {
        return { error: `${f.label}: not valid JSON (${(err as Error).message})` };
      }
    case "stage-limits": {
      const out: Record<string, { maxTurns: number; timeoutSec?: number; maxUsd?: number }> = {};
      for (const [stage, r] of Object.entries(raw as Record<string, Record<string, string>>)) {
        const turns = Number(r.maxTurns);
        const min = r.timeoutMin?.trim() ? Number(r.timeoutMin) : undefined;
        if (!Number.isInteger(turns) || turns <= 0) return { error: `${stage}: max turns must be a whole number above 0` };
        if (min !== undefined && !(min > 0)) return { error: `${stage}: the time limit must be above 0 (or empty for none)` };
        const usd = r.maxUsd?.trim() ? Number(r.maxUsd) : undefined;
        if (usd !== undefined && !(usd > 0)) return { error: `${stage}: the USD limit must be above 0 (or empty)` };
        out[stage] = { maxTurns: turns, ...(min !== undefined ? { timeoutSec: Math.round(min * 60) } : {}), ...(usd !== undefined ? { maxUsd: usd } : {}) };
      }
      return { value: out };
    }
    default:
      return { value: raw };
  }
}

const STAGE_NAMES: Record<string, string> = { scout: "Scout", concept: "Concept", assets: "Assets", test_connection: "Connection test" };

function TagInput({ value, onChange, placeholder, label }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; label: string }) {
  const [text, setText] = useState("");
  const add = () => {
    const parts = text.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) onChange([...value, ...parts.filter((p) => !value.includes(p))]);
    setText("");
  };
  return (
    <div className="tags" onClick={(e) => (e.currentTarget.querySelector("input") as HTMLInputElement | null)?.focus()}>
      {value.map((t) => (
        <span key={t} className="tag">
          {t}
          <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      <input
        value={text}
        aria-label={label}
        placeholder={value.length ? "Add…" : placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={add}
      />
    </div>
  );
}

/** One settings card: typed fields over one or more settings keys, saved together. The server validates with zod. */
export function SettingsCard({
  title,
  description,
  fields,
  initial,
  actions,
  footerNote,
  id,
}: {
  title: string;
  description?: React.ReactNode;
  fields: FieldSpec[];
  initial: Record<string, unknown>;
  actions: Record<string, FormAction>;
  footerNote?: React.ReactNode;
  id?: string;
}) {
  const start0 = useMemo(() => Object.fromEntries(fields.map((f) => [fid(f), toRaw(f, get(initial[f.key], f.path))])), [fields, initial]);
  const [raw, setRaw] = useState<Record<string, Raw>>(start0);
  const [saved, setSaved] = useState<Record<string, Raw>>(start0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(raw) !== JSON.stringify(saved);
  const update = (f: FieldSpec, v: Raw) => {
    setRaw((r) => ({ ...r, [fid(f)]: v }));
    setError(null);
  };

  const save = () => {
    const values: Record<string, unknown> = {};
    for (const f of fields) {
      const res = fromRaw(f, raw[fid(f)]!);
      if (res.error) {
        setError(res.error);
        return;
      }
      values[f.key] = set(values[f.key] ?? structuredClone(initial[f.key]), f.path, res.value);
    }
    const keys = [...new Set(fields.map((f) => f.key))].filter((k) => fields.some((f) => f.key === k && JSON.stringify(raw[fid(f)]) !== JSON.stringify(saved[fid(f)])));
    start(async () => {
      for (const k of keys) {
        const fd = new FormData();
        fd.set("value", JSON.stringify(values[k]));
        const res = await actions[k]!(null, fd);
        if (!res.ok) {
          setError(res.error);
          return;
        }
      }
      setSaved(raw);
      toast({ title: `${title} saved` });
    });
  };

  const rendered = new Set<string>();
  const renderField = (f: FieldSpec) => {
    const v = raw[fid(f)]!;
    const label = (
      <span className="field-label">
        {f.label} {f.optional && <span className="opt">(optional)</span>}
      </span>
    );
    const help = f.help && <span className="field-help">{f.help}</span>;
    switch (f.type) {
      case "switch":
        return (
          <label key={fid(f)} className="switch-row">
            <span>
              <span className="field-label" style={{ display: "block" }}>
                {f.label}
              </span>
              {help}
            </span>
            <span className="switch">
              <input type="checkbox" aria-label={f.label} checked={v as boolean} onChange={(e) => update(f, e.target.checked)} />
              <span className="track" aria-hidden />
            </span>
          </label>
        );
      case "choice":
        return (
          <div key={fid(f)} className="field" role="radiogroup" aria-label={f.label}>
            {label}
            <div className="choice-grid">
              {f.options!.map((o) => (
                <label key={o.value} className="choice">
                  <input type="radio" name={fid(f)} value={o.value} checked={v === o.value} onChange={() => update(f, o.value)} />
                  <span>
                    <span className="choice-title">{o.title}</span>
                    {o.desc && <span className="choice-desc" style={{ display: "block" }}>{o.desc}</span>}
                  </span>
                </label>
              ))}
            </div>
            {help}
          </div>
        );
      case "tags":
        return (
          <div key={fid(f)} className="field">
            {label}
            <TagInput value={v as string[]} onChange={(t) => update(f, t)} placeholder={f.placeholder} label={f.label} />
            {help}
          </div>
        );
      case "textarea":
      case "json":
        return (
          <label key={fid(f)} className="field">
            {label}
            <textarea
              className={`textarea ${f.type === "json" ? "code" : ""}`}
              aria-label={f.label}
              rows={f.rows ?? (f.type === "json" ? 14 : 3)}
              value={v as string}
              placeholder={f.placeholder}
              spellCheck={f.type !== "json"}
              onChange={(e) => update(f, e.target.value)}
            />
            {help}
          </label>
        );
      case "stage-limits": {
        const rows = v as Record<string, Record<string, string>>;
        return (
          <div key={fid(f)} className="field">
            {label}
            <div className="table-wrap" style={{ border: "1px solid var(--line)", borderRadius: 8 }}>
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th>Max turns</th>
                    <th>Time limit (min)</th>
                    <th>Max USD per run</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(rows).filter(([stage]) => stage !== "verify").map(([stage, r]) => (
                    <tr key={stage}>
                      <td style={{ fontWeight: 500 }}>{STAGE_NAMES[stage] ?? stage}</td>
                      {(["maxTurns", "timeoutMin", "maxUsd"] as const).map((k) => (
                        <td key={k}>
                          <input
                            className="input sm"
                            inputMode="decimal"
                            value={r[k] ?? ""}
                            placeholder={k === "maxTurns" ? undefined : "none"}
                            aria-label={`${STAGE_NAMES[stage] ?? stage}: ${k}`}
                            onChange={(e) => update(f, { ...rows, [stage]: { ...r, [k]: e.target.value } })}
                            style={{ maxWidth: 120 }}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {help}
          </div>
        );
      }
      default: {
        const unit = f.unit ?? (f.type === "percent" ? "%" : f.type === "minutes" ? "min" : f.type === "seconds" ? "sec" : undefined);
        const input = (
          <input
            className="input"
            aria-label={f.label}
            type={f.type === "email" ? "email" : "text"}
            inputMode={["int", "number", "percent", "currency", "minutes", "seconds"].includes(f.type) ? "decimal" : undefined}
            value={v as string}
            placeholder={f.placeholder}
            onChange={(e) => update(f, e.target.value)}
          />
        );
        return (
          <label key={fid(f)} className="field">
            {label}
            {f.type === "currency" || unit ? (
              <div className="input-group">
                {f.type === "currency" && <span className="addon">$</span>}
                {input}
                {unit && <span className="addon">{unit}</span>}
              </div>
            ) : (
              input
            )}
            {help}
          </label>
        );
      }
    }
  };

  return (
    <section className="card setting-card" id={id}>
      <div className="card-head" style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
        <h3>{title}</h3>
        {description && <p className="faint small">{description}</p>}
      </div>
      <div className="card-body">
        {fields.map((f) => {
          if (rendered.has(fid(f))) return null;
          if (f.row) {
            const group = fields.filter((x) => x.row === f.row);
            group.forEach((x) => rendered.add(fid(x)));
            return (
              <div key={`row-${f.row}`} className="field-row">
                {group.map(renderField)}
              </div>
            );
          }
          rendered.add(fid(f));
          return renderField(f);
        })}
      </div>
      <div className="card-foot">
        {error ? <span className="form-message err">{error}</span> : dirty ? <span className="form-message faint xs">Unsaved changes</span> : footerNote ? <span className="form-message faint xs">{footerNote}</span> : null}
        {dirty && (
          <button type="button" className="btn sm ghost" onClick={() => (setRaw(saved), setError(null))} disabled={pending}>
            Discard
          </button>
        )}
        <button type="button" className="btn primary sm" onClick={save} disabled={!dirty || pending}>
          {pending && <LoaderCircle className="spin" aria-hidden />}
          Save
        </button>
      </div>
    </section>
  );
}
