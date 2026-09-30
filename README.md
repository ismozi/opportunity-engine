# Opportunity Engine

A local-first system that finds market opportunities, verifies them adversarially, and (in later milestones) tests
demand and builds products — with every stage run by a coding-agent CLI (Claude Code, Codex, …) through a
harness-agnostic runner, and everything visible in a localhost dashboard. The full spec is in [`SPEC.md`](SPEC.md);
the handoff log is [`PROGRESS.md`](PROGRESS.md).

**Status: Milestone 1** — skeleton, runner (Claude Code, Codex, fake), Scout, Verify, pipeline board.

## Requirements

- macOS or Linux, Node.js ≥ 22.12, pnpm 12 (`brew install pnpm`)
- At least one harness CLI, logged in:
  - Claude Code: `claude auth login` (checked with `claude auth status`)
  - Codex: `brew install --cask codex`, then `codex login` (checked with `codex login status`)

## Setup

```bash
pnpm install
```

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

`db:seed` inserts the SPEC section 10 opportunity (Garmin BaseCamp replacement) in VERIFIED. Both commands are
idempotent. Copy `.env.example` to `.env` only if you need to change paths or use API keys.

## Try it without spending tokens

```bash
pnpm demo:m1
```

Scripted acceptance demo on two fake harnesses (recorded runs, no network): a quota error fails over to the second
harness, disabling a harness mid-run moves the job, and it prints the board, per-harness usage and PASS/FAIL checks.

```bash
pnpm dev:demo
```

The same in the dashboard at <http://127.0.0.1:3000> (separate `data/demo.sqlite`). Click **Run scout**, then
**Disable fake** while it runs.

## Run it for real

```bash
pnpm dev
```

Starts the worker and the dashboard (<http://127.0.0.1:3000>, localhost only) on `data/oe.sqlite`.

### M1 acceptance runbook

1. **Harnesses** page: `claude-code` and `codex` show *available* (installed + logged in). Click **Test connection**
   on each: it runs a tiny prompt that only writes `{"ok": true}`.
2. Click **▶ Run scout** (top right). You land on the job page and watch the live log: the harness, model, prompt
   version, messages, web searches/fetches, and token/cost updates.
3. While it runs, click **Disable claude-code**. The agent is stopped, the job is requeued, and it restarts on
   `codex` from the beginning. The log shows each step.
4. When Scout finishes, one **Verify** job per candidate runs automatically. Verify prefers a harness other than the
   one that ran Scout (cross-model check). With `claude-code` still disabled it falls back to `codex` and flags
   "no cross-check" — re-enable `claude-code` on the Harnesses page first if you want the cross-check.
5. The **Board** shows ≥3 opportunities, each either VERIFIED (the **Evidence** tab shows ≥2 sources that exist,
   support their claim and are dated within 90 days) or KILLED with a logged reason (evidence rule, verifier verdict,
   duplicate, kill list, failed constraint).
6. **Budget** and **Harnesses** show cost, tokens and time per harness, stage and day.

Expect a real Scout to take 10–40 minutes (it researches on the web) and Verify 5–15 minutes per candidate. On a
subscription (Claude Pro, ChatGPT) these runs use your plan's quota; the Harnesses page shows the provider's own
5-hour/7-day utilization when the CLI reports it.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` / `pnpm dev:demo` | Worker + dashboard (real harnesses / fake harnesses) |
| `pnpm worker`, `pnpm dashboard` | One process only |
| `pnpm test` | All tests (no tokens, no network) |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm build` | Production build of the dashboard |
| `pnpm demo:m1` | Scripted M1 acceptance demo |
| `pnpm db:migrate`, `pnpm db:seed` | Apply migrations / insert the seed opportunity |
| `pnpm record:run <name> <jobId…>` | Turn a real job into a fake-adapter recording for CI |
| `pnpm fixtures:capture <runId> [kind]` | Turn a real harness error into a classifier test fixture |

## How it works

```
dashboard (Next.js, 127.0.0.1) ──┐                      ┌── claude -p … (Claude Code adapter)
                                  ├── SQLite (WAL) ──── worker ── runner ──┼── codex exec … (Codex adapter)
pnpm scripts ────────────────────┘   jobs · runs · events · opportunities  └── fake (recorded runs)
```

- **Runner** (`packages/runner`): one `AgentRunner` interface; adapters translate a neutral permission policy to each
  CLI's flags, stream normalized events, classify quota / rate-limit / auth errors and parse the reset time.
- **Engine** (`packages/stages`): picks a harness (priority order, cooldowns, caps, Verify's cross-check
  preference), runs the stage in an isolated workdir outside the repo, validates the JSON output with zod (one repair
  run, then failover), and applies the result in one transaction.
- **Worker** (`apps/worker`): the queue loop. **Dashboard** (`apps/dashboard`): everything you see and click.

## Guardrails in M1

- Human gates are state-machine edges only a human can pass (publish/build/deploy); no gate is reached in M1.
- Agents get an allow-listed environment (no secrets, no `CLAUDECODE`), secrets are redacted from everything stored.
- Least privilege, verified against the installed CLIs: Scout/Verify can search and fetch the web and write only
  their output file — no shell. Claude Code: `--restricted --safe-mode --tools … --permission-mode dontAsk` with an
  `Edit(./output.json)` rule. Codex: shell tools disabled, sandbox confined to the workdir (writes to /tmp blocked),
  user config/plugins ignored. Where an adapter can't enforce a policy exactly, the run gets no credentials, and
  Build/Deploy refuse it.
- Evidence rule: ≥2 sources that exist (the worker also checks each URL itself), support their claim, and were
  published within 90 days — otherwise KILLED with the reason.
- Cost control: per-stage turn/time limits, per-harness daily caps, $2/$10/$60 real-USD caps, a kill switch.

## Troubleshooting

- **Job stays "queued"**: is the worker running (`pnpm dev` or `pnpm worker`)?
- **"blocked no harness"**: every harness is disabled, cooling down, capped or logged out — the job page and the
  Harnesses page say which and until when. It resumes by itself when one becomes available.
- **Harness "not authenticated"**: run `claude auth login` / `codex login`, then **Re-detect** on the Harnesses page.
- **Start the demo over**: stop `pnpm dev:demo` and delete `data/demo.sqlite*`.
