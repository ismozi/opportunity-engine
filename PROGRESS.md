# PROGRESS.md — handoff log

## Current milestone: M1 — skeleton, runner, Scout, Verify, board
Branch: `m1` (only SPEC.md is on `main`). Status: **done, awaiting review**. Do not start M2 before the review.

Verify the state yourself: `pnpm install && pnpm typecheck && pnpm test && pnpm demo:m1 && pnpm build`.
Then follow the "M1 acceptance runbook" in README.md with real harnesses.

### Checklist
- [x] Tooling: pnpm 12.8.1 + codex 0.159.2 via Homebrew; git repo; workspace skeleton; AGENTS/CLAUDE/GEMINI docs
- [x] Runner: types, allow-listed env, redaction, subprocess helper (process-group kill), error classification +
      retryAt parsing, fake adapter + recordings
- [x] Claude Code adapter, verified against claude 2.1.282 (real runs, captured fixtures)
- [x] Codex adapter, verified against codex-cli 0.159.2 (real runs, captured fixtures)
- [x] Core: Drizzle schema + migration, settings (section 7 defaults), state machine, queue, caps/budget, evidence
      rule, dedupe, redaction, notifications, section 10 seed
- [x] Stages: prompts (scout = Appendix A verbatim), scout, verify (+ worker's own HTTP source check), test
      connection, engine (repair, failover, cooldown, aborts), harness selection, scheduler
- [x] Worker: loop, recovery of stale jobs + orphaned agent processes, periodic detection, demo mode
- [x] Dashboard: board, live job log (SSE), opportunity page, harnesses (status, caps, provider quota windows,
      reorder, enable/disable, test connection, capability + policy matrices), settings, budget, coverage, prompt
      editor, kill switch, notifications; localhost-only
- [x] `pnpm demo:m1`, README runbook, `.env.example`, `record:run` + `fixtures:capture` tools

### Where each M1 acceptance criterion is proven
| Criterion | Proof |
| --- | --- |
| Click "Run scout" and watch live logs | Dashboard job page (SSE). Clicked through in a browser on fake harnesses during the build |
| Disable the first harness mid-run → job completes on the second | `engine.test.ts` "disabling the running harness…"; `demo:m1` scenario B; clicked through in the dashboard |
| Failover tested with the fake adapter emitting a quota error | `engine.test.ts` "a quota error mid-run…"; `demo:m1` scenario A |
| ≥3 opportunities, each verified with dated sources or explicitly killed | `engine.test.ts` "Scout → Verify end to end"; `demo:m1` |
| Costs, tokens or time recorded per harness | `engine.test.ts`; `demo:m1`; Budget + Harnesses pages |

### Real CLI verification done on 2026-09-30 (user-approved tiny runs)
- **Claude Code 2.1.282** (Pro subscription): 4 raw Haiku runs (~$0.09 notional) + 1 test-connection job through
  the full engine ($0.005). Findings baked into the adapter:
  - `--restricted` confines file tools to the workdir; `--permission-mode dontAsk` denies anything not allowed.
  - Only an `Edit(./output.json)` rule authorizes the write; `Write(./output.json)` alone is ignored.
  - Hidden `--max-turns` still works → `subtype: error_max_turns`; budget stop → `error_max_budget_usd`.
  - `rate_limit_event` carries status (`allowed`/`allowed_warning`/`rejected`), resetsAt and 5h/7d utilization.
  - Auth failure = synthetic assistant message `error: authentication_failed` + result `is_error: true`.
- **Codex 0.159.2** (ChatGPT login): 2 raw runs + 1 free not-logged-in capture + 1 test-connection job through
  the engine. Findings:
  - `--disable shell_tool --disable unified_exec` removes the shell; writes still work via apply_patch.
  - `workspace-write` allows /tmp and $TMPDIR by default → `sandbox_workspace_write.exclude_slash_tmp=true` and
    `exclude_tmpdir_env_var=true` are required (a write under /tmp outside the workdir succeeded without them).
  - `--ignore-user-config` keeps the user's plugins, MCP servers and model settings out of pipeline runs.
  - `Reconnecting... n/5` error lines are transient; `turn.failed` is terminal.
- Quota/rate-limit texts cannot be triggered on demand: `packages/runner/test/fixtures/errors.json` uses verbatim
  texts from public GitHub issues (URLs + dates cited). Capture real ones with `pnpm fixtures:capture`.

### Decisions (and why)
- **TypeScript pinned to 6.0.3**: 7.0 is the Go port; Next.js and drizzle-kit rely on the JS compiler API.
- **next 16.3.7 / vitest 5.0.2**: pnpm 12's `minimumReleaseAge` blocked same-day releases; we pin versions that
  pass it instead of adding exclusions.
- **Agent workdirs outside the repo** (`~/.opportunity-engine/runs`, `OE_RUNS_DIR`, enforced in code) so pipeline
  agents never load this repo's AGENTS.md/CLAUDE.md. Each run also gets its own `TMPDIR` inside its workdir.
- **Subscription vs API billing (SPEC 4.6)**: detected per harness (`claude auth status` → claude.ai, `codex login
  status` → ChatGPT = subscription), overridable. Subscription USD is recorded as *notional*; spend caps
  ($2 run / $10 day / $60 month) apply to real API-billed USD (setting `applyUsdCapsToSubscription` to change).
  Subscription harnesses are capped by runs and minutes per day.
- **Gates** are state-machine edges that require a human actor (publish, build, deploy).
- **Interface additions to SPEC 4.1** (all optional/additive): `RunRequest.signal` + `onProcess`,
  `AgentRunner.checkPolicy()`, a `meta` RunEvent (model, session, provider quota windows), `code` on errors
  (`max_turns`, `max_budget`, `aborted`, `spawn_failed`), and `PermissionPolicy.allowedCommands` (Deploy: only
  `pnpm deploy`) so adapters that can't restrict the shell honestly report it.
- **Scheduler in `@oe/stages`** (not `apps/worker`) so the worker, tests and `demo:m1` share one loop.
- **Evidence rule details**: sources the verifier found and fetched itself (`additional_evidence`) count; the
  worker's own HTTP check only disqualifies on 404/410/DNS failure (401/403/429/5xx are inconclusive — forums
  block bots); the verifier's date on the page decides the 90-day window; the same URL counts once.
