"use client";

import { useState, useTransition } from "react";

export interface ModelChoiceView {
  id: string;
  label: string;
  efforts?: string[];
  defaultEffort?: string;
  note?: string;
}

export interface ModelOptionsView {
  models: ModelChoiceView[];
  efforts: string[];
  allowCustom: boolean;
  source: string;
}

export interface ModelSelection {
  model?: string;
  effort?: string;
}

export const MODEL_STAGES = [
  ["scout", "Scout"],
  ["verify", "Verify"],
  ["concept", "Concept"],
  ["assets", "Assets"],
  ["test_connection", "Test connection"],
] as const;

const CUSTOM = "__custom__";

function effortsFor(options: ModelOptionsView, model: string | undefined, fallbackModel?: string): string[] {
  const m = options.models.find((x) => x.id === (model || fallbackModel));
  return m?.efforts ?? options.efforts;
}

function ModelPicker({
  options,
  value,
  onChange,
  inheritLabel,
  inheritModel,
}: {
  options: ModelOptionsView;
  value: ModelSelection;
  onChange: (v: ModelSelection) => void;
  /** "CLI default" for the harness default, "Same as default" for stage overrides. */
  inheritLabel: string;
  inheritModel?: string;
}) {
  const known = !value.model || options.models.some((m) => m.id === value.model);
  const [custom, setCustom] = useState(!known);
  const efforts = effortsFor(options, value.model, inheritModel);
  const selected = options.models.find((m) => m.id === value.model);
  return (
    <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
      <select
        aria-label="Model"
        value={custom ? CUSTOM : (value.model ?? "")}
        onChange={(e) => {
          if (e.target.value === CUSTOM) {
            setCustom(true);
            return;
          }
          setCustom(false);
          const model = e.target.value || undefined;
          const allowed = effortsFor(options, model, inheritModel);
          onChange({ model, effort: value.effort && allowed.includes(value.effort) ? value.effort : undefined });
        }}
        style={{ minWidth: 190 }}
      >
        <option value="">{inheritLabel}</option>
        {options.models.map((m) => (
          <option key={m.id} value={m.id} title={m.note}>
            {m.label === m.id ? m.id : `${m.label} — ${m.id}`}
          </option>
        ))}
        {options.allowCustom && <option value={CUSTOM}>Other model id…</option>}
      </select>
      {custom && (
        <input
          type="text"
          aria-label="Custom model id"
          placeholder="model id"
          value={value.model ?? ""}
          onChange={(e) => onChange({ ...value, model: e.target.value.trim() || undefined })}
          style={{ width: 170 }}
        />
      )}
      <select
        aria-label="Reasoning level"
        value={value.effort ?? ""}
        onChange={(e) => onChange({ ...value, effort: e.target.value || undefined })}
        disabled={efforts.length === 0}
        title={efforts.length === 0 ? "This model has no reasoning setting" : undefined}
        style={{ minWidth: 150 }}
      >
        <option value="">
          {efforts.length === 0 ? "no reasoning setting" : inheritLabel === "CLI default" ? `reasoning: default${selected?.defaultEffort ? ` (${selected.defaultEffort})` : ""}` : "reasoning: same as default"}
        </option>
        {efforts.map((e) => (
          <option key={e} value={e}>
            reasoning: {e}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ModelSettings({
  harnessId,
  options,
  initial,
  initialStages,
  save,
}: {
  harnessId: string;
  options: ModelOptionsView;
  initial: ModelSelection;
  initialStages: Record<string, ModelSelection>;
  save: (harnessId: string, defaults: ModelSelection, stages: Record<string, ModelSelection>) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [defaults, setDefaults] = useState<ModelSelection>(initial);
  const [stages, setStages] = useState<Record<string, ModelSelection>>(initialStages);
  const [open, setOpen] = useState(Object.values(initialStages).some((v) => v.model || v.effort));
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty =
    JSON.stringify(defaults) !== JSON.stringify(initial) || JSON.stringify(stages) !== JSON.stringify(initialStages);

  return (
    <div className="model-settings">
      <div className="row" style={{ gap: 8 }}>
        <span className="small muted" style={{ width: 104 }}>
          Default
        </span>
        <ModelPicker options={options} value={defaults} onChange={setDefaults} inheritLabel="CLI default" />
        <button type="button" className="ghost small" onClick={() => setOpen((o) => !o)}>
          {open ? "▾" : "▸"} per stage
        </button>
        <button
          type="button"
          className="primary small"
          disabled={!dirty || pending}
          onClick={() =>
            start(async () => {
              const res = await save(harnessId, defaults, stages);
              setStatus(res.ok ? "Saved — applies to the next run." : (res.error ?? "Could not save"));
            })
          }
        >
          {pending ? "Saving…" : "Save"}
        </button>
        {status && <span className={status.startsWith("Saved") ? "form-ok" : "form-error"}>{status}</span>}
      </div>
      {open && (
        <div style={{ marginTop: 6 }}>
          {MODEL_STAGES.map(([stage, label]) => (
            <div key={stage} className="row" style={{ gap: 8, marginTop: 4 }}>
              <span className="small muted" style={{ width: 104 }}>
                {label}
              </span>
              <ModelPicker
                options={options}
                value={stages[stage] ?? {}}
                onChange={(v) => setStages((s) => ({ ...s, [stage]: v }))}
                inheritLabel="Same as default"
                inheritModel={defaults.model}
              />
            </div>
          ))}
        </div>
      )}
      <div className="small faint" style={{ marginTop: 4 }}>
        Models: {options.source}
      </div>
    </div>
  );
}
