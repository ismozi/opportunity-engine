import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, CircleCheck, Clapperboard, CirclePause, CircleX, Clock, Coins, FlaskConical, Gauge, MessageCircle, Hourglass, Layers, Lightbulb, LoaderCircle, Megaphone, Radar, Scale, ShieldCheck, Sparkles, Sprout, Undo2 } from "lucide-react";
import { cannotPitch, scoreBarPreview } from "@oe/stages";
import {
  and,
  boardCards,
  conceptsFor,
  desc,
  eq,
  getOpportunity,
  ideaReview,
  getSettings,
  inArray,
  latestPitch,
  ne,
  or,
  pendingApprovals,
  reviveTarget,
  schema,
  sourcesFor,
  testStats,
  testsFor,
  transitionsFor,
  type DB,
  type Opportunity,
} from "@oe/core";
import { applyScoreBarAction, humanTransition, markVerifiedAction, reviveAction, runConcept, writePitchAction } from "../../actions";
import { ActionButton, AutoRefresh, Elapsed, ReasonButton, RelTime } from "../../components/client";
import { Pill, ScoreBars, StatePill, Stepper, Tabs, type TabItem } from "../../components/ui";
import { db } from "../../../lib/db";
import { shortFamily } from "../../../lib/family";
import { costLabel, pct, plural } from "../../../lib/format";
import { stageLabel, stateLabel } from "../../../lib/meta";
import { OpportunityActions, RunJobButton } from "./actions-menu";
import { AssetsTab, ConceptTab, TestTab } from "./m2";
import { EvidenceTab, HistoryTab, OverviewTab, RunsTab } from "./tabs";

type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const opp = getOpportunity(await db(), Number(id));
  return { title: opp?.title ?? "Opportunity" };
}

const CONCEPT_STATES = ["VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"];

