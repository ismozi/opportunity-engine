"use server";

import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  HUMAN,
  SettingsSchema,
  cancelJob,
  clearCooldown,
  getSettings,
  markNotificationRead,
  promptsDir,
  resumePaused,
  setKillSwitch,
  setSetting,
  transition,
  updateHarnessSettings,
  type SettingsKey,
  type State,
} from "@oe/core";
import { loadPrompt, reevaluateBlocked, requestScout, requestTestConnection, retryJob, snapshotPrompt } from "@oe/stages";
import { getDb } from "../lib/db";
import { detectAll } from "../lib/runners";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function runScout(): Promise<void> {
  const { job } = requestScout(getDb(), "manual");
  redirect(`/jobs/${job.id}`);
}

export async function toggleKillSwitch(engaged: boolean): Promise<void> {
  const db = getDb();
  setKillSwitch(db, engaged, engaged ? "engaged from the dashboard" : "");
  if (!engaged) resumePaused(db);
  revalidatePath("/", "layout");
}

export async function setHarnessEnabled(id: string, enabled: boolean): Promise<void> {
  const db = getDb();
  updateHarnessSettings(db, id, { enabled });
  if (enabled) reevaluateBlocked(db);
  revalidatePath("/", "layout");
}

export async function reorderHarnesses(ids: string[]): Promise<void> {
  const db = getDb();
  const known = new Set([...getSettings(db).harnessPriority, ...Object.keys(getSettings(db).harnesses)]);
  const clean = ids.filter((id) => known.has(id));
  setSetting(db, "harnessPriority", [...new Set(clean)]);
  reevaluateBlocked(db);
  revalidatePath("/harnesses");
}

export async function testConnection(id: string): Promise<void> {
  const { job } = requestTestConnection(getDb(), id);
  redirect(`/jobs/${job.id}`);
}

export async function redetect(): Promise<void> {
  const db = getDb();
  await detectAll(db, getSettings(db));
  reevaluateBlocked(db);
  revalidatePath("/harnesses");
}

export async function clearHarnessCooldown(id: string): Promise<void> {
  const db = getDb();
  clearCooldown(db, id);
  reevaluateBlocked(db);
  revalidatePath("/", "layout");
}

export async function retry(jobId: number): Promise<void> {
  retryJob(getDb(), jobId);
  revalidatePath(`/jobs/${jobId}`);
}

export async function cancel(jobId: number): Promise<void> {
  cancelJob(getDb(), jobId);
  revalidatePath(`/jobs/${jobId}`);
}

/** Kill / Park / Unpark from the opportunity page (human actor; reason required). */
export async function humanTransition(opportunityId: number, to: State, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const reason = String(form.get("reason") ?? "").trim();
  try {
    transition(getDb(), { opportunityId, to, actor: HUMAN, reason });
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  revalidatePath(`/opportunities/${opportunityId}`);
  revalidatePath("/");
  return { ok: true, message: `Moved to ${to}.` };
}

export async function markAllNotificationsRead(): Promise<void> {
  markNotificationRead(getDb(), "all");
  revalidatePath("/", "layout");
}

/** Saves one top-level settings key from a JSON value (validated with the settings zod schema). */
export async function saveSetting(key: SettingsKey, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const raw = String(form.get("value") ?? "");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    return { ok: false, error: `Not valid JSON: ${(err as Error).message}` };
  }
  const parsed = SettingsSchema.shape[key].safeParse(value);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join(".") || key}: ${i.message}`).join("; ") };
  const db = getDb();
  setSetting(db, key, parsed.data as never);
  if (key === "harnesses" || key === "harnessPriority" || key === "stageOverrides") reevaluateBlocked(db);
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved." };
}

/** Saves a prompt file. The next run records it as a new version (content hash); the old text stays in the DB. */
export async function savePrompt(name: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const files = readdirSync(promptsDir()).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
  if (!files.includes(name)) return { ok: false, error: `unknown prompt ${name}` };
  const content = String(form.get("content") ?? "").replace(/\r\n/g, "\n");
  if (!content.includes("{output_path}") || !content.includes("{output_schema}")) {
    return { ok: false, error: "A prompt must keep the output contract: {output_path} and {output_schema}." };
  }
  const db = getDb();
  snapshotPrompt(db, loadPrompt(name)); // keep the previous text even if it never ran
  writeFileSync(path.join(promptsDir(), `${name}.md`), content);
  const next = loadPrompt(name);
  snapshotPrompt(db, next);
  revalidatePath("/prompts");
  return { ok: true, message: `Saved as ${next.version}.` };
}

const MODEL_ID = /^[A-Za-z0-9._:[\]/-]{1,80}$/;
const EFFORT = /^[a-z]{1,16}$/;

/** Model + reasoning level per harness, with optional per-stage overrides. Applies to the next run. */
export async function saveHarnessModels(
  harnessId: string,
  defaults: { model?: string; effort?: string },
  stages: Record<string, { model?: string; effort?: string }>,
): Promise<{ ok: boolean; error?: string }> {
  const clean = (v: { model?: string; effort?: string }) => {
    const model = v.model?.trim() || undefined;
    const effort = v.effort?.trim() || undefined;
    if (model && !MODEL_ID.test(model)) throw new Error(`invalid model id "${model}"`);
    if (effort && !EFFORT.test(effort)) throw new Error(`invalid reasoning level "${effort}"`);
    return { model, effort };
  };
  try {
    const db = getDb();
    const s = getSettings(db);
    const h = s.harnesses[harnessId];
    if (!h) return { ok: false, error: `unknown harness ${harnessId}` };
    const d = clean(defaults);
    const stageModels: Record<string, { model?: string; effort?: string }> = {};
    for (const [stage, v] of Object.entries(stages)) {
      const c = clean(v);
      if (c.model || c.effort) stageModels[stage] = c;
    }
    const definition = { ...h.definition, model: d.model, effort: d.effort, reasoningEffort: undefined };
    setSetting(db, "harnesses", { ...s.harnesses, [harnessId]: { ...h, definition, stageModels } });
    revalidatePath("/harnesses");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
