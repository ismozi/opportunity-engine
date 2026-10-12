/** Labels, descriptions and color roles for pipeline states, stages and statuses (shared by server and client). */

export type Tone = "good" | "warn" | "crit" | "info" | "muted";

/** Pipeline states. Colors come from the validated ordinal ramp (later stage = darker in light mode); KILLED and
 * PARKED step out of the sequence. Labels always accompany the color. */
export const STATE_META: Record<string, { label: string; desc: string; color: string }> = {
  DISCOVERED: { label: "Discovered", desc: "Ideas waiting for your call, including ones you revive and older research that needs a decision.", color: "var(--ord-1)" },
  VERIFIED: { label: "Verified", desc: "Survived the evidence rule and an adversarial review. Look at its pitch, then Go deeper to design concepts.", color: "var(--ord-2)" },
  CONCEPTED: { label: "Concepted", desc: "Has product concepts; landing pages and kits are being written.", color: "var(--ord-3)" },
  ASSETS_READY: { label: "Assets ready", desc: "A landing page and distribution kit are waiting for your approval.", color: "var(--ord-3)" },
  TESTING: { label: "Testing", desc: "A landing page is live and collecting signups.", color: "var(--ord-4)" },
  EVALUATED: { label: "Evaluated", desc: "The test ended; the numbers are in.", color: "var(--ord-4)" },
  AWAITING_APPROVAL: { label: "Awaiting approval", desc: "Waiting for your build decision.", color: "var(--ord-4)" },
  BUILDING: { label: "Building", desc: "The product is being built.", color: "var(--ord-5)" },
  STAGED: { label: "Staged", desc: "Built and waiting for your deploy approval.", color: "var(--ord-5)" },
  LIVE: { label: "Live", desc: "Deployed and launched.", color: "var(--ord-5)" },
  MONITORING: { label: "Monitoring", desc: "Live and watched.", color: "var(--ord-5)" },
  KILLED: { label: "Killed", desc: "Stopped, with a logged reason.", color: "var(--crit)" },
  PARKED: { label: "Parked", desc: "Set aside for later.", color: "var(--axis)" },
};

export const stateLabel = (s: string) => STATE_META[s]?.label ?? s.replace(/_/g, " ").toLowerCase();

/** The stepper on the opportunity page: several states share a step. */
export const STEPS = [
  { key: "discovered", label: "Discovered", states: ["DISCOVERED"] },
  { key: "verified", label: "Verified", states: ["VERIFIED"] },
  { key: "concepts", label: "Concepts", states: ["CONCEPTED"] },
  { key: "assets", label: "Landing page", states: ["ASSETS_READY"] },
  { key: "testing", label: "Testing", states: ["TESTING"] },
  { key: "evaluated", label: "Decision", states: ["EVALUATED", "AWAITING_APPROVAL"] },
  { key: "building", label: "Build", states: ["BUILDING", "STAGED"] },
  { key: "live", label: "Live", states: ["LIVE", "MONITORING"] },
] as const;

export const stepIndex = (state: string | null | undefined) => (state ? STEPS.findIndex((s) => (s.states as readonly string[]).includes(state)) : -1);

export const STAGE_LABEL: Record<string, string> = {
  idea_chat: "Idea chat",
  scout: "Scout",
  verify: "Verify",
  pitch: "Pitch",
  film_brief: "Film brief",
  video: "Video",
  video_edit: "Video Editing",
  concept: "Concept",
  assets: "Assets",
  design: "Design",
  audit: "Audit",
  publish: "Publish",
  test_connection: "Connection test",
};
export const stageLabel = (s: string) => STAGE_LABEL[s] ?? s.replace(/_/g, " ");

export const JOB_STATUS: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Queued", tone: "muted" },
  running: { label: "Running", tone: "info" },
  done: { label: "Done", tone: "good" },
  failed: { label: "Failed", tone: "crit" },
  blocked_no_harness: { label: "Waiting for a harness", tone: "warn" },
  paused: { label: "Paused", tone: "warn" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

export const RUN_STATUS: Record<string, { label: string; tone: Tone }> = {
  running: { label: "Running", tone: "info" },
  ok: { label: "Succeeded", tone: "good" },
  error: { label: "Failed", tone: "crit" },
  invalid_output: { label: "Invalid output", tone: "crit" },
  aborted: { label: "Stopped", tone: "warn" },
  interrupted: { label: "Interrupted", tone: "warn" },
};

export const HARNESS_STATUS: Record<string, { label: string; tone: Tone }> = {
  available: { label: "Ready", tone: "good" },
  cooling_down: { label: "Cooling down", tone: "warn" },
  capped: { label: "Daily cap reached", tone: "warn" },
  disabled: { label: "Disabled", tone: "muted" },
  not_installed: { label: "Not installed", tone: "crit" },
  not_authenticated: { label: "Not logged in", tone: "crit" },
  not_detected: { label: "Not checked yet", tone: "muted" },
  no_adapter: { label: "No adapter yet", tone: "muted" },
};

export const APPROVAL_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Waiting for you", tone: "warn" },
  approved: { label: "Approved, publishing", tone: "info" },
  executed: { label: "Published", tone: "good" },
  failed: { label: "Publish failed", tone: "crit" },
  rejected: { label: "Rejected", tone: "muted" },
  withdrawn: { label: "Replaced by a newer version", tone: "muted" },
};
