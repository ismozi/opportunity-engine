"use client";

import { useState, useTransition } from "react";
import { Layers, LoaderCircle, Route } from "lucide-react";
import { toast } from "../components/client";

export interface ParallelView {
  concurrency: number;
  perHarness: number;
  /** Per harness: its own limit (null = the default above). */
  harnesses: Array<{ id: string; label: string; limit: number | null }>;
}

export interface StageRouteView {
  stage: string;
  label: string;
  /** Chosen harness id, or "" for automatic (the priority order). */
  harness: string;
  fallback: boolean;
  /** Verify only: prefer a harness other than Scout's (automatic routing only). */
  crossCheck?: boolean;
}

export type SaveResult = { ok: boolean; error?: string };

function SaveRow({ dirty, pending, error, onSave }: { dirty: boolean; pending: boolean; error: string | null; onSave: () => void }) {
  return (
    <div className="card-foot" style={{ justifyContent: "flex-end" }}>
      {error && <span className="form-message err">{error}</span>}
      {dirty && !error && <span className="faint xs">Unsaved changes</span>}
      <button type="button" className="btn primary sm" disabled={!dirty || pending} onClick={onSave}>
        {pending && <LoaderCircle className="spin" aria-hidden />}
        Save
      </button>
    </div>
  );
}

const clampInt = (v: string, max = 20) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : 1;
};

/** How many jobs run side by side: overall, and on each harness. */
export function ParallelSettings({ initial, save }: { initial: ParallelView; save: (v: ParallelView) => Promise<SaveResult> }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const ceiling = v.harnesses.reduce((sum, h) => sum + (h.limit ?? v.perHarness), 0);

  return (
    <div className="card">
      <div className="card-head">
        <Layers size={16} aria-hidden />
        <h3>Parallel runs</h3>
        <span className="hint">Jobs run side by side up to both limits. Each running job uses its harness's quota.</span>
      </div>
      <div className="card-body stack">
        <div className="field-row">
          <label className="field">
            <span className="field-label">Jobs at once</span>
            <input className="input" type="number" min={1} max={20} value={v.concurrency} onChange={(e) => setV({ ...v, concurrency: clampInt(e.target.value) })} />
            <span className="field-help">Across every harness.</span>
          </label>
          <label className="field">
            <span className="field-label">Per harness (default)</span>
            <input className="input" type="number" min={1} max={20} value={v.perHarness} onChange={(e) => setV({ ...v, perHarness: clampInt(e.target.value) })} />
            <span className="field-help">For harnesses without their own limit below.</span>
          </label>
        </div>
        {v.harnesses.length > 0 && (
          <div className="field-row">
            {v.harnesses.map((h, i) => (
              <label key={h.id} className="field">
                <span className="field-label">{h.label}</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={20}
                  placeholder={`Default (${v.perHarness})`}
                  value={h.limit ?? ""}
                  onChange={(e) => {
                    const harnesses = [...v.harnesses];
                    harnesses[i] = { ...h, limit: e.target.value === "" ? null : clampInt(e.target.value) };
                    setV({ ...v, harnesses });
                  }}
                />
              </label>
            ))}
          </div>
        )}
        {ceiling < v.concurrency && (
          <span className="field-help">
            The harness limits add up to {ceiling}, so at most {ceiling} job{ceiling === 1 ? "" : "s"} can run at once.
          </span>
        )}
      </div>
      <SaveRow
        dirty={dirty}
        pending={pending}
        error={error}
        onSave={() =>
          start(async () => {
            const res = await save(v);
            if (res.ok) {
              setError(null);
              setSaved(v);
              toast({ title: "Parallel runs saved", description: "The worker picks them up on its next tick." });
            } else setError(res.error ?? "Could not save");
          })
        }
      />
    </div>
  );
}

/** Which harness runs each stage of the pipeline. */
export function StageRouting({
  initial,
  harnesses,
  save,
}: {
  initial: StageRouteView[];
  harnesses: Array<{ id: string; label: string; ranked: boolean }>;
  save: (routes: StageRouteView[]) => Promise<SaveResult>;
}) {
  const [routes, setRoutes] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(routes) !== JSON.stringify(saved);
  const set = (i: number, patch: Partial<StageRouteView>) => setRoutes((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="card">
      <div className="card-head">
        <Route size={16} aria-hidden />
        <h3>Harness for each stage</h3>
        <span className="hint">Automatic uses the first available harness in the order above.</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Stage</th>
              <th>Harness</th>
              <th>If it is unavailable</th>
            </tr>
          </thead>
          <tbody>
            {routes.map((r, i) => (
              <tr key={r.stage}>
                <td style={{ fontWeight: 500 }}>{r.label}</td>
                <td>
                  <select className="select sm" aria-label={`${r.label}: harness`} value={r.harness} onChange={(e) => set(i, { harness: e.target.value })} style={{ minWidth: 150 }}>
                    <option value="">Automatic</option>
                    {harnesses.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                        {h.ranked ? "" : " (not in the order)"}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {r.harness ? (
                    <label className="row" style={{ gap: 8 }}>
                      <input type="checkbox" checked={r.fallback} onChange={(e) => set(i, { fallback: e.target.checked })} />
                      <span className="small">{r.fallback ? "Use the next one in the order" : "Wait for it"}</span>
                    </label>
                  ) : r.crossCheck !== undefined ? (
                    <label className="row" style={{ gap: 8 }} title="Verify prefers a harness other than the one that ran Scout on the same idea">
                      <input type="checkbox" checked={r.crossCheck} onChange={(e) => set(i, { crossCheck: e.target.checked })} />
                      <span className="small">Cross-model check (not Scout&apos;s harness)</span>
                    </label>
                  ) : (
                    <span className="faint small">Next one in the order</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SaveRow
        dirty={dirty}
        pending={pending}
        error={error}
        onSave={() =>
          start(async () => {
            const res = await save(routes);
            if (res.ok) {
              setError(null);
              setSaved(routes);
              toast({ title: "Stage routing saved", description: "It applies to jobs that haven't started yet." });
            } else setError(res.error ?? "Could not save");
          })
        }
      />
    </div>
  );
}
