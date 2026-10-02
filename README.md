# Opportunity Engine

A local-first system that finds market opportunities, verifies them adversarially, and (in later milestones) tests
demand and builds products — with every stage run by a coding-agent CLI (Claude Code, Codex, …) through a
harness-agnostic runner, and everything visible in a localhost dashboard. The full spec is in [`SPEC.md`](SPEC.md);
the handoff log is [`PROGRESS.md`](PROGRESS.md).

**Status: Milestone 2** — M1 (runner with Claude Code / Codex / fake, Scout, Verify, board) plus Concept, landing
pages, distribution kit, the publish gate, Cloudflare deploy, cookieless event tracking and the waitlist.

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

## Try M2 without spending tokens

```bash
pnpm demo:m2
```

Scripted M2 acceptance demo: seed → Concept → Assets → the publish gate refuses to publish without approval →
approve → live page → a visitor joins with consent → the signup is synced into the dashboard → delete-my-data
removes it. Fake harnesses, an in-process edge, no network.

In the dashboard: `pnpm dev:demo`, open the seeded opportunity, **▶ Run Concept**, then the **Assets** tab:
read the preview, **Approve & publish**, open the page, join the waitlist, and watch it appear on the **Test** tab.
(If you ran `dev:demo` in M1, delete `data/demo.sqlite*` first so the demo harnesses get the new recordings.)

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

### Cloudflare setup (once, for M2)

1. Create a free Cloudflare account. In the dashboard open **Workers & Pages** once (it asks you to pick your
   `*.workers.dev` subdomain).
2. Create an API token (My Profile → API Tokens → template **Edit Cloudflare Workers**, then add
   **Account › D1 › Edit** and **Account › Cloudflare Pages › Edit**). Put it and your account ID in `.env`:
   `CLOUDFLARE_API_TOKEN=…`, `CLOUDFLARE_ACCOUNT_ID=…`.
3. Run:

```bash
pnpm edge:setup
```

It creates the D1 database, deploys the edge Worker, sets its secret, and writes `OE_EDGE_URL` and
`OE_EDGE_SECRET` to `.env`. Everything stays on the free tier. Restart `pnpm dev` afterwards.

### M2 acceptance runbook

1. **Settings → Operator identity**: your name, contact email and a mailing address. CASL requires them on every
   consent request; publishing is blocked until they are set. (Optionally pick per-stage models on the
   **Harnesses** page — e.g. a cheaper model for Concept and Assets.)
2. Open the seeded opportunity (*Native Apple Silicon replacement for Garmin BaseCamp*, VERIFIED) → **▶ Run
   Concept**. One to three concepts appear on the **Concept** tab with a pre-registered test plan; their landing
   pages and distribution kits are generated automatically.
3. **Assets** tab: read the live preview (exactly what will be published), the honesty/trademark findings, the
   reply drafts and the SEO draft. Edit the project name (it becomes `<name>.pages.dev`; no third-party names), then
   **Approve & publish**. The publish job deploys that exact version, starts the test and locks its plan.
4. Open the `*.pages.dev` URL, tick the consent box and join the waitlist (try without the box first: it refuses).
5. **Test** tab: your signup appears after the next sync (every 60 s while a test is live, or **Sync now**), with
   the visit, its source, the survey answers and the funnel numbers.

To test locally without Cloudflare: set **Settings → publish** to `{"target": "local"}`, run `pnpm edge:dev` (the
real Worker in `wrangler dev`, local D1), and put the two `edge:dev` values from `.env.example` in `.env`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` / `pnpm dev:demo` | Worker + dashboard (real harnesses / fake harnesses) |
| `pnpm worker`, `pnpm dashboard` | One process only |
| `pnpm test` | All tests (no tokens, no network) |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm build` | Production build of the dashboard |
| `pnpm demo:m1`, `pnpm demo:m2` | Scripted acceptance demos (no tokens, no network) |
| `pnpm edge:setup [--dry-run]` | One-time Cloudflare setup: D1 + edge Worker + secret, writes `.env` |
| `pnpm edge:dev` | The edge Worker locally (`wrangler dev`, local D1 on port 8787) |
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

## Guardrails in M2

- **Publish gate**: assets wait as a pending approval bound to a hash of the exact copy; only your click publishes,
  and the move to TESTING is logged as your action. Publishing refuses changed content, missing operator identity,
  third-party names in the subdomain, and more than 3 live tests.
- **Honest pages by construction**: agents write plain-text copy only; the template adds the "in development" status
  line, the fake-door disclosure ("Not available yet. Join the waitlist and get launch pricing."), an unticked
  consent box naming who is asking (CASL), the survey and a privacy page, and escapes every word. A linter rejects
  testimonials, user counts, ratings, scarcity, "buy/download now" wording, release dates ("available within 2
  months"), an SEO article that names the product without a disclosure or tells readers to wait for it, and
  third-party names in product names. The Concept tab warns about test-plan channels that would contact people
  directly, need ad spend, or offer trials and demos that don't exist.
- **Privacy**: no cookies or browser storage; no IP addresses or user agents stored (a daily-rotating hash counts
  visitors); unsubscribe and delete-my-data endpoints; emails stay on the edge and this machine and are never put in
  a prompt. **Kill** or **Park** an opportunity and its live waitlist closes right away ("This waitlist is closed.");
  unsubscribe and delete requests made later still reach this machine.
- **No automated posting**: the distribution kit is drafts you post yourself, with a disclosure; "Mark as posted"
  just logs it.

## Model and reasoning level

Harnesses page → each harness has a default model and reasoning level, and optional overrides per stage. Claude
Code: aliases (`opus`, `sonnet`, `haiku`, `fable`, `[1m]` variants, `opusplan`) or full ids, reasoning `low`…`max`.
Codex: the live catalog from `codex debug models`, with each model's own levels (`low`…`ultra`). Each run records
the model and level it used.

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
