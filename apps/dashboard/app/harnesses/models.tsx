"use client";

import { useState, useTransition } from "react";
import { ChevronDown, ChevronRight, LoaderCircle, SlidersHorizontal } from "lucide-react";
import { toast } from "../components/client";

export interface ModelChoiceView {
  id: string;
  label: string;
  efforts?: string[];
  defaultEffort?: string;
  note?: string;
  advisors?: string[];
}

export interface ModelOptionsView {
  models: ModelChoiceView[];
  efforts: string[];
  advisors?: ModelChoiceView[];
  allowCustom: boolean;
  source: string;
}

export interface ModelSelection {
  model?: string;
  effort?: string;
  /** Advisor model id, or "off". */
  advisor?: string;
}

export const MODEL_STAGES = [
  ["idea_chat", "Idea chat"],
  ["scout", "Scout"],
  ["pitch", "Pitch"],
  ["film_brief", "Film brief"],
  ["video", "Video (film build)"],
  ["video_edit", "Video Editing"],
  ["concept", "Concept"],
  ["assets", "Assets"],
  ["design", "Design"],
  ["audit", "Audit"],
  ["test_connection", "Connection test"],
] as const;

const CUSTOM = "__custom__";
const ADVISOR_OFF = "off";

/** The advisors a model accepts (all of them for a typed-in or unknown model: the CLI checks the pairing). */
function advisorsFor(options: ModelOptionsView, model: string | undefined, fallbackModel?: string): ModelChoiceView[] {
  const all = options.advisors ?? [];
  const accepted = options.models.find((x) => x.id === (model || fallbackModel))?.advisors;
  return accepted ? all.filter((a) => accepted.includes(a.id)) : all;
}

function effortsFor(options: ModelOptionsView, model: string | undefined, fallbackModel?: string): string[] {
  const m = options.models.find((x) => x.id === (model || fallbackModel));
  return m?.efforts ?? options.efforts;
}

