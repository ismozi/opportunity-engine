# Opportunity Engine

A local-first system that finds market opportunities, verifies them adversarially, and (in later milestones) tests
demand and builds products — with every stage run by a coding-agent CLI (Claude Code, Codex, OpenCode, …) through a
harness-agnostic runner, and everything visible in a localhost dashboard. The full spec is in [`SPEC.md`](SPEC.md);
the handoff log is [`PROGRESS.md`](PROGRESS.md).

**Status: Milestone 2** — M1 (runner with Claude Code / Codex / fake, Scout, Verify, board) plus Concept, landing
pages, distribution kit, the publish gate, Cloudflare deploy, cookieless event tracking and the waitlist. You meet
every idea as its landing page first (**Pitches**), and dig into the research only when the page grabs you.

## Edit a pitch video

On a pitch's page, choose **Edit video** below its video. Play or seek, pause at a problem, then write a comment.
For a visual problem, choose **Circle something**, drag around the area, and attach your comment. **Add note**
keeps that moment so you can continue reviewing; click a saved timestamp to return to it and see its circle.
Comments about sound, timing or a whole shot work without circles. **Apply** includes all saved notes and the
comment currently being written, then queues a **Video Editing** job.

Choose its harness and per-stage model under **Harnesses → Video Editing**. The editor gets the source
composition, exact playback timestamps, annotated frames and existing generated media/music. The original stays
available until the edited film passes its render checks. The job log shows progress, repair attempts and failures.
Demo mode uses a fake recording; `pnpm test packages/stages/test/video-edit.test.ts` exercises the edit pipeline
without model calls. Restart `pnpm start` after upgrading to load the new dashboard and worker stage.

## Requirements