function NextStep({ database, opp }: { database: DB; opp: Opportunity }) {
  const active = database
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.opportunityId, opp.id), ne(schema.jobs.stage, "idea_chat"), inArray(schema.jobs.status, ["running", "queued", "blocked_no_harness", "paused"])))
    .orderBy(desc(schema.jobs.id))
    .all();
  const approvals = pendingApprovals(database).filter((a) => a.opportunityId === opp.id);
  const job = active[0];
  const pitch = latestPitch(database, opp.id);
  const validated = ideaReview(database, opp.id)?.decision === "validated";
  const openPitch = pitch && (
    <Link href={`/pitches/${opp.id}`} className="btn">
      <Megaphone aria-hidden />
      Open its pitch
    </Link>
  );
  const watch = job && (
    <Link href={`/jobs/${job.id}`} className="btn">
      Watch live
      <ArrowRight aria-hidden />
    </Link>
  );
  const runningLine = (what: string) =>
    job && (
      <>
        {what} {job.status === "running" ? <>on {job.currentHarness} · <Elapsed since={job.startedAt ?? job.updatedAt} /></> : job.status === "queued" ? "· queued" : job.status === "paused" ? "· paused by the kill switch" : `· ${job.blockedReason ?? "waiting for a harness"}`}
      </>
    );

  let icon = <Lightbulb aria-hidden />;
  let tone = "";
  let label = "Next step";
  let title: React.ReactNode = "";
  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;
  /** Several actions: put them on their own row under the text. */
  let wide = false;

  if (job) {
    icon = <LoaderCircle className="spin" aria-hidden />;
    label = "In progress";
    title = job.stage === "verify" ? "Verifying the evidence" : job.stage === "pitch" ? "Writing its pitch page" : job.stage === "concept" ? "Designing product concepts" : job.stage === "assets" ? "Writing the landing page and distribution kit" : job.stage === "publish" ? "Publishing the landing page" : `${stageLabel(job.stage)} is running`;
    body = runningLine(stageLabel(job.stage));
    actions = watch;
  } else if (opp.state === "KILLED") {
    const t = transitionsFor(database, opp.id).filter((x) => x.toState === "KILLED").at(-1);
    const revive = reviveTarget(database, opp.id);
    icon = <CircleX aria-hidden />;
    tone = "crit";
    label = "Stopped";
    title = <>Killed {t && <RelTime iso={t.createdAt} />}</>;
    body = (
      <>
        {opp.killReason ?? t?.reason}
        {t && <span className="faint"> — {t.actorType === "human" ? "by you" : `by ${t.actor}`}</span>}
        {!revive.ok && <span className="faint xs" style={{ display: "block", marginTop: 4 }}>Final: {revive.why}.</span>}
      </>
    );
    actions = revive.ok ? (
      <>
      {openPitch}
      <ReasonButton
        action={reviveAction.bind(null, opp.id)}
        label="Revive"
        icon={<Undo2 aria-hidden />}
        className="btn"
        title={`Revive “${opp.title}”?`}
        description={`It goes back to ${stateLabel(revive.to).toLowerCase()}. Use this when the kill was a judgment you disagree with.`}
        placeholder="e.g. The competitor it cited stopped working on Apple Silicon"
        confirmLabel="Revive"
      />
      </>
    ) : null;
  } else if (opp.state === "PARKED") {
    const t = transitionsFor(database, opp.id).filter((x) => x.toState === "PARKED").at(-1);
    icon = <CirclePause aria-hidden />;
    tone = "muted";
    label = "Set aside";
    title = <>Parked {t && <RelTime iso={t.createdAt} />}</>;
    body = t?.reason ?? "Unpark it from the ⋯ menu to pick it up again.";
  } else if (approvals.length > 0) {
    const product = /"([^"]+)"/.exec(approvals[0]!.summary)?.[1];
    icon = <ShieldCheck aria-hidden />;
    tone = "warn";
    label = "Waiting for you";
    title = approvals.length === 1 ? `Review the “${product}” landing page` : `${approvals.length} landing pages wait for your approval`;
    body = "Read the preview and the reply drafts. Approving publishes exactly that version and starts its test with the plan locked.";
    actions = (
      <Link href={`/opportunities/${opp.id}?tab=assets`} className="btn primary">
        Review and publish
        <ArrowRight aria-hidden />
      </Link>
    );
  } else if (opp.state === "TESTING") {
    const names = new Map(conceptsFor(database, opp.id).map((c) => [c.id, c.name]));
    const live = testsFor(database, opp.id)
      .filter((t) => t.status === "live")
      .map((t) => ({ t, st: testStats(database, t.id), goal: Number((t.plan as { min_visitors?: number }).min_visitors ?? 100) }))
      .sort((a, b) => b.st.visitors - a.st.visitors);
    icon = <FlaskConical aria-hidden />;
    tone = "good";
    label = live.length > 1 ? `${live.length} tests running` : "Test running";
    if (live.length === 1) {
      const { st, goal } = live[0]!;
      title = `${plural(st.visitors, "visitor")} · ${plural(st.signups, "signup")} · ${pct(st.signupRate)} signup rate`;
      body = st.visitors >= goal ? "The planned sample is reached. The evaluation and decision memo arrive in M3; until then, read the numbers and decide." : `${goal - st.visitors} more visitors to reach the planned sample of ${goal}. Keep posting the replies from the kit.`;
    } else if (live.length > 1) {
      title = live.map(({ t, st }) => `${names.get(t.conceptId) ?? t.projectName}: ${st.visitors ? `${pct(st.signupRate)} of ${st.visitors}` : "no visitors yet"}`).join("  ·  ");
      body = "Each landing page is its own experiment with its own locked plan. Compare them on the Test tab.";
    } else {
      title = "No live test";
      body = "Its waitlist was closed. Publish a new landing page version to test again.";
    }
    actions = (
      <Link href={`/opportunities/${opp.id}?tab=test`} className="btn primary">
        Open the results
        <ArrowRight aria-hidden />
      </Link>
    );
  } else if (opp.state === "VERIFIED" && !validated && !opp.seeded) {
    icon = <Clapperboard aria-hidden />;
    tone = "warn"; label = "Your decision"; title = "Watch its film and choose";
    body = "Validate it in Reels to make its pitch page, then continue to Concept and test assets. Pass to skip its page.";
    actions = <Link href={`/reels?at=${opp.id}`} className="btn primary">Open its reel <ArrowRight aria-hidden /></Link>;
  } else if (opp.state === "VERIFIED" && validated && !pitch) {
    icon = <Megaphone aria-hidden />;
    title = "Make its validated page";
    body = "Its reel is validated. The Pitch page comes next; when its checks pass, Concept and test assets follow.";
    actions = <ActionButton action={writePitchAction.bind(null, opp.id)} className="btn primary">Make its page</ActionButton>;
  } else if (opp.state === "VERIFIED") {
    icon = <Layers aria-hidden />;
    title = "Design product concepts";
    body = `Concept turns this into 1–3 concrete products, each with a pre-registered test plan${pitch ? ", the first one from its pitch" : ""}. Their landing pages and distribution kits are written right after. Uses agent quota.`;
    wide = !pitch && !cannotPitch(database, opp);
    actions = (
      <>
        {!pitch && !cannotPitch(database, opp) && (
          <ActionButton action={writePitchAction.bind(null, opp.id)} className="btn" icon={<Sparkles aria-hidden />} title="See it as the landing page it would have first (a short run, no web access)">
            Write its pitch first
          </ActionButton>
        )}
        {openPitch}
        <RunJobButton action={runConcept.bind(null, opp.id)} title="Queue a Concept job and open its live log">
          Run Concept
        </RunJobButton>
      </>
    );
  } else if (opp.state === "DISCOVERED" && opp.verification) {
    const v = opp.verification as { verdict?: string; summary?: string; review?: string[] };
    const revived = transitionsFor(database, opp.id).at(-1)?.fromState === "KILLED";
    const bar = scoreBarPreview(database, opp.id);
    wide = true;
    icon = bar ? <Gauge aria-hidden /> : <Scale aria-hidden />;
    tone = "warn";
    label = "Your call";
    title = revived ? "You revived this: review the research and decide" : bar ? "Judged before the score bar" : "Verify wanted to kill it but couldn't prove why";
    body = revived
      ? "Read the research case for and against on the Overview tab, then decide."
      : bar
        ? `Verify called it borderline. Its corrected scores come to ${bar.score.toFixed(1)}, ${bar.pass ? "at or above" : "below"} the bar (${bar.bar.toFixed(1)}): applying the bar ${bar.pass ? "verifies it" : "kills it, and you can revive it"}.`
        : (v.review?.[0] ?? v.summary ?? "Read the verifier's case for and against below, then decide.");
    actions = (
      <>
        {openPitch}
        {bar && (
          <ActionButton
            action={applyScoreBarAction.bind(null, opp.id)}
            className="btn primary"
            icon={<Gauge aria-hidden />}
            confirm={
              bar.pass
                ? undefined
                : { title: `Apply the score bar to “${opp.title}”?`, body: `${bar.score.toFixed(1)} is below ${bar.bar.toFixed(1)}, so it's killed. You can revive it.`, confirmLabel: "Kill it", danger: true }
            }
          >
            Apply the score bar
          </ActionButton>
        )}
        <ReasonButton
          action={markVerifiedAction.bind(null, opp.id)}
          label="Mark as verified"
          icon={<CircleCheck aria-hidden />}
          className={bar ? "btn" : "btn primary"}
          title={`Mark “${opp.title}” as verified?`}
          description="It becomes eligible for a film and your Reels decision. The evidence rule is checked again first: its sources must still be recent and verified."
          placeholder="e.g. The competitor it found breaks layouts with cards; I checked"
          confirmLabel="Mark as verified"
        />
        <ReasonButton
          action={humanTransition.bind(null, opp.id, "KILLED")}
          label="Kill"
          className="btn danger-ghost"
          title={`Kill “${opp.title}”?`}
          description="It stops for good. You can revive it later, since this is your judgment, not a rule."
          placeholder="Why?"
          confirmLabel="Kill it"
          danger
        />
      </>
    );
  } else if (opp.state === "DISCOVERED") {
    const last = database.select().from(schema.jobs).where(and(eq(schema.jobs.opportunityId, opp.id), eq(schema.jobs.stage, "verify"))).orderBy(desc(schema.jobs.id)).get();
    icon = <Radar aria-hidden />;
    title = last?.status === "failed" ? "Earlier research failed" : "Research needs checked sources";
    tone = last?.status === "failed" ? "crit" : "";
    body = last?.status === "failed" ? last.lastError : "This older idea has no completed source checks. Run Scout for new research; its survivors get films for your review.";
    actions = last ? (
      <Link href={`/jobs/${last.id}`} className="btn">
        Open the job
        <ArrowRight aria-hidden />
      </Link>
    ) : null;
  } else if (opp.state === "CONCEPTED") {
    icon = <Hourglass aria-hidden />;
    title = "Concepts are ready";
    body = "Their landing pages and distribution kits are generated next. Open the Concepts tab to generate them by hand if chaining is off.";
    actions = (
      <Link href={`/opportunities/${opp.id}?tab=concept`} className="btn">
        Open concepts
        <ArrowRight aria-hidden />
      </Link>
    );
  } else {
    icon = <CircleCheck aria-hidden />;
    tone = "muted";
    title = stateLabel(opp.state);
    body = "Evaluation, the decision memo and build arrive in later milestones.";
  }

  return (
    <div className={`next-step${wide ? " wide" : ""}`}>
      <span className={`icon ${tone}`}>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <div className="label">{label}</div>
        <div className="title">{title}</div>
        {body && <div className="desc">{body}</div>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export default async function OpportunityPage({ params, searchParams }: Params) {
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  const database = await db();
  const opp = getOpportunity(database, Number(id));
  if (!opp) notFound();
  const s = getSettings(database);
  const card = boardCards(database).find((c) => c.opp.id === opp.id)!;
  const cost = costLabel(card.cost);
  const transitions = transitionsFor(database, opp.id);
  const sources = sourcesFor(database, opp.id);
  const concepts = conceptsFor(database, opp.id);
  const tests = testsFor(database, opp.id);
  const pending = pendingApprovals(database).filter((a) => a.opportunityId === opp.id);
  const pitchOf = latestPitch(database, opp.id);
  const jobIds = database
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(or(eq(schema.jobs.opportunityId, opp.id), opp.scoutJobId ? eq(schema.jobs.id, opp.scoutJobId) : eq(schema.jobs.id, -1)))
    .all()
    .map((j) => j.id);
  const runs = jobIds.length ? database.select().from(schema.runs).where(inArray(schema.runs.jobId, jobIds)).all() : [];
  const stoppedAt = opp.state === "KILLED" ? transitions.filter((t) => t.toState === "KILLED").at(-1)?.fromState : opp.state === "PARKED" ? opp.parkedFrom : null;
  const live = tests.some((t) => t.status === "live");
  const href = (t: string) => `/opportunities/${opp.id}?tab=${t}`;

  const tabs: TabItem[] = [
    { href: href("overview"), label: "Overview", active: tab === "overview" },
    { href: href("evidence"), label: "Evidence", count: sources.length, active: tab === "evidence" },
    { href: href("concept"), label: "Concepts", count: concepts.filter((c) => c.status === "active").length || null, active: tab === "concept" },
    {
      href: href("assets"),
      label: "Landing pages",
      active: tab === "assets",
      badge: pending.length > 0 ? <span className="pill warn">{pending.length} to review</span> : undefined,
    },
    {
      href: href("test"),
      label: "Test",
      active: tab === "test",
      badge: live ? <span className="dot live" aria-label="live" /> : undefined,
    },
    { href: href("runs"), label: "Runs", count: runs.length || null, active: tab === "runs" },
    { href: href("history"), label: "History", count: transitions.length || null, active: tab === "history" },
    { href: "#", label: "Decision memo", disabled: "M3" },
  ];

  const watchFast = (opp.state === "DISCOVERED" && !opp.verification) || opp.state === "CONCEPTED";
  const revivable = opp.state === "KILLED" ? reviveTarget(database, opp.id) : null;

  return (
    <div className="page">
      {(watchFast || tab === "test" || live) && <AutoRefresh ms={watchFast ? 3000 : 6000} />}
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/pipeline">Pipeline</Link>
        <span aria-hidden>›</span>
        <span>#{opp.id}</span>
      </nav>
      <header className="opp-hero">
        <div className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap", gap: 16, justifyContent: "space-between" }}>
          <h1 className="opp-title">{opp.title}</h1>
          <OpportunityActions
            title={opp.title}
            canRerunConcept={CONCEPT_STATES.includes(opp.state) && opp.state !== "VERIFIED"}
            rerunConcept={runConcept.bind(null, opp.id)}
            park={opp.state !== "PARKED" && opp.state !== "KILLED" ? humanTransition.bind(null, opp.id, "PARKED") : null}
            kill={opp.state !== "KILLED" ? humanTransition.bind(null, opp.id, "KILLED") : null}
            unpark={opp.state === "PARKED" && opp.parkedFrom ? humanTransition.bind(null, opp.id, opp.parkedFrom as "VERIFIED") : null}
            unparkTo={opp.parkedFrom}
            revive={revivable?.ok ? reviveAction.bind(null, opp.id) : null}
            reviveTo={revivable?.ok ? revivable.to : null}
          />
        </div>
        <p className="opp-one-liner">{opp.oneLiner}</p>
        <div className="meta-line">
          <StatePill state={opp.state} size="lg" />
          <span title={opp.mechanismFamily}>{shortFamily(opp.mechanismFamily)}</span>
          <ScoreBars score={opp.overallScore} />
          <span title="Time in this stage">
            <Clock aria-hidden />
            {card.daysInStage === 0 ? "Entered this stage today" : `${plural(card.daysInStage, "day")} in this stage`}
          </span>
          <span title={cost.hint}>
            <Coins aria-hidden />
            {cost.text === "—" ? "No agent cost yet" : `${cost.text} so far`}
          </span>
          {pitchOf && (
            <Link href={`/pitches/${opp.id}`} className="pill plain" title="The landing page this idea would have, with the brief beside it">
              <Megaphone aria-hidden />
              Its pitch
            </Link>
          )}
          {opp.seeded && (
            <Pill tone="plain" icon={Sprout} title="Entered by hand from the spec (section 10)">
              Seed
            </Pill>
          )}
          {opp.scoutHarness && (
            <span className="faint" title="Who found it">
              Scouted by {opp.scoutHarness}
              {opp.scoutModel ? ` · ${opp.scoutModel}` : ""}
            </span>
          )}
          {opp.crossCheck === false && (
            <Pill tone="plain" title="Verify ran on the same harness as Scout (no other harness was available)">
              Same-harness check
            </Pill>
          )}
          {opp.crossCheck === true && (
            <Pill tone="good" title="Verified by a different harness than the one that scouted it">
              Cross-checked
            </Pill>
          )}
        </div>
        <Link href={`/opportunities/${opp.id}/chat`} className="btn" style={{ marginTop: 16 }}><MessageCircle aria-hidden />Ask about this idea</Link>
        <Stepper state={opp.state} stoppedAt={stoppedAt} />
      </header>

      <NextStep database={database} opp={opp} />

      <Tabs items={tabs} label="Opportunity sections" />

      {tab === "overview" && <OverviewTab opp={opp} transitions={transitions} />}
      {tab === "evidence" && <EvidenceTab sources={sources} opp={opp} minSources={s.evidence.minSources} maxAgeDays={s.evidence.maxAgeDays} />}
      {tab === "concept" && <ConceptTab database={database} opp={opp} />}
      {tab === "assets" && <AssetsTab database={database} opp={opp} />}
      {tab === "test" && <TestTab database={database} opp={opp} />}
      {tab === "runs" && <RunsTab runs={runs} />}
      {tab === "history" && <HistoryTab transitions={transitions} />}
    </div>
  );
}
