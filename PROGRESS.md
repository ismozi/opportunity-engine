# PROGRESS.md — handoff log

## Current milestone: M1 — skeleton, runner, Scout, Verify, board
Branch: `m1` (SPEC.md alone is on `main`). Status: **in progress**.

### Checklist
- [x] Tooling: pnpm 12.8.1 + codex 0.159.2 via Homebrew; git repo; workspace skeleton; AGENTS/CLAUDE/GEMINI docs
- [x] Runner: types, env allowlist, redaction, spawn helper, error classification, fake adapter + recordings
- [x] Claude Code adapter (verified against real CLI 2.1.282 with 4 tiny Haiku runs, ~$0.09 notional; captured fixtures)
- [x] Codex adapter (verified against real CLI 0.159.2 with 2 tiny runs + 1 free auth-failure capture)
- [x] Core: Drizzle schema + migrations, settings, state machine, queue, budget/caps, evidence rule, dedupe, seed, notify
- [ ] Stages: prompts (scout/verify/repair/test-connection), scout, verify (+ source HTTP check), engine, selection
- [ ] Worker loop (concurrency, recovery, detect refresh, schedule, notifications)
- [ ] Dashboard: board, job live log, opportunity page, harnesses, settings, budget, coverage, prompts, kill switch
- [ ] `pnpm demo:m1`, README runbook, `.env.example`, final PROGRESS

### Decisions (and why)
- **TypeScript pinned to 6.0.3.** 7.0 is the Go port; Next.js and drizzle-kit rely on the JS compiler API.
- **next 16.3.7 / vitest 5.0.2** (not the newest patch): pnpm 12's `minimumReleaseAge` protection blocked
  versions published the same day; we pin versions that pass it instead of adding exclusions.
- **Agent workdirs live outside the repo** (`~/.opportunity-engine/runs`, `OE_RUNS_DIR`) so that pipeline agents
  never auto-load this repo's AGENTS.md/CLAUDE.md.
- **Subscription vs API billing (SPEC 4.6).** Billing is detected per harness (`claude auth status` →
  `claude.ai` = subscription; `codex login status` → ChatGPT = subscription) and can be overridden in settings.
  Subscription runs record the harness-reported USD as *notional*; they are capped by runs/minutes/turns per day.
  The USD spend caps ($2 run / $10 day / $60 month) apply to real API-billed USD.
- **Gates** are state-machine edges that require a human actor (publish, build, deploy).
- **Interface additions** to SPEC 4.1 (all optional, backward compatible): `RunRequest.signal` (abort),
  `AgentRunner.checkPolicy()`, and an optional `code` on error events (`max_turns`, `max_budget`, `aborted`).

### Known issues
- Global git config has no `user.name`; commits use the author name "Opportunity Engine" with your email.

### Next steps
- Stages package: prompts, scout, verify, source check, engine, selection (in progress).
