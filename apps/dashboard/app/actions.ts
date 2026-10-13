"use server";

import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  HUMAN,
  ReelDecisionSchema,
  FilmRerunSchema,
  SettingsSchema,
  TestPlanSchema,
  addPost,
  setPostReplies,
  updatePlan,
  cancelJob,
  clearCooldown,
  ROUTABLE_STAGES,
  getSettings,
  markNotificationRead,
  promptsDir,
  resumePaused,
  setKillSwitch,
  setSetting,
  setTaste,
  tasteProfile,
  TASTE_THRESHOLDS,
  transition,
  updateHarnessSettings,
  type SettingsKey,
  type State,
  type TasteSource,
  type TasteVerdict,
  likeVideo,
  systemEvent,
} from "@oe/core";
import {
  applyScoreBar,
  approvePublish,
  goDeeper,
  validateIdea,
  rerunFilm,
  passOnIdea,
  requestBacklogPitches,
  requestBacklogVideos,
  requestPitch,
  requestVideo,
  requestVideoEdit,
  closeStoppedTests,
  edgeFromEnv,
  loadPrompt,
  markVerified,
  reevaluateBlocked,
  requestVerify,
  reviveOpportunity,
  rejectApproval,
  requestAssets,
  requestConcept,
  requestDesign,
  requestAudit,
  requestScout,
  requestScouts,
  requestTestConnection,
  retryJob,
  snapshotPrompt,
  syncEdge,
} from "@oe/stages";
import { getDb } from "../lib/db";
import { detectAll } from "../lib/runners";
import { attentionItems } from "../lib/attention";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function runScout(count = 1): Promise<void> {
  const db = getDb();
  if (count <= 1) {
    const { job } = requestScout(db, "manual");
    redirect(`/jobs/${job.id}`);
  }
  // Several runs side by side: their jobs are listed together on the Jobs page.
  requestScouts(db, count);
  redirect("/jobs");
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
  // A killed or parked idea stops collecting signups now; if the edge is unreachable, the worker retries each sync.
  let note = "";
  const edge = to === "KILLED" || to === "PARKED" ? edgeFromEnv() : null;
  if (edge) {
    try {
      const closed = await closeStoppedTests(getDb(), edge);
      if (closed.length) note = ` Closed the waitlist of ${closed.length} live test(s).`;
    } catch (err) {
      note = ` Its live waitlist is not closed yet (${(err as Error).message}); the worker retries at every sync.`;
    }
  }
  revalidatePath(`/opportunities/${opportunityId}`);
  revalidatePath("/");
  return { ok: true, message: `Moved to ${to}.${note}` };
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

type ModelSelection = { model?: string; effort?: string; advisor?: string };

/** Model + reasoning level (+ advisor) per harness, with optional per-stage overrides. Applies to the next run. */
export async function saveHarnessModels(
  harnessId: string,
  defaults: ModelSelection,
  stages: Record<string, ModelSelection>,
): Promise<{ ok: boolean; error?: string }> {
  const clean = (v: ModelSelection): ModelSelection => {
    const model = v.model?.trim() || undefined;
    const effort = v.effort?.trim() || undefined;
    const advisor = v.advisor?.trim() || undefined;
    if (model && !MODEL_ID.test(model)) throw new Error(`invalid model id "${model}"`);
    if (effort && !EFFORT.test(effort)) throw new Error(`invalid reasoning level "${effort}"`);
    if (advisor && !MODEL_ID.test(advisor)) throw new Error(`invalid advisor "${advisor}"`);
    return { model, effort, advisor };
  };
  try {
    const db = getDb();
    const s = getSettings(db);
    const h = s.harnesses[harnessId];
    if (!h) return { ok: false, error: `unknown harness ${harnessId}` };
    const d = clean(defaults);
    if ((d.advisor || Object.values(stages).some((v) => v.advisor)) && h.definition.adapter !== "claude-code")
      return { ok: false, error: "only Claude Code has an advisor" };
    const stageModels: Record<string, ModelSelection> = {};
    for (const [stage, v] of Object.entries(stages)) {
      const c = clean(v);
      if (c.model || c.effort || c.advisor) stageModels[stage] = c;
    }
    const definition = { ...h.definition, model: d.model, effort: d.effort, advisor: d.advisor, reasoningEffort: undefined };
    setSetting(db, "harnesses", { ...s.harnesses, [harnessId]: { ...h, definition, stageModels } });
    revalidatePath("/harnesses");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** "Parallel runs" on the Harnesses page: jobs at once overall and per harness. */
export async function saveParallelism(v: {
  concurrency: number;
  perHarness: number;
  harnesses: Array<{ id: string; limit: number | null }>;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const db = getDb();
    const s = getSettings(db);
    setSetting(db, "worker", { ...s.worker, concurrency: v.concurrency, perHarnessConcurrency: v.perHarness });
    const harnesses = { ...s.harnesses };
    for (const { id, limit } of v.harnesses) {
      if (!harnesses[id]) continue;
      const { concurrency: _old, ...rest } = harnesses[id]!;
      harnesses[id] = limit == null ? rest : { ...rest, concurrency: limit };
    }
    setSetting(db, "harnesses", harnesses);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** "Harness for each stage" on the Harnesses page. Other keys of a stage's override (a priority list) are kept. */
export async function saveStageRouting(
  routes: Array<{ stage: string; harness: string; fallback: boolean; crossCheck?: boolean }>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const db = getDb();
    const s = getSettings(db);
    const overrides = { ...s.stageOverrides };
    for (const r of routes) {
      if (!(ROUTABLE_STAGES as readonly string[]).includes(r.stage)) throw new Error(`unknown stage ${r.stage}`);
      if (r.harness && !s.harnesses[r.harness]) throw new Error(`unknown harness ${r.harness}`);
      const { harness: _h, fallback: _f, ...rest } = overrides[r.stage] ?? {};
      const next: (typeof overrides)[string] = r.harness ? { ...rest, harness: r.harness, fallback: r.fallback } : { ...rest };
      if (r.crossCheck !== undefined) {
        if (r.crossCheck) next.preferDifferentFromStage = "scout";
        else delete next.preferDifferentFromStage;
      }
      if (Object.keys(next).length) overrides[r.stage] = next;
      else delete overrides[r.stage];
    }
    setSetting(db, "stageOverrides", overrides);
    reevaluateBlocked(db);
    revalidatePath("/harnesses");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─────────────────────────── M2 ───────────────────────────

export async function runConcept(opportunityId: number): Promise<void> {
  const { job } = requestConcept(getDb(), opportunityId);
  redirect(`/jobs/${job.id}`);
}

export async function regenerateAssets(conceptId: number): Promise<void> {
  const { job } = requestAssets(getDb(), conceptId);
  redirect(`/jobs/${job.id}`);
}

/** A new art direction for a concept's latest landing page (same copy and kit, a new version to approve). */
export async function redesignLanding(conceptId: number): Promise<void> {
  const { job } = requestDesign(getDb(), conceptId);
  redirect(`/jobs/${job.id}`);
}

/** Runs the audit of a test page (again). */
export async function runAuditAction(bundleId: number): Promise<void> {
  const { job } = requestAudit(getDb(), bundleId, "requested by you");
  redirect(`/jobs/${job.id}`);
}

/**
 * The publish gate (guardrail 1a): your click approves exactly this bundle under this subdomain. An agent-written
 * page needs its audit first; with high-severity findings, only after you confirm them.
 */
export async function approvePublishAction(approvalId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  let jobId: number;
  try {
    jobId = approvePublish(getDb(), approvalId, String(form.get("projectName") ?? ""), { acceptHighAuditIssues: form.get("acceptHighAuditIssues") === "yes" }).id;
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  redirect(`/jobs/${jobId}`);
}

export async function rejectPublishAction(approvalId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    rejectApproval(getDb(), approvalId, String(form.get("note") ?? ""));
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Rejected." };
}

export async function syncNow(): Promise<ActionResult> {
  const edge = edgeFromEnv();
  if (!edge) return { ok: false, error: "The edge is not configured (OE_EDGE_URL / OE_EDGE_SECRET)." };
  try {
    const n = await syncEdge(getDb(), edge);
    revalidatePath("/", "layout");
    const parts = Object.entries(n).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`);
    return { ok: true, message: parts.length ? `Synced: ${parts.join(", ")}.` : "Up to date." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Before the test starts: plain edit. After: needs a reason and is recorded as an amendment. */
export async function savePlan(conceptId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  let plan: unknown;
  try {
    plan = JSON.parse(String(form.get("plan") ?? ""));
  } catch (err) {
    return { ok: false, error: `Not valid JSON: ${(err as Error).message}` };
  }
  const parsed = TestPlanSchema.safeParse(plan);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  try {
    const c = updatePlan(getDb(), conceptId, parsed.data, String(form.get("reason") ?? ""));
    revalidatePath(`/opportunities/${c.opportunityId}`);
    return { ok: true, message: c.planLockedAt ? "Amended (logged with your reason)." : "Saved." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function markPosted(conceptId: number, testId: string | null, threadUrl: string, platform: string): Promise<void> {
  const db = getDb();
  addPost(db, { conceptId, testId, threadUrl, platform });
  revalidatePath("/opportunities", "layout");
}

export async function saveReplies(postId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  setPostReplies(getDb(), postId, String(form.get("replies") ?? "").slice(0, 20_000));
  revalidatePath("/opportunities", "layout");
  return { ok: true, message: "Saved." };
}

// ─────────────────────────── your calls on Verify ───────────────────────────

/** Borderline (or revived) opportunity → VERIFIED, on your reason. The evidence rule is re-checked first. */
export async function markVerifiedAction(opportunityId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const { conceptJob } = markVerified(getDb(), opportunityId, String(form.get("reason") ?? ""));
    revalidatePath("/", "layout");
    return { ok: true, message: conceptJob ? "Marked verified. Concept is queued." : "Marked verified." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function rerunVerify(opportunityId: number): Promise<void> {
  const { job } = requestVerify(getDb(), opportunityId);
  redirect(`/jobs/${job.id}`);
}

/** Decide an opportunity judged "borderline" before the score bar existed, from the scores Verify already gave. */
export async function applyScoreBarAction(opportunityId: number): Promise<ActionResult> {
  try {
    const r = applyScoreBar(getDb(), opportunityId);
    revalidatePath("/", "layout");
    return {
      ok: true,
      message: r.to === "KILLED" ? `Below the bar at ${r.score.toFixed(1)}: killed. You can revive it.` : `Verified at ${r.score.toFixed(1)}.${r.conceptJob ? " Concept is queued." : ""}`,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/**
 * Hide a "Needs you" item, or show it again (undo). Only ids still on the list are kept, so the stored list stays
 * short and an item that goes away and comes back shows again.
 */
export async function dismissAttentionAction(id: string, dismissed = true): Promise<ActionResult> {
  try {
    const db = getDb();
    const s = getSettings(db);
    const current = new Set(attentionItems(db, s, Date.now(), { includeDismissed: true }).map((i) => i.id));
    const next = new Set(s.dismissedAttention.filter((x) => current.has(x)));
    if (dismissed) next.add(id);
    else next.delete(id);
    setSetting(db, "dismissedAttention", [...next].slice(-500));
    revalidatePath("/", "layout");
    return { ok: true, message: dismissed ? "Dismissed" : "Back on the list" };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Undo a judgment kill (the verifier's or yours), back to the stage it was killed from. */
export async function reviveAction(opportunityId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const { to } = reviveOpportunity(getDb(), opportunityId, String(form.get("reason") ?? ""));
    revalidatePath("/", "layout");
    return { ok: true, message: `Revived: back to ${to.toLowerCase().replace(/_/g, " ")}.` };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}


// ─────────────────────────── first look (pitches) ───────────────────────────

export async function validateReelAction(videoId: number, reason: string): Promise<ActionResult> {
  try {
    const input = ReelDecisionSchema.parse({ videoId, reason });
    const result = validateIdea(getDb(), input.videoId, input.reason);
    revalidatePath("/", "layout");
    return { ok: true, message: result.pitchJob ? "Validated. Making its page; Concept and test assets follow." : "Validated. Continuing from its existing page." };
  } catch (err) { return { ok: false, error: (err as Error).message }; }
}

export async function rerunFilmAction(videoId: number, mode: "build" | "film"): Promise<ActionResult & { jobId?: number }> {
  try {
    const input = FilmRerunSchema.parse({ videoId, mode });
    const { job, created } = rerunFilm(getDb(), input.videoId, input.mode);
    revalidatePath("/", "layout");
    return { ok: true, jobId: job.id, message: created ? mode === "build" ? "Rebuilding this Film brief. The current film stays until it is ready." : "Finding a new Film brief, then building it. The current film stays until it is ready." : "A film job is already in progress." };
  } catch (err) { return { ok: false, error: (err as Error).message }; }
}

/** "Go deeper" on a pitch: verifies it (your call or a revive, with your reason) and starts Concept from the pitch. */
export async function goDeeperAction(opportunityId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const { from } = goDeeper(getDb(), opportunityId, String(form.get("reason") ?? ""));
    revalidatePath("/", "layout");
    return { ok: true, message: `${from === "killed" ? "Revived and verified. " : from === "your_call" ? "Verified on your call. " : ""}Concept is designing products from this pitch; their pages and kits follow.` };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** "Not for me": kills it with your reason (you can revive it), or agrees with Verify's kill. */
export async function passAction(opportunityId: number, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const { killed } = passOnIdea(getDb(), opportunityId, String(form.get("reason") ?? ""));
    revalidatePath("/", "layout");
    return { ok: true, message: killed ? "Passed. It's killed with your reason; you can revive it." : "Noted: you agree with Verify." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Your like or dislike on an idea (null clears it): Scout leans toward the liked kind, harder as they add up. */
export async function setTasteAction(opportunityId: number, verdict: TasteVerdict | null, source: TasteSource): Promise<ActionResult> {
  try {
    const database = getDb();
    setTaste(database, opportunityId, verdict, source);
    const { total, strength } = tasteProfile(database);
    revalidatePath("/", "layout");
    if (verdict === null) return { ok: true, message: "Cleared" };
    const steer =
      strength === "early"
        ? `Scout leans on it a little until you've rated ${TASTE_THRESHOLDS.clear} (${total} so far).`
        : strength === "clear"
          ? `Scout aims at the kind you like (${total} rated; it aims hard from ${TASTE_THRESHOLDS.strong}).`
          : `Scout aims hard at the kind you like (${total} rated).`;
    return { ok: true, message: `${verdict === "like" ? "Liked" : "Disliked"}. ${steer}` };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Write (or rewrite) one idea's pitch page. */
export async function writePitchAction(opportunityId: number): Promise<ActionResult> {
  try {
    const { created } = requestPitch(getDb(), opportunityId);
    revalidatePath("/", "layout");
    return { ok: true, message: created ? "Writing its pitch page. It appears here when it's done." : "Its pitch is already being written." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Pitches for every idea judged before pitches existed. */
export async function writeBacklogPitchesAction(): Promise<ActionResult> {
  try {
    const jobs = requestBacklogPitches(getDb());
    revalidatePath("/", "layout");
    return { ok: true, message: jobs.length ? `Writing ${jobs.length} pitch page${jobs.length === 1 ? "" : "s"}. They appear here as each one finishes.` : "Nothing left to pitch." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Make (or remake) a pitch's video. */
export async function makeVideoAction(pitchId: number): Promise<ActionResult> {
  try {
    const { created } = requestVideo(getDb(), pitchId);
    revalidatePath("/", "layout");
    return { ok: true, message: created ? "Making its video. It appears here when it's rendered." : "Its video is already being made." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/**
 * Likes (or unlikes) one version of a pitch's video: one liked version per brief, shown first on the pitch and in
 * Reels. Revalidates the pitch pages only, so the Reels feed you are swiping isn't re-laid out under you.
 */
export async function likeVideoAction(videoId: number, liked: boolean): Promise<ActionResult> {
  try {
    const db = getDb();
    const video = db.transaction((tx) => likeVideo(tx, videoId, liked));
    if (!video) return { ok: false, error: `video #${videoId} not found` };
    if (video.jobId) systemEvent(db, video.jobId, liked ? `Video #${video.id} liked: the version of its brief shown first (dashboard).` : `Video #${video.id} unliked (dashboard).`);
    revalidatePath("/pitches", "layout");
    return { ok: true, message: liked ? "Liked: this version is shown first." : "Like removed." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function editVideoAction(input: unknown): Promise<ActionResult & { jobId?: number }> {
  try {
    const { job } = requestVideoEdit(getDb(), input);
    revalidatePath("/", "layout");
    return { ok: true, jobId: job.id, message: "Video Editing queued. The edited version appears here after its checks pass." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Videos for every current pitch that has none. */
export async function makeBacklogVideosAction(): Promise<ActionResult> {
  try {
    const jobs = requestBacklogVideos(getDb());
    revalidatePath("/", "layout");
    return { ok: true, message: jobs.length ? `Making ${jobs.length} video${jobs.length === 1 ? "" : "s"}. Each one is an agent run plus about a minute of rendering.` : "Every pitch has its video." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
