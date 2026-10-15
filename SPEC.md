# Build: Opportunity Engine

You are building a local-first system that (1) finds market opportunities, (2) turns the best ones into concrete product concepts, (3) tests real demand with honest landing pages and assets, (4) asks for my approval with the data in front of me, and (5) only after I approve, builds and deploys the product. Every stage is performed by a coding-agent CLI (Claude Code, Codex, Gemini CLI, or another) through a **harness-agnostic runner**, so I can switch harnesses when one runs out of usage. Everything is visible in a dashboard.

**How to work:** Read this whole spec first. Then ask me any blocking questions. Then propose a plan for **Milestone 1 only**. Do not start later milestones until I review the previous one. Follow section 3 so that a different coding agent can pick up your work at any point.

---

## 1. Context about me

- Software developer based in Montreal, Canada. Canadian anti-spam law (CASL) applies to any email I send, and Quebec's Law 25 applies to personal information I collect.
- Every opportunity and product must satisfy my constraints:
  - Under $100 total startup capital
  - A market I can test: local is fine (one country, region or city), but its customers must be reachable online by a
    landing page, without travelling or meeting anyone ("global market, not local" until 2026-10-07)
  - No sales: customers find me through search, a marketplace, or a thread where they're already asking
  - Runs mostly automated once built
  - No B2B sales calls, licenses, certifications, or inventory
  - Must not depend on AI models being bad or hallucinating
- No deadline for first revenue (it was 30 days, then 90, until 2026-10-05: both held Scout to small one-off tools).
  The target is full consumer products with a large market, built with AI coding agents that write most of the code.
- The $100 cap covers the pipeline's own out-of-pocket costs too (hosting, domains, ads). Prefer free tiers everywhere. Agent usage has its own caps (section 7).

---

## 2. Non-negotiable guardrails

1. **Human gates.** Nothing becomes public or costs money without my click in the dashboard. Gates:
   - (a) publish a landing page or any asset
   - (b) any spend
   - (c) start a build
   - (d) production deploy
   - (e) any email sent to more than one person
2. **No automated posting.** The system never posts to Reddit, forums, social networks, marketplaces, or DMs, and never creates accounts. It drafts replies and lists the target threads; I post them myself from my own account and disclose that I'm the developer. No sockpuppets, fake engagement, or vote manipulation.
3. **Paid ads are off by default.** Global monthly ad budget defaults to $0. Any campaign needs explicit approval with a hard cap. The system never stores card details.
4. **Honest test pages.**
   - No fake testimonials, user counts, logos, scarcity, or implying the product already exists.
   - Fake-door price buttons disclose immediately on click: "Not available yet. Join the waitlist and get launch pricing."
   - Real pre-orders are allowed only with approval. They must be refundable, show a stated delivery date, and be refunded automatically if the idea is killed.
5. **Trademarks.** Nominative use only ("works with X", "imports X files"). No third-party names in product names or domains, and no third-party logos.
6. **Privacy.**
   - Cookieless first-party analytics.
   - Email collected only with an unticked consent checkbox (CASL).
   - An auto-generated privacy page per test, plus unsubscribe and delete-my-data endpoints.
   - Never send visitor PII to any agent or model; agents only see aggregated metrics and anonymized free text.
7. **Evidence rule.** Every opportunity claim needs a URL plus a publication date. Scout fetches every source, records its actual publication date and supporting quote, and the worker independently re-fetches every source without a second agent. Any opportunity without at least 2 verified sources dated within the last 90 days is auto-killed with a logged reason.
8. **Cost control.**
   - Caps per stage, per harness, and per day (turns, wall-clock time, and USD or tokens where the harness reports them).
   - A global kill switch in the dashboard.
   - Every agent run is logged with harness, model, prompt version, duration, and cost/tokens (or "unknown").
9. **Least privilege.** Each stage declares a neutral permission policy (section 4.3). Adapters translate it to each harness's own permission/sandbox flags. If an adapter cannot enforce a policy, the run executes in an isolated working directory with no credentials in its environment. Build and Deploy stages refuse to run on an adapter that cannot enforce their policy.
10. **Secrets.** Secrets live in `.env` and never appear in prompts, logs, generated repos, or the dashboard UI. Agent subprocesses get an allow-listed environment, not the full parent environment. Provide `.env.example`.

---

## 3. Build-time portability (for whoever builds this repo)

This repo will be built by more than one coding agent. I may switch from Claude Code to Codex or another tool mid-milestone when I run out of usage. Make handoffs lossless:

- **`AGENTS.md` is the single source of project instructions:** conventions, commands, architecture summary, and "read SPEC.md and PROGRESS.md first".
  - `CLAUDE.md` contains only `@AGENTS.md`.
  - `GEMINI.md`, if needed, points to AGENTS.md the same way.
  - Never put instructions in only one tool's file.