function ModelPicker({
  options,
  value,
  onChange,
  inherit,
  inheritModel,
  label,
}: {
  options: ModelOptionsView;
  value: ModelSelection;
  onChange: (v: ModelSelection) => void;
  /** What an empty choice means: the CLI's own default, or the harness default (for stage overrides). */
  inherit: "cli" | "default";
  inheritModel?: string;
  label: string;
}) {
  const known = !value.model || options.models.some((m) => m.id === value.model);
  const [custom, setCustom] = useState(!known);
  const efforts = effortsFor(options, value.model, inheritModel);
  const selected = options.models.find((m) => m.id === value.model);
  const advisors = advisorsFor(options, value.model, inheritModel);
  return (
    <>
      <div className="model-choice">
        <select
          className="select sm"
          aria-label={`${label}: model`}
          value={custom ? CUSTOM : (value.model ?? "")}
          onChange={(e) => {
            if (e.target.value === CUSTOM) {
              setCustom(true);
              return;
            }
            setCustom(false);
            const model = e.target.value || undefined;
            const allowed = effortsFor(options, model, inheritModel);
            const advisorOk = !value.advisor || value.advisor === ADVISOR_OFF || advisorsFor(options, model, inheritModel).some((a) => a.id === value.advisor);
            onChange({ model, effort: value.effort && allowed.includes(value.effort) ? value.effort : undefined, advisor: advisorOk ? value.advisor : undefined });
          }}
        >
          <option value="">{inherit === "cli" ? "The CLI's default model" : "Same as the default"}</option>
          {options.models.map((m) => (
            <option key={m.id} value={m.id} title={m.note}>
              {m.label === m.id ? m.id : `${m.label} (${m.id})`}
            </option>
          ))}
          {options.allowCustom && <option value={CUSTOM}>Another model id…</option>}
        </select>
        {custom && (
          <input
            className="input sm"
            aria-label={`${label}: custom model id`}
            placeholder="model id"
            value={value.model ?? ""}
            onChange={(e) => onChange({ ...value, model: e.target.value.trim() || undefined })}
            style={{ maxWidth: 170 }}
          />
        )}
      </div>
      <select
        className="select sm"
        aria-label={`${label}: reasoning level`}
        value={value.effort ?? ""}
        onChange={(e) => onChange({ ...value, effort: e.target.value || undefined })}
        disabled={efforts.length === 0}
        title={efforts.length === 0 ? "This model has no reasoning setting" : undefined}
      >
        <option value="">
          {efforts.length === 0 ? "No reasoning setting" : inherit === "cli" ? `Default reasoning${selected?.defaultEffort ? ` (${selected.defaultEffort})` : ""}` : "Same reasoning as the default"}
        </option>
        {efforts.map((e) => (
          <option key={e} value={e}>
            Reasoning: {e}
          </option>
        ))}
      </select>
      {options.advisors && (
        <select
          className="select sm"
          aria-label={`${label}: advisor`}
          value={value.advisor ?? ""}
          onChange={(e) => onChange({ ...value, advisor: e.target.value || undefined })}
          title="A stronger model the agent consults at decision points. Its reads count toward your usage."
        >
          <option value="">{inherit === "cli" ? "The CLI's advisor setting" : "Same advisor as the default"}</option>
          <option value={ADVISOR_OFF}>No advisor</option>
          {advisors.map((a) => (
            <option key={a.id} value={a.id} title={a.note}>
              Advisor: {a.label}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

/** Model + reasoning level (+ advisor, on Claude Code) for one harness, with optional per-stage overrides. Applies to the next run. */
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
  const overrides = Object.values(stages).filter((v) => v.model || v.effort || v.advisor).length;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState({ defaults: initial, stages: initialStages });
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(defaults) !== JSON.stringify(saved.defaults) || JSON.stringify(stages) !== JSON.stringify(saved.stages);

  return (
    <div className="subpanel" style={{ gridColumn: "1 / -1" }}>
      <div className="subpanel-title">
        <SlidersHorizontal aria-hidden />
        {options.advisors ? "Model, reasoning and advisor" : "Model and reasoning"}
        <span className="faint" style={{ fontWeight: 400 }}>
          · {options.source}
        </span>
      </div>
      <div className={options.advisors ? "model-row with-advisor" : "model-row"}>
        <span className="lbl">Every stage</span>
        <ModelPicker options={options} value={defaults} onChange={setDefaults} inherit="cli" label={`${harnessId} default`} />
      </div>
      <div>
        <button type="button" className="btn ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
          Per-stage overrides{overrides ? ` (${overrides})` : ""}
        </button>
      </div>
      {open &&
        MODEL_STAGES.map(([stage, label]) => (
          <div key={stage} className={options.advisors ? "model-row with-advisor" : "model-row"}>
            <span className="lbl" style={{ paddingLeft: 12 }}>
              {label}
            </span>
            <ModelPicker options={options} value={stages[stage] ?? {}} onChange={(v) => setStages((s) => ({ ...s, [stage]: v }))} inherit="default" inheritModel={defaults.model} label={`${harnessId} ${label}`} />
          </div>
        ))}
      <div className={`row harness-save-row ${dirty ? "dirty" : ""}`} style={{ justifyContent: "flex-end" }}>
        {error && <span className="form-message err">{error}</span>}
        {dirty && !error && <span className="faint xs">Unsaved changes</span>}
        <button
          type="button"
          className="btn primary sm"
          disabled={!dirty || pending}
          onClick={() =>
            start(async () => {
              const res = await save(harnessId, defaults, stages);
              if (res.ok) {
                setError(null);
                setSaved({ defaults, stages });
                toast({ title: "Model settings saved", description: "They apply to the next run." });
              } else setError(res.error ?? "Could not save");
            })
          }
        >
          {pending && <LoaderCircle className="spin" aria-hidden />}
          Save
        </button>
      </div>
    </div>
  );
}