- **Scout filter**: candidates on the kill list, duplicates (title/one-liner similarity ≥ 0.6) and candidates that
  fail the scout's own constraint check are stored as KILLED with the reason (visible, not silently dropped) and
  never reach Verify.
- **Verify cross-check**: prefers a harness ≠ Scout's; waits if that harness is only busy; falls back to the same
  one only when no other is usable and flags it (`crossCheck=false`, board badge, transition reason).
- **Failures**: quota/rate_limit/auth → cooldown until the parsed reset (else 60 min default / 5 min for plain rate
  limits) and requeue, not counted as a failure. Crash/timeout/max turns → counted (3 = failed) and the next attempt
  prefers another harness. Hitting the per-run USD cap fails the job (retrying elsewhere would spend more).
- **One scout at a time**; "Run scout" while one is active opens it.
- **Unranked harnesses** (configured but not in the priority list) are never used, except by connection tests.
- **Settings** are edited as zod-validated JSON per key in M1 (small, honest UI); forms can come later.
- **Demo mode** (`OE_DEMO=1`): two fake harnesses billed as "api" (so caps are exercised), stubbed source checks
  (no network), separate `data/demo.sqlite`.
- **Next.js**: `agentRules: false` (it otherwise generates a nested AGENTS.md/CLAUDE.md), telemetry off, `proxy.ts`
  rejects non-loopback Host headers (DNS rebinding), server binds 127.0.0.1.
- `.claude/launch.json` (used to preview the dashboard during the build) is local-only via `.git/info/exclude`.

### Known issues / limitations
- **No real Scout has run yet** (the agreed budget was tiny runs only). Your first real Scout is the true test of
  the prompt + schema with a real model. If its output fails validation, the job page shows the zod errors and the
  repair run; `pnpm record:run` can turn a good real run into a CI fixture.
- Codex does not report which model ran (no model in `codex exec --json`) nor USD; runs show model "default" and
  USD "unknown" (tokens + time are recorded). Set `harnesses.codex.definition.model` to record a model.
- At the end of the build session the Claude Pro 5-hour window was at 96% (resets 19:40 local): wait before a real
  Claude Scout.
- Build/Deploy cannot run on any adapter yet (shell sandbox mapping arrives with M5) — they refuse by design.
- Drag-to-reorder was verified with synthetic DragEvents (automation can't do native drags); ↑/↓ buttons also work.
- Notifications are the dashboard bell + macOS desktop notifications; email (Resend) is M3.
- The scout schedule (off by default) works but has only a light test.
- Global git config has no `user.name`; commits use the author name "Opportunity Engine" with your email.

### Next steps
1. You: review M1 (`git log main..m1`, `pnpm demo:m1`, `pnpm dev:demo`), then run the real acceptance runbook.
2. After approval: plan M2 — Concept stage, landing page + distribution kit, publish gate (approvals table + inbox),
   Cloudflare Pages deploy, Worker + D1 events/waitlist with CASL consent, privacy page, unsubscribe/delete
   endpoints; done when the seeded BaseCamp opportunity is live on pages.dev and a test signup shows up.