- **`PROGRESS.md` is the handoff log.** Update it at the end of every task, and before stopping for any reason. It holds:
  - the current milestone and checklist, with done/in-progress/next items
  - decisions made, and why
  - known issues and exact next steps
- **Small commits** with descriptive messages after each working step, so any agent can resume from `git log` plus PROGRESS.md.
- **Tests are the contract.** Every milestone's acceptance criteria exist as runnable tests or a scripted demo (`pnpm test`, `pnpm demo:m1`), so a new agent can verify state without trusting the previous one's summary.
- **No harness-specific machinery in the repo:** no slash commands, hooks, skills, or plugins that only one harness understands. Everything runs through `pnpm` scripts and plain files.

---

## 4. Harness abstraction (runtime)

### 4.1 Interface

Implement a `packages/runner` package with one interface and multiple adapters:

```ts
interface AgentRunner {
  id: string                                  // "claude-code" | "codex" | "gemini-cli" | "opencode" | "fake" | ...
  detect(): Promise<{ installed: boolean; authenticated: boolean; version?: string }>
  capabilities(): Capabilities                // see 4.2
  run(req: RunRequest): AsyncIterable<RunEvent> // streams normalized events; final event is "result"
}

RunRequest = {
  stage: string
  prompt: string                              // harness-neutral text (see 4.4)
  workdir: string                             // isolated per run
  outputPath: string                          // agent must write its JSON result here
  policy: PermissionPolicy                    // see 4.3
  limits: { maxTurns?: number; timeoutSec: number; maxUsd?: number }
  model?: string                              // optional per-harness override
}

RunEvent =
  | { type: "message"; text: string }
  | { type: "tool"; name: string; summary: string }
  | { type: "usage"; inputTokens?: number; outputTokens?: number; usd?: number }
  | { type: "error"; kind: "quota" | "rate_limit" | "auth" | "timeout" | "crash" | "unknown"; retryAt?: string; raw: string }
  | { type: "result"; ok: boolean; outputPath?: string }
```

### 4.2 Adapters

- Ship adapters for Claude Code and Codex in M1, plus a `fake` adapter that replays recorded runs for tests and CI (no tokens spent).
- Multiple harness ids may use the same adapter. Separate Claude subscriptions use independent saved-login
  directories, using the normal connection by default. Optional per-harness HTTP(S) proxies are referenced by
  env name; proxy URLs stay in `.env`. Activating separate accounts does not require separate public IPs.
  Usage, concurrency and quota cooldowns are tracked per harness id.
- Add Gemini CLI and OpenCode later behind the same interface.
- Add a generic `command` adapter: a configurable command template with `{prompt_file}`, `{workdir}`, and `{output_path}` placeholders, plus regexes for quota errors. That way a new CLI can be added from the dashboard without code.
- Known non-interactive entry points to start from: `claude -p` (or the Claude Agent SDK), `codex exec`, `gemini -p`, `opencode run`.
  - **Verify every flag against the installed CLI's `--help` and current docs at build time.** Don't trust flag names written in this spec.
  - Record each CLI's version in the run log.
- `Capabilities` declares, per adapter:
  - web search, web fetch
  - shell, file write
  - network on/off control, sandbox enforcement
  - streaming JSON events
  - native structured output
  - cost reporting and token reporting
- The dashboard shows this as a capability matrix.

### 4.3 Neutral permission policy

```ts
PermissionPolicy = {
  web: "none" | "search_and_fetch"
  shell: boolean
  writePaths: string[]            // relative to workdir
  network: "none" | "web_only" | "full"
  credentials: string[]           // env var names allowed through; default []
}
```

Default policies per stage:

- **Scout and Verify:** web search and fetch; no shell; write only the output file.
- **Concept and Assets:** no web, or fetch only for thread URLs; write inside the workdir.
- **Build:** shell plus writes inside `products/<slug>/`; network only for package installs; no credentials.
- **Deploy:** only the deploy script runs, with deploy credentials, and only after approval.

Each adapter maps the policy to its own flags, sandbox modes, or allowed-tool lists. If the mapping is weaker than requested, the adapter reports it and the runner applies guardrail 9.

### 4.4 Harness-neutral prompts