- macOS or Linux, Node.js ≥ 22.12, pnpm 12 (`brew install pnpm`)
- At least one harness CLI, logged in:
  - Claude Code: `claude auth login` (checked with `claude auth status`)
  - Codex: `brew install --cask codex`, then `codex login` (checked with `codex login status`)
  - OpenCode Go: `brew install opencode` (OpenCode **2.x**), then `opencode auth login opencode-go` with the API key
    from your [OpenCode Go](https://opencode.ai/console) subscription (checked with `opencode auth list`). The
    OpenCode desktop app doesn't install the CLI. Instead of logging in you can put the key in `.env` as
    `OPENCODE_API_KEY`.

## Setup

```bash
pnpm install
```

```bash
pnpm browser:install
```

`browser:install` downloads the headless Chromium (about 100 MB, once per machine) that checks every landing page
before you see it; `pnpm test` needs it too. To use a Chromium you already have, set `OE_CHROMIUM_PATH` instead.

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

In the dashboard: `pnpm dev:demo`, open the seeded opportunity, **Run Concept**, then the **Landing pages** tab:
read the preview, **Approve and publish**, open the page, join the waitlist, and watch it appear on the **Test** tab.

For a dashboard with something in every state (a scout run with failover, verified and killed ideas, three pitches
waiting for your first look, a live test with a week of visitors, signups and survey answers, one landing page waiting
for approval):

```bash
pnpm demo:data
```

It replaces `data/demo.sqlite` (stop `pnpm dev:demo` first), then run `pnpm dev:demo` as usual.

## The dashboard

<http://127.0.0.1:3000>, localhost only. Light and dark follow your system; the sidebar's theme button overrides it.

**On your phone** (same Wi-Fi): put `OE_DASHBOARD_LAN=1` in `.env` and restart `pnpm start`. It prints a QR code;
scan it once to pair the phone (a cookie, valid 400 days), then use the `http://<your-mac-ip>:3000` address it
shows. Unpaired devices get a 401, and nothing outside your private network gets in. To unpair every device, delete
`data/dashboard-token`. macOS may ask once whether `node` may accept incoming connections: allow it. The traffic is
plain HTTP, so only turn this on for networks you trust (home, not a café).

- **Pitches**: every idea Verify judged, as the landing page it would have (see below). The sidebar counts the ones
  waiting for your first look.
- **Pipeline**: what needs you (pitches to look at, approvals, missing setup, blocked or failed jobs, broken
  harnesses), what's running, and the board from Discovered to Testing. Killed and parked ideas are in the archive below it. There's a table view too.
- **Opportunity page**: a stepper showing where it is, and a next-step card that always says what to do. Tabs:
  Overview, Evidence, Concepts (with the test plan as a contract), Landing pages (preview and publish decision side by
  side), Test (results against the plan), Runs, History. Kill and Park live in the ⋯ menu and ask for a reason;
  so does Revive, for a kill you disagree with. When Verify raises a problem it can't prove, the page asks for **your
  call**.
- **Jobs**: every agent run with a live log. **Harnesses**: priority, health, usage, model and reasoning level.
  **Budget**, **Coverage** (which mechanism families and product shapes have been explored, and how Verify judges per harness and model),
  **Prompts**, **Settings** (plain forms).

Keyboard: <kbd>⌘K</kbd> or <kbd>/</kbd> opens the command palette (pages, opportunities, actions such as Run scout or
Pause all); <kbd>⌘↵</kbd> submits a reason dialog; <kbd>⌘S</kbd> saves a prompt. On a pitch: <kbd>D</kbd> go deeper,
<kbd>X</kbd> not for me, <kbd>J</kbd>/<kbd>K</kbd> next and previous.

## Pitches: your first look

Research tells you whether an idea holds up; a landing page tells you whether you'd want it, and whether its
customers would. So right after Verify judges an idea, a short **Pitch** run designs and writes the page it would
have, from scratch, the same way a test page is made (see below), from the research and the review only (no web
access). It passes the same code checks and honesty lint, but no audit: it is never published.

**Pitches** shows them as live thumbnails, Verify's survivors first, then its kills. Open one and the page fills the
screen, with the brief beside it:

- what Verify made of it in one chip (passed 3.4, your call, below the bar 2.7, killed: already served);
- six numbers: the score against the bar, verified evidence and how fresh it is, sources of people asking,
  competitors found, your constraints, and the planned price (a guess the test would check);
- **Why people need it**: the strongest signals, each citing one of the idea's sources (a signal citing anything
  else is dropped); **In their words**: quotes from those sources; **Why now** and **The catch**.

Then decide. **Go deeper** verifies it if needed and starts Concept: concept 1 is the product you just saw, and its
test page starts from that page's files (same design and voice, adjusted to the concept); its landing pages and kits
follow, get their checks and audit, and wait for your approval as before. On an idea Verify killed it says **Go deeper anyway**, asks what Verify
missed, revives it and checks the evidence rule again. **Not for me** kills it with your reason (one click on a
common one); you can revive it later. Rule kills (evidence rule, kill list, duplicates) never get a pitch.

Below the page, **The full picture** answers one question per row (the idea, evidence, what already exists, Verify's
review, scores and constraints, customers and money, risks, about this pitch), each with its answer in one line;
open the ones you want to check.

Ideas judged before pitches existed are offered in one click on the Pitches page. **Settings → Stage chaining**
chooses which ideas get one: every idea Verify judged (default), only the ones it didn't kill, or none. Each
harness's **Model and reasoning** panel can put Pitch on a cheaper model.

## Landing pages: designed by the agent, checked before you see them

Every test page and pitch page is designed from scratch by the agent for that product and its audience: its own
layout, type, colors, drawings, small interactions, its own signup form and disclosure wording. The agent writes the
page as files (`site/index.html` plus CSS, JavaScript and SVG; fonts by name from a bundled list of open-licence
fonts) and describes it in a short JSON file. Safety comes from what happens after it writes, not from limits on
what it can write:

- **The server sets the rules.** Pages are served with a strict Content-Security-Policy from response headers (the
  Cloudflare Pages `_headers` file, and the dashboard's preview routes): the page's own files only, and connections
  to your edge Worker only. No third-party scripts, fonts or images; no inline code. A CSP meta tag in the page can
  only tighten that.
- **`oe/oe.js` talks to the edge.** The page marks its form with `data-oe` attributes and includes our small script,
  which writes the exact CASL consent text into the page, sends a signup only when the visitor ticked the box,
  shows the fake-door message on click, runs the survey and counts cookieless events. The edge refuses a signup
  whose consent text isn't the one the test was published with.
- **Code checks in a real browser** (headless Chromium, no tokens) at 1440 and 375 pixels, light and dark, against
  a throwaway local edge: nothing loads from or talks to anywhere else; the box starts unticked and submitting
  without ticking sends nothing; the concept notice ("In development. Coming soon."), the
  consent text, the privacy link and the fake-door message are there word for word, visible, not covered,
  readable and AA contrast; the honesty lint on the visible text. Failures go back to the agent for one repair run.
- **An audit** by a second agent (no web, the page's files read-only): honesty, trademarks, whether the disclosures
  are clear rather than just present, anything odd in the code, and whether the design fits the product. Its notes
  sit next to **Approve and publish**; a high-severity finding asks you to confirm.
- **Your approval** stays the final gate, bound to the exact files, and the checks run once more right before
  publishing.

The **Landing pages** tab shows the preview (sandboxed), the code checks, the audit and the agent's design brief.
**New design** asks for a new page from scratch for the same product and kit (a short Design run); it becomes a new
version with its own checks, audit and approval. Pages written before this change keep rendering with the old
template.

The first time on a machine, install the headless browser the checks use (about 100 MB, once):

```bash
pnpm browser:install
```

To see the sample pages without running anything:

```bash
pnpm landing:gallery --serve            # add --checks to run the code checks on each, --legacy for the old template
```

It renders the handwritten samples in `fixtures/landing/` into `data/landing-gallery/` (desktop and phone
thumbnails) and serves them on <http://127.0.0.1:3300>.

## Run it for real

```bash
pnpm start
```

Builds the dashboard, then starts the worker and the production dashboard (<http://127.0.0.1:3000>, localhost only) on
`data/oe.sqlite`. Use it every day, and always for your phone: `pnpm dev` (the development server, recompiling as you
edit) is for working on the code, and on a phone it is several times slower (4.3 MB of scripts against 0.6 MB, and
a pause the first time each screen opens).

### M1 acceptance runbook

1. **Harnesses** page: `claude-code` and `codex` show *available* (installed + logged in). Click **Test connection**
   on each: it runs a tiny prompt that only writes `{"ok": true}`.
2. Click **▶ Run scout** (top right). You land on the job page and watch the live log: the harness, model, prompt
   version, messages, web searches/fetches, and token/cost updates.
3. While it runs, click **Disable claude-code**. The agent is stopped, the job is requeued, and it restarts on
   `codex` from the beginning. The log shows each step.
4. When Scout finishes, one **Verify** job per candidate runs automatically, and a **Pitch** after each one Verify
   judged (see Pitches above). Verify prefers a harness other than the
   one that ran Scout (cross-model check). With `claude-code` still disabled it falls back to `codex` and flags
   "no cross-check" — re-enable `claude-code` on the Harnesses page first if you want the cross-check. (A different
   model on the same harness also counts, when both runs name their model.)
5. The **Board** shows ≥3 opportunities, each VERIFIED (the **Evidence** tab shows ≥2 sources that exist, support
   their claim and are dated within 90 days), KILLED with a logged reason (evidence rule, a verifier reason with its
   quote, below the score bar, duplicate, kill list, failed constraint), or, rarely, waiting in Discovered for **your
   call** (see below). **Pitches** shows each judged idea as its landing page.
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
   consent request; publishing is blocked until they are set. (Optionally pick per-stage models in each harness's
   **Model and reasoning** panel on the **Harnesses** page, e.g. a cheaper model for Concept and Assets.)
2. Open the seeded opportunity (*Native Apple Silicon replacement for Garmin BaseCamp*, Verified) → **Run Concept**
   in the next-step card (or **Write its pitch first**, then **Go deeper** from the pitch). One to three concepts appear on the **Concepts** tab with a pre-registered test plan; their
   landing pages and distribution kits are generated automatically.
3. **Landing pages** tab: read the preview (exactly what will be published; switch to the phone view too), the
   reply drafts and the SEO draft. In the **Publish decision** panel check the list, edit the project name (it becomes
   `<name>.pages.dev`; no third-party names), then **Approve and publish**. The publish job deploys that exact
   version, starts the test and locks its plan.
4. Open the `*.pages.dev` URL, tick the consent box and join the waitlist (try without the box first: it refuses).
5. **Test** tab: your signup appears after the next sync (every 60 s while a test is live, or **Sync now**), with
   the visit, its source, the survey answers and the funnel numbers.

To test locally without Cloudflare: set **Settings → Publish target** to *This dashboard*, run `pnpm edge:dev` (the
real Worker in `wrangler dev`, local D1), and put the two `edge:dev` values from `.env.example` in `.env`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm start` / `pnpm start:demo` | Worker + production dashboard (real harnesses / fake harnesses): use this day to day and on a phone |
| `pnpm dev` / `pnpm dev:demo` | Same with the development server (recompiles as you edit the code) |
| `pnpm android:check` | Drive the Android app on an emulator or phone and check every screen (see `apps/android/README.md`) |
| `pnpm worker`, `pnpm dashboard` | One process only |
| `pnpm test` | All tests (no tokens, no network) |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm build` | Production build of the dashboard |
| `pnpm demo:m1`, `pnpm demo:m2` | Scripted acceptance demos (no tokens, no network) |
| `pnpm demo:data` | Fill `data/demo.sqlite` with a realistic pipeline for `pnpm dev:demo` |
| `pnpm landing:gallery [--checks] [--legacy] [--serve]` | Render the sample landing pages; `--serve` shows them on <http://127.0.0.1:3300> |
| `pnpm browser:install` | Download the headless Chromium the page checks use (once per machine) |
| `pnpm edge:setup [--dry-run]` | One-time Cloudflare setup: D1 + edge Worker + secret, writes `.env` |
| `pnpm edge:dev` | The edge Worker locally (`wrangler dev`, local D1 on port 8787) |
| `pnpm db:migrate`, `pnpm db:seed` | Apply migrations / insert the seed opportunity |
| `pnpm record:run <name> <jobId…>` | Turn a real job into a fake-adapter recording for CI |
| `pnpm fixtures:capture <runId> [kind]` | Turn a real harness error into a classifier test fixture |

## How it works

```
dashboard (Next.js, 127.0.0.1) ──┐                      ┌── claude -p … (Claude Code adapter)
                                  ├── SQLite (WAL) ──── worker ── runner ──┼── codex exec … (Codex adapter)
pnpm scripts ────────────────────┘   jobs · runs · events · opportunities  ├── opencode run … (OpenCode adapter)
                                                                            └── fake (recorded runs)
```

- **Runner** (`packages/runner`): one `AgentRunner` interface; adapters translate a neutral permission policy to each
  CLI's flags, stream normalized events, classify quota / rate-limit / auth errors and parse the reset time.
- **Engine** (`packages/stages`): picks a harness (priority order, cooldowns, caps, Verify's cross-check
  preference), runs the stage in an isolated workdir outside the repo, validates the JSON output with zod (one repair
  run, then failover), and applies the result in one transaction.
- **Worker** (`apps/worker`): the queue loop. **Dashboard** (`apps/dashboard`): everything you see and click.

## Guardrails in M2

- **Publish gate**: assets wait as a pending approval bound to a hash of the exact page files, copy and kit; only
  your click publishes, after the page's audit, and the move to TESTING is logged as your action. Publishing re-runs
  the code checks and refuses a page that fails them, changed content, missing operator identity, third-party names
  in the subdomain, and more than 3 live tests.
- **Honest pages, checked**: agents write the page; the server sets the CSP; code checks in a real browser and an
  agent audit run before your approval (see above). The required texts (concept notice, fake-door disclosure "Not
  available yet. Join the waitlist and get launch pricing.", the CASL consent text naming who is asking, a privacy
  link) must be on the page and readable. A linter rejects testimonials, user counts, ratings, scarcity, "buy/download
  now" wording, release dates ("available within 2 months"), an SEO article that names the product without a
  disclosure or tells readers to wait for it, and third-party names in product names. The dashboard shows agent
  pages only in sandboxed frames, so a page's script can't reach the dashboard. The Concept tab warns about
  test-plan channels that would contact people directly, need ad spend, or offer trials and demos that don't exist.
- **Privacy**: no cookies or browser storage; no IP addresses or user agents stored (a daily-rotating hash counts
  visitors); unsubscribe and delete-my-data endpoints; emails stay on the edge and this machine and are never put in
  a prompt. **Kill** or **Park** an opportunity and its live waitlist closes right away ("This waitlist is closed.");
  unsubscribe and delete requests made later still reach this machine.
- **No automated posting**: the distribution kit is drafts you post yourself, with a disclosure; "Mark as posted"
  just logs it.
- **Pitches are previews**: never published, no web access for the agent, held to the same code checks and honesty
  lint as test pages (no audit). Going deeper doesn't publish anything either: the test page it leads to still waits for your approval.

## What Scout looks for

Full consumer products one developer can build with AI coding agents and run without a sales team: visible demand,
a reason nobody serves it well, something that changed recently, customers who find you themselves, and a prize big
enough to be a business (`revenue_ceiling`: reachable buyers × price, scored 1–5 from under $1k to over $100k a
month). There is no deadline for first revenue, and Scout is told how much a developer with coding agents can build,
so it stops shrinking ideas into small tools. Obvious needs that are surprisingly unserved count as good finds; Scout
drops what is crowded, not what is obvious. Every candidate names its product shape (consumer app, converter, app
add-on, tool, recurring service, data, content site…) and the community its customers are found through. At least
half of a run must be consumer apps; a run can't have two candidates for the same community or more than two of any
other shape, and Scout favors the families explored least (Coverage shows families and shapes).

## How Verify decides

Ask a model to find what's wrong with an idea and it always finds something; ask it whether an idea is good and it
hedges. So Verify researches, and simple rules decide:

- **The case for comes first.** Verify writes the strongest honest case for the idea before it looks for problems.
- **Only what can be checked now.** Willingness to pay, conversion, traffic and how fast the first sales come are
  unknown for every idea before its test, and the landing-page test measures them. Verify lists them as questions
  for the test; they don't lower a score.
- **A hard kill quotes its proof**: a sentence from a page it cited, or from the opportunity itself, plus which rule
  it breaks (already served, no live demand, or a named constraint). The engine checks each quote and ignores
  reasons it can't check ("Kill reasons that didn't hold"). Competition alone is not a kill.
- **Weak ideas fall below the score bar.** There is no "borderline" verdict. Verify corrects Scout's 1–5 scores, with
  a reason for each change (a change without one is ignored and Scout's score stands). If the overall, the score on
  each card, is below the bar (3.0, Settings → Verify score bar), the opportunity is killed with its weakest scores
  as the reason: "Below the bar: 2.7 after Verify (needs 3.0). Competition gap 4→1: …".
- **Your call** is the rare case where Verify wanted a kill it couldn't prove and the scores clear the bar: it stays
  in Discovered with an item in Needs you. Mark it verified (with a reason; the evidence rule is checked again), run
  Verify again, or kill it.
- **Revive.** A kill by Verify (quoted or below the bar) or by you can be revived from the opportunity page, back to
  where it was killed, with a reason. Kills by a rule (the evidence rule, duplicates, the kill list) and candidates
  Scout filtered out itself are final. Verify's judgment kills still get a pitch, so you see the page before you
  agree: **Go deeper anyway** on the pitch is a revive with your reason.
- **Calibration.** Coverage → How Verify judges shows, per harness and model, how many it passed, killed with proof,
  and put below the bar, and how many of its kills you revived. Above a 90% kill rate over 10 or more judgments you
  get a notification and a Needs you item (Settings → Verify calibration). Evidence-rule kills don't count: they are
  facts about the sources, not judgments.
- Opportunities Verify called "borderline" before the bar existed show up as one Needs you item: **Apply the bar**
  decides them from the scores Verify already gave, without another agent run.

## Model and reasoning level

Harnesses page → each harness card has a **Model and reasoning** panel: a default for every stage, and optional
per-stage overrides. Claude
Code: aliases (`opus`, `sonnet`, `haiku`, `fable`, `[1m]` variants, `opusplan`) or full ids, reasoning `low`…`max`.
Codex: the live catalog from `codex debug models`, with each model's own levels (`low`…`ultra`). OpenCode Go: the
live OpenCode catalog for the `opencode-go` provider, each model with its own variants (`low`…`max`, or none);
the default is `opencode-go/space-bunny-free` (free for a limited time). Each run records the model and level it
used.

## OpenCode Go

The `opencode-go` harness runs `opencode run --standalone` (a private OpenCode server per run, never the shared
background service) with its own agent and permission rules: everything is denied first, then only what the stage
allows (web search, page fetching, writing `output.json`). Your OpenCode login is reused; your OpenCode config,
`AGENTS.md`, plugins and MCP servers are not loaded. Web search uses TinyFish, which needs no key (set
`opencode.websearch` in the harness definition to `exa`, `tavily`, … and put that provider's key in `.env` to use
another). Each run's OpenCode session is deleted afterwards, so pipeline runs don't show up in your OpenCode history.
Costs are OpenCode's list prices, recorded as notional: Go is a subscription with 5-hour, weekly and monthly limits
(see your [console](https://opencode.ai/console)), so the harness is capped by runs and minutes per day like the
others.

## Guardrails in M1

- Human gates are state-machine edges only a human can pass (publish/build/deploy); no gate is reached in M1.
- Agents get an allow-listed environment (no secrets, no `CLAUDECODE`), secrets are redacted from everything stored.
- Least privilege, verified against the installed CLIs: Scout/Verify can search and fetch the web and write only
  their output file — no shell. Claude Code: `--restricted --safe-mode --tools … --permission-mode dontAsk` with an
  `Edit(./output.json)` rule. Codex: shell tools disabled, sandbox confined to the workdir (writes to /tmp blocked),
  user config/plugins ignored. OpenCode: deny-all permission rules plus `edit` on the output file only; reads outside
  the workdir are refused, user config/plugins/MCP ignored. Where an adapter can't enforce a policy exactly, the run gets no credentials, and
  Build/Deploy refuse it.
- Evidence rule: ≥2 sources that exist (the worker also checks each URL itself), support their claim, and were
  published within 90 days — otherwise KILLED with the reason.
- Cost control: per-stage turn/time limits, per-harness daily caps, $2/$10/$60 real-USD caps, a kill switch.

## Troubleshooting

- **Job stays "queued"**: is the worker running (`pnpm dev` or `pnpm worker`)?
- **"blocked no harness"**: every harness is disabled, cooling down, capped or logged out — the job page and the
  Harnesses page say which and until when. It resumes by itself when one becomes available.
- **Harness "not authenticated"**: run `claude auth login` / `codex login` / `opencode auth login opencode-go`, then
  **Re-check all** on the Harnesses page.
- **OpenCode Go runs fail with "Model unavailable"**: the provider isn't connected, or the model id is wrong (pick one
  from the list on the Harnesses page). The harness cools down until you fix it.
- **Start the demo over**: stop `pnpm dev:demo` and delete `data/demo.sqlite*`.