- Stage prompts in `prompts/*.md` must never name a specific tool (for example, write "search the web", not a tool's name) or rely on a harness's special syntax.
- Each prompt ends with an output contract: "Write exactly one JSON file to `{output_path}` matching this schema: …".
- Validate with zod. On invalid output, do one repair retry on the same harness, then fail over (4.5).
- Native structured-output features are an optional optimization inside an adapter, never a requirement.

### 4.5 Selection, fallback, and cooldown

- **Global priority order,** editable in the dashboard. Default: `claude-code → codex → gemini-cli`.
- **Per-stage overrides.** Scout performs discovery and verification in one agent session. The human is the second
  opinion in Reels. Verify is retired as an agent stage (2026-10-12); stored results remain readable and pending
  Verify jobs are cancelled without another agent call. Per-stage model choices still apply to active stages.
- **Failover.** On a `quota`, `rate_limit`, or `auth` error:
  - mark the harness `cooling_down` until `retryAt`, parsed from the error if present, else a configurable default
  - requeue the job on the next available harness
  - start the stage over from its beginning; stages must be idempotent and write their outputs atomically
  - routine login detection clears only authentication cooldowns, never quota/rate-limit cooldowns before reset
- **Long Build runs** don't restart from zero. The build agent follows section 3 (commits plus PROGRESS.md) inside the product repo, and the next harness is told to resume from them.
- **No harness available:** jobs wait in `blocked_no_harness`, the dashboard shows when each harness becomes available again, and I get notified.
- **Quota error detection:** exit codes plus configurable stderr/stdout regexes per adapter, with tests using captured real error outputs.

### 4.6 Cost accounting

- Record USD when the harness reports it, tokens when it reports tokens, and otherwise wall-clock time plus turns.
- Caps apply in whatever unit is available.
- Subscription-based harnesses are tracked by runs and time per day, with no run or time cap: the harness's own quota is the limit (its quota errors put it in a cooldown).

---

## 5. Architecture

These are defaults. Change them only with a stated reason, logged in PROGRESS.md.

- **Monorepo:** TypeScript with pnpm workspaces.
- **`packages/core`:**
  - SQLite via Drizzle, with zod schemas for every stage's input and output.
  - The pipeline state machine.
  - A table-backed job queue that is resumable and idempotent.
- **`packages/runner`:** the harness abstraction (section 4).
- **`packages/stages`:** one module per stage. Each builds the prompt, picks a policy, calls the runner, validates the output, and applies the state transition. Stages never import a specific adapter.
- **`apps/worker`:** polls jobs, runs stages through the runner, and streams normalized events to the DB so the dashboard can show them live.
- **`apps/dashboard`:** Next.js, localhost only. It is never deployed publicly.
- **`infra/edge`:**
  - A Cloudflare Worker plus D1 for landing-page events, waitlist signups, fake-door clicks, and survey answers.
  - Landing pages deploy to Cloudflare Pages on free `*.pages.dev` subdomains; a custom domain is optional later.
  - The worker syncs aggregated events back to the local DB.
- **Creatives:**
  - Video with Remotion (React to MP4, rendered locally).
  - Static images as HTML/SVG rendered to PNG with Playwright.
  - Interactive demos as static HTML/JS.
  - No paid generative-media APIs in v1.
- **Payments (optional, later):** Stripe Payment Links or Lemon Squeezy, only after approval.
- **Notifications:** Email to me (Resend free tier) and/or a desktop notification when an approval is waiting or all harnesses are cooling down.

---

## 6. Pipeline state machine

`DISCOVERED → VERIFIED → CONCEPTED → ASSETS_READY → [gate: publish] → TESTING → EVALUATED → [gate: build] → BUILDING → STAGED → [gate: deploy] → LIVE → MONITORING`

- Any state can move to `KILLED` (reason required) or `PARKED`.
- Every transition is logged with actor (harness + model, or me), timestamp, and reason.
- At most 3 opportunities can be in `TESTING` at once (configurable).

### Stage 1: Scout — discovery and checked research (revised 2026-10-12)
- Runs on demand from the dashboard, and optionally on a schedule (default weekly, off by default).
- Uses `prompts/scout.md` (Appendix A) and aims for 3–5 candidates matching Appendix B; 1–2 fully checked survivors are accepted.
- It receives as context:
  - the kill list
  - titles and one-liners of every prior opportunity
  - the mechanism families already tested
  - today's date
- Dedupe new candidates by title/mechanism similarity (brand names stripped). Scout also checks for rephrased products for the same people against the prior opportunities it receives.

### Source and score checks — inside Scout (revised 2026-10-12)
The same researcher checks its work in the same session. There is no separate reviewer agent: the human is the
second opinion. Scout fetches every citation and reports `research.sources`: existence, actual publication date,
where the date appears, claim support and an exact quote (null only when the page could not be read). It searches
competitors and the wedge, supplies `research.wedge_check`, `competition_verdict`, the strongest honest `case_for`,
and `concerns`, and returns final evidence-based scores. Unknown willingness to pay and conversion remain test
questions, and competition alone is not failure. Scout drops failed candidates and aims for 3–5 researched survivors; 1–2 honest survivors are accepted.
The consumer/capability mix minimums apply to batches of 3–5, while each survivor still meets the full research
contract. Scout remembers what it rejected: every shortlisted idea it killed (kept on the job for invalid attempts,
in the result for finished ones) goes into later Scout prompts (the current job's first, then the 100 most recent) so
retries and new runs research new ground. An empty batch with a rejected shortlist is an honest "no survivors": no
repair run; the attempt counts toward the failure cap and the next attempt starts fresh with that memory. Other
invalid Scout outputs get one research continuation with web access and the full Scout context; the existing run
limits and failure cap still bound the work. Research repairs may fetch replacement evidence or find replacement
ideas, and never promote rejected ideas to fill the batch. Other stages keep their offline structural repairs.

The worker independently re-fetches each source URL without tokens. The application applies the evidence rule,
constraint/kill-list/dedupe checks, the existing score-bar setting (`verifyBar`, retained for compatibility) and
wedge/gap gate in code. Evidence-rule kills are final; score/wedge judgment kills remain revivable by the human.
`VERIFIED` means research passed these checks, not human validation. Survivors go directly to Film brief + Video
when automatic films are enabled. Pages and Concepts still wait for the human's Reels Validate decision.

Older Verify outputs, jobs and scores stay readable. Verify cannot be requested or retried; pending Verify jobs
are cancelled on the worker's next tick, without starting an agent or changing their opportunity's decision.
Legacy incomplete research stays Discovered and directs the user to new Scout research.

### Private film review and Pitch (revised 2026-10-11)
After Scout research passes the code checks, Film brief finds a film and Video builds it, before any landing page is made. Their product
card comes from the opportunity and checked research: audience, concrete proposed benefit, mechanism, wedge,
pricing hypothesis, dated evidence, alternatives and concerns. They never see page design. Reels is the main
screen and first phone tab. The human chooses **Validate** or **Pass** there, with the existing reason prompts,
confirmations, haptics and visible feedback; Scout taste and favourite-film hearts are separate choices.

Validation rechecks dated evidence and queues the private Pitch page with the existing agent, prompt, sandbox,
honesty lint and browser checks. Only a successful page starts Concept; Concept 1 and its Assets grow from that
page. Pass never requests a page. Existing films, page decisions and favourite versions are preserved. Legacy
judgment-kill reels require a revive reason; rule kills remain final. Old automatic page/Concept settings cannot
bypass the reel decision. The seeded M2 example can still exercise Concept directly.

Reels' ⋯ menu edits the selected source film with timestamped notes and optional circles, rebuilds from its saved
Film brief, or reruns Film brief + Video. One film job per opportunity, existing stage models/caps, old versions
kept until a clean result; all previews remain private. Pitch details contain research and progress, without
film or landing-page embeds. Public test pages still require the original publish gate.

### Stage 3: Concept
For each verified opportunity, produce 1–3 product concepts. Each concept includes:
- name, one-line promise, and target customer
- **where the customers already are:** exact thread URLs with dates, search queries, and marketplaces
- pricing hypothesis
- MVP scope buildable in 20 dev-days or less by one developer working with AI coding agents (10 until 2026-10-05)
- the riskiest technical assumption and how to de-risk it in 1 day
- a **pre-registered test plan:**
  - channels, minimum sample size, and duration
  - success and kill thresholds
  - defaults: at least 100 targeted visitors, at least 10% signup rate or at least 5 refundable pre-orders to count as promising, and under 3% signups after 150 visitors means kill
  - thresholds lock when the test starts; any change needs a logged reason and shows as "amended"

### Stage 4: Assets
- **Landing page:** one per concept, with an optional A/B headline test, designed and written from scratch by the agent for that product and its audience (HTML, CSS, JavaScript, SVG; no template). Include:
  - a visible notice, word for word: "In development. Coming soon."
  - a waitlist form with an unticked consent checkbox and the CASL consent text
  - an optional fake-door price button
  - a 3-question survey after signup
  - a privacy page (generated by the pipeline, with the unsubscribe and delete-my-data page)
- **Before the publish gate:** the server sets the Content-Security-Policy (the page's own files and the edge only); code checks load the page in a real browser at desktop and phone widths (no requests elsewhere, consent behaviour, the required texts present, visible and readable, the honesty lint); then a second agent audits it (honesty, trademarks, clear disclosures, the code, design fit) and its notes sit next to the approve button.
- **Distribution kit (the main channel):**
  - a list of target threads (URL, date, why they're relevant)
  - for each thread, a drafted reply that answers the person's question first and discloses that I'm building a tool
  - one SEO article draft targeting the exact searches customers type
  - UTM-tagged links for each thread and channel
- **Creatives (Milestone 4):**
  - 5 ad copy variants
  - 3 static images
  - one 15–30 s Remotion video
  - one clickable interactive demo of the core workflow
- The dashboard previews everything, in sandboxed frames. Nothing goes live without the publish gate.

### Stage 5: Test
- Deploy to Cloudflare Pages.
- Track pageview, source/UTM, scroll depth, CTA click, fake-door click, signup, survey answers, and pre-order.
- Manual inputs: I can log "posted in thread X at time Y" and paste qualitative replies.
- Take a daily snapshot. The test ends at the planned duration or sample size, whichever comes first.

### Stage 6: Evaluate
- Compute each metric against the locked thresholds, with Wilson confidence intervals for rates, and flag small samples.
- Write a decision memo covering:
  - the recommendation: build, extend, or kill
  - the key numbers
  - the strongest qualitative evidence
  - the risks
  - what data would change the call
- Set the state to `AWAITING_APPROVAL` and notify me.
- Dashboard buttons: **Approve build**, **Extend N days**, **Kill**, **Park**.

### Stage 7: Build (after approval)
- Create `products/<slug>/` as its own git repo from a template.
- The template includes its own `AGENTS.md`, `CLAUDE.md` (containing `@AGENTS.md`), `PROGRESS.md`, and `SPEC.md` written from the concept plus test learnings.
- Implement the MVP with tests, CI, a README, legal pages, a pricing page, and a support email address.
- Commit after each step so any harness can resume (4.5).
- Deliver a staging deploy and a launch checklist.

### Stage 8: Deploy and launch (after approval)
- Deploy to production.
- Switch the landing CTA to "buy".
- Draft the launch email to consented waitlist members only. I approve it before it sends.
- Start revenue tracking.

### Stage 9: Monitor
- Track revenue, conversion, refunds, and support volume.
- Write a weekly memo with a "keep / fix / kill" recommendation.

---

## 7. Settings (editable in the dashboard, stored in DB)

- **Harness priority order and per-stage overrides:** default `claude-code → codex → gemini-cli`; Scout owns discovery and checked research in one session.
- **Per-harness caps:**
  - runs per day
  - wall-clock minutes per day
  - USD or tokens per day where reported
  - default cooldown when no reset time is given
- **Global agent spend caps:** per run $2, per day $10, per month $60 (applied where USD is known).
- **Ad budget per month:** default $0.
- **Max concurrent tests:** default 3.
- **Default test thresholds:** see Stage 3.
- **Scout schedule:** default off.
- **Kill list:** starts with *Weebly migration*.
- **Prompt files are versioned.** Each run records which prompt version and which harness/model it used.

---

## 8. Dashboard

- **Reels (main screen):** private films introduce ideas; Validate/Pass decide the pipeline. Film editing and both rerun modes live in the selected reel's ⋯ menu.

- **Pipeline board:** columns are states. Each card shows title, mechanism family, overall score, days in stage, and cost to date.
- **Opportunity page:** tabs for Evidence (sources with verified dates), Concept, Assets (live previews), Test (funnel chart, visitors by source, daily signups, survey answers), Decision memo, and Runs (live normalized logs with harness and model, tools called, cost/tokens).
- **Private idea chat:** Idea details offer **Ask about this idea**, with saved conversations, a model picker on the chat page, stop/retry, and a phone/laptop chat interface. The agent answers from saved research and conversation history, without pipeline actions or live web access. Existing runner caps, redaction and kill switch apply.
- **Harnesses panel:**
  - each harness's status: available, cooling down until a given time, not installed, or not authenticated
  - usage today versus its caps
  - the capability matrix
  - drag-to-reorder priority
  - a "test connection" button that runs a tiny no-cost prompt
- **Approval inbox:** every pending gate in one place, with the data needed to decide.
- **Budget panel:** agent spend by harness, stage, and day; ad spend; remaining caps.
- **Mechanism-family coverage:** which families have been scouted, tested, or killed.
- **Settings**, a **prompt editor**, and a prominent **kill switch** that pauses all jobs.

---

## 9. Milestones

Build these in order. Stop after each one for my review. Each must include tests, a README runbook, `.env.example`, an updated `PROGRESS.md`, and a `pnpm demo:mN` script.

- **M1: Skeleton, runner, Scout, Verify, and board.**
  - The runner ships with Claude Code, Codex, and fake adapters.
  - Failover is tested with the fake adapter emitting a quota error.
  - Done when: I click "Run scout" and watch live logs. Then I disable the first harness mid-run and the job completes on the second. I get 3 or more opportunities, each either verified with dated sources or explicitly killed. Costs, tokens, or time are recorded per harness.
- **M2: Concept, landing page, distribution kit, publish gate, Cloudflare deploy, event tracking, and waitlist.**
  Done when: the seeded opportunity (section 10) goes live on pages.dev, I submit a test signup, and it appears in the dashboard.
- **M3: Test metrics, evaluation, decision memo, approval inbox, and notifications.**
- **M4: Creatives** (images, Remotion video, interactive demo), plus Gemini CLI and generic `command` adapters.
- **M5: Build and deploy stages,** including resuming a partially built product on a different harness.

### Private inspiration library (requested 2026-10-14)

A private collection curated from the user's X bookmarks. A local Chrome
companion uses the existing browser sign-in to refresh/read/scroll the rendered bookmarks on an explicit sync
click, then imports validated post text, creator credit and safe media previews into SQLite. No paid X API or
agent run. The user selects references and adds notes in the dashboard; the phone reads the same collection.
Imports preserve selections/notes and never mutate X. Blob video streams link to the source for audio/playback.
**Using these references to steer film generation is deferred to a separate, reviewed change.**

### Future ideas (not scheduled)

Documented for later; not part of any milestone yet. Don't build these until I schedule them.

- Optional gamification beyond the implemented Reels-first review: streaks, progress and rewards, or additional
  private text/ad formats. Nothing is posted automatically; these are not scheduled.

---

## 10. Seed data

Insert this as an opportunity in `VERIFIED` so M2 and M3 can be exercised without depending on Scout quality:

- **Title:** Native Apple Silicon replacement for Garmin BaseCamp on Mac
- **One-liner:** A native Mac app that imports a BaseCamp library (folders, lists, waypoints, routes, tracks) and sends GPX to Garmin devices, before macOS 28 removes Rosetta.
- **Mechanism family:** abandoned tools with active users, plus the vendor's incentive to let them die
- **Evidence:**
  - https://developer.apple.com/news/?id=w5ngl9k2 (Apple, 2026-09-01: macOS 27 is the final release to support Rosetta)
  - https://forums.garmin.com/apps-software/mac-windows-software/f/basecamp-mac/444467/basecamp-upgrade-for-apple-silicon (Garmin rep, late Sept 2026: "no further updates or versions are planned")
  - https://forums.garmin.com/apps-software/mac-windows-software/f/basecamp-mac/434619/the-end-is-nigh-for-basecamp-mac-users/2045683 (multi-page user thread, 2026)
  - https://www.ukgser.com/community/threads/garmin-basecamp-and-express-end-of-life-for-apple-silicon-macs.555149/ (2026-08-21)
  - https://rosettacheck.com/apps/6myayvtn (BaseCamp: Intel-only, 222 reporting Macs as of 2026-09-30)
- **Competition:** QMapShack (free, native), gpx.studio (free web), MyRoute-app, Kurviger, TwoNav Land, Garmin Explore. I found none that imports a BaseCamp library with its folder structure.

---

## Appendix A: `prompts/scout.md`

Use my research prompt below verbatim, followed by the pipeline override. (Revised 2026-10-04: the size of the prize, product shapes and communities spread out, and "don't skip the obvious" replacing "avoid the obvious", which pushed Scout toward ever-smaller niches. Revised 2026-10-05: full consumer products first, no first-revenue deadline, and how much one developer with AI coding agents can build: runs still came back as small tools for one niche. Revised 2026-10-07: a capability lens next to the need lens, a wedge for every candidate, the patterns real runs kept repeating named as defaults to avoid, and a market I can test (local is fine) in place of "global market": runs came back as letter-to-appeal co-pilots and shutdown rescues in crowded markets.)

```
I'm a software developer in Montreal looking to build a real consumer product that makes money using AI: something many people sign up for, use regularly and pay for, not a small utility for one niche. I don't want generic ideas (local-business chatbots, Fiverr gigs, AI content on Etsy, "SaaS for X"). I want first-principles market opportunities: structural inefficiencies that exist for a specific reason, which AI or a recent change has just made exploitable by one developer.

How much one developer can build has changed. I work with AI coding agents that write most of the code, so a complete product (web and mobile apps, accounts, payments, sync, notifications, an AI pipeline behind it) is a few weeks of work, not a year. Don't shrink an idea to fit what one person could hand-code: judge it by whether the market is worth it and the product can run without me, not by how small the first version can be.

My constraints:
* Under $100 of startup capital
* A market I can test: local is fine (one country, region or city), but its customers must be reachable online (search, an app store, a community where they post) by a landing page, without me travelling or meeting anyone
* No sales: customers find me through search, an app store, a marketplace, word of mouth, or a thread where they're already asking
* Runs mostly automated once built
* No B2B sales calls, licenses, certifications, or inventory
* Must not depend on AI models being bad or hallucinating, since models keep improving
* I can use it or judge it myself: I build it with AI coding agents and must check its quality before I ship, with no expert to ask. An ordinary adult with no special expertise and no particular situation should be able to try the product and tell whether it does its job well. So no products whose quality only a professional, or someone with a specific condition, job, trade, legal or immigration status, life event, place, device or hobby, could check. This is not about my interests: any topic most adults live with is fine.

There is no deadline for first revenue: a product that takes a few months to build and grow is fine when the prize is big.

What I'm looking for (the qualities, not a category):
* A full consumer product: individuals who sign up for it, come back to it and pay for it themselves (a subscription or in-app purchases), the way people pay for a fitness, language, money, health, travel, hobby, parenting or creativity app. A one-off converter, a plugin or a template pack for a small group is the exception, kept only when its prize is unusually large.
* Demand already exists and is visible: people are searching, complaining, asking in threads, reviewing the apps they use now, or voting on requests. I'm not creating demand.
* There is a specific structural reason nobody serves it well: incumbents' incentives, a cost structure that used to make it unprofitable, a barrier of skill, language or format, or a rule or event that created the need.
* Something changed recently (a new AI capability, a technology cost collapse, a policy, a platform decision, a new data source or API, a market event) that makes it newly possible for one developer to serve.
* The customers identify themselves. I can find them by what they type, where they post, what they own or which apps they use and review, without prospecting.
* The prize is big: a broad audience (hundreds of thousands of people or more) that could make it a real business, not a side income. A small niche is fine only when its buyers pay accordingly. Recurring revenue is preferred.

* A wedge: one thing it does for its customers that nothing they can get today does, said in one sentence. A combination of features that other products each offer is not a wedge, and neither is "cheaper", "simpler" or "all in one place" unless that alone is why people would switch. If a search turns up a product that already does your wedge for the same people, the idea is crowded: drop it, however real the demand. Ideas without a wedge are dropped in review.

Two ways in, and I want both:
* From a need: a problem people live with that is served badly (the qualities above).
* From a capability: something AI now does well that it couldn't a year or two ago (holding a real-time spoken conversation, understanding photos, video and the camera feed, reading any document or handwriting, acting in apps and websites on someone's behalf, running privately on the phone, generating images, voice and music), turned into a product people would want even if nothing were broken: the kind they show a friend. Here the "why now" is the capability itself, and the evidence is people asking for it, hacking together a worse version, or paying for a clumsy one.

Patterns that real runs keep producing and that rarely excite anyone: an AI that reads your letter or notice and drafts the appeal, claim or packet; a rescue app for users of a product that shut down or changed; a companion that logs a condition and summarizes it for the doctor; a navigator for a new rule or benefit program. They aren't banned, but don't default to them: each needs an unusually strong wedge.

Deadlines and shutdowns are ONE possible mechanism among many, and not a preferred one. Treat all mechanism types as equally valid.

Process:
1. Diverge first. Privately brainstorm at least 12 candidate opportunities spanning at least 6 different mechanism families and at least 6 different communities or platforms. At least 4 of them must start from a capability, and at least 8 must be full consumer products; the rest may be other shapes (what the customer gets: a plugin for an app they use, a one-off conversion, a recurring service, data, a content site, and so on). One forum, app or subreddit can supply one candidate, not several. Examples of families (unordered, non-exhaustive; at least 2 candidates must come from outside this list): cost of a capability collapsed (speech, vision, translation, code); prices anchored to old labor costs; language or format barriers; data trapped in legacy or proprietary formats; segments too small for incumbents to bother with; platform policy or ranking changes; new regulation creating a need (no certifications required for me); abandoned or unmaintained tools with active users; newly public data or APIs; marketplace or pricing arbitrage; persistent unanswered complaints and feature requests; end-of-life events.
2. Think big, then check. Start from large groups of people with a problem they live with every week (their health, money, work, home, family, learning, hobbies, travel) and ask what a full product built on today's AI could now do for them that wasn't possible or affordable before. Don't skip the obvious; check it. The best finds are often obvious needs that are surprisingly unserved: a problem many people plainly have, where what exists is missing, broken, abandoned, overpriced or hard to find. Start with the obvious needs in each family and check whether they are really covered before you look for obscure ones. Prefer situations most adults share (eating, sleeping, money, work, home, relationships, learning, getting around) over ones that need a specific diagnosis, job, status, event or piece of equipment: those shrink the audience and leave me unable to check the product. Going ever more niche to look original, or shrinking a product into a small tool to make it easy to build, is a failure mode, not a strategy. What to drop is crowded, not obvious: if several products already do the job well for the same people at a price they accept, move on.
3. Show me the shortlist: one line per candidate with its mechanism family and product shape, then pick the strongest and explain in 2 sentences why it beat the others.
4. For the chosen idea, name the mechanism (the structural reason it exists), why now (what recently changed) and its wedge.
5. Search the web for live evidence from the last 90 days, with dated sources. Evidence can be a dated trigger (deadline, policy date, launch) OR active demand (recent threads, reviews, search trends, open feature requests, unanswered questions). A trigger isn't required: recent demand for a need people have had for years counts just as well. No live evidence, no idea.
6. Check competition, say honestly what already exists, and search for your wedge itself: if something already does it, the idea is crowded.
7. If an idea fails any constraint, kill it and take the next one. Tell me directly if the best available idea is mediocre.

For the chosen idea, give:
* The first principle in 2-3 sentences
* Evidence with dated sources
* The machine: radar (how to detect new opportunities repeatedly), engine (what gets built), front door (how customers find it without sales), and monetization
* Live targets right now
* The size of the prize: how many buyers you can reach and how you counted them, the price, and the monthly revenue once it wins them
* Risks, guardrails (legal, terms of service, privacy), and what would make it fail
* A first step I can take this week
```

**Pipeline override (append after the prompt above):**

> You are running inside an automated pipeline, not a chat. Ignore "one idea per response" and "next". Instead:
> - Aim for 3–5 surviving candidates, each fully researched; 1–2 fully checked survivors are enough. Never pad the batch with rejected ideas.
> - Include the full shortlist (every candidate considered) with a kill reason for each one you dropped.
> - Do not propose anything on the kill list or anything in the "prior opportunities" list you are given, or close variants of them.
> - Prefer mechanism families that appear least often in the "already tested" lists you are given. Full consumer products are wanted however often they have been tested; among the other shapes, prefer those that appear least often.
> - In batches of 3–5, at least half of the candidates (rounded up) must be full consumer products, with `product_shape` "{consumer_shape}".
> - In batches of 3–5, at least a third of the candidates (rounded up) must start from a capability, with `lens` "capability"; the rest use "need".
> - Every candidate states its `wedge`. `competition_gap` scores the wedge: 3 or more only when no product you found does it for the same people.
> - Each candidate serves a different community (`community`): never two for the same product, platform or forum.
> - At most 2 candidates may share any other product shape.
> - "Last 90 days" is relative to the date given in context.
> - Write exactly one JSON file to `{output_path}` matching the schema below. Write nothing else to disk.

---

## Appendix B: Scout output contract (zod schema to implement)

```ts
Candidate = {
  title: string
  one_liner: string
  mechanism_family: string            // normalized to a fixed enum; "other:<name>" allowed
  product_shape: string               // what the customer gets; fixed enum (shapes.ts) or "other:<name>"
  community: string                   // the product, platform or community its customers are found through
  lens: "capability" | "need"         // starts from what AI can newly do, or from a problem served badly (2026-10-07)
  mechanism: string                   // structural reason it exists
  wedge: string                       // the one thing it does that nothing else does (2026-10-07)
  why_now: string                     // what recently changed
  first_principle: string             // 2–3 sentences
  evidence: Array<{
    url: string; title: string;
    published_at: string;             // ISO date; required
    kind: "trigger" | "demand";
    claim: string;                    // what this source is cited for
    quote?: string
  }>
  competition: Array<{ name: string; url?: string; pricing?: string; gap: string }>
  customers_self_identify: Array<{ channel: "search" | "thread" | "marketplace" | "owned_product"; detail: string; url?: string }>
  machine: { radar: string; engine: string; front_door: string; monetization: string }
  live_targets: Array<{ name: string; evidence_url?: string; note: string }>
  constraint_check: Record<
    "capital_under_100" | "testable_market" | "no_sales" | "mostly_automated" |
    "no_b2b_calls_licenses_inventory" | "not_dependent_on_bad_ai",   // "first_revenue" until 2026-10-05, "global" until 2026-10-07
    { pass: boolean; note: string }
  >
  risks: string[]
  guardrails: string[]
  failure_modes: string[]
  first_step_this_week: string
  revenue_ceiling: { buyers: string; price: string; monthly_usd: number; basis: string }
  scores: {                           // 1–5; overall = their mean
    demand_visibility: number; structural_reason: number; why_now_strength: number;
    competition_gap: number; solo_feasibility: number;
    revenue_ceiling: number           // replaced obviousness_penalty on 2026-10-04; scale raised 2026-10-05 (REVENUE_CEILING_SCALE)
  }
  research: {                        // required on new Scout runs; legacy stored candidates keep their old shape
    case_for: string
    sources: Array<{ url: string; exists: boolean; actual_published_at: string | null;
      date_evidence: string; supports_claim: boolean; note: string; quote: string | null }>
    competition_verdict: string
    wedge_check: { holds: boolean; note: string }
    concerns: string[]
  }
  honest_verdict: "strong" | "good" | "mediocre"
}
ScoutOutput = {
  shortlist: Array<{ title: string; mechanism_family: string; product_shape: string; status: "chosen" | "killed"; reason: string }>
  candidates: Candidate[]             // legacy 3–5; new researched Scout accepts 1–5
}
```
