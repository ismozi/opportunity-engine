import type { Metadata } from "next";
import { previewSrc } from "../../lib/preview";
import Link from "next/link";
import { ArrowRight, ChevronRight, Clapperboard, History, LoaderCircle, Megaphone, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";
import { currentPitches, getOpportunity, inArray, listJobs, schema, tasteFor, type DB, type Opportunity, type Pitch, type PitchDigest } from "@oe/core";
import { firstLookQueue, pitchBacklog, videoBacklog } from "@oe/stages";
import { makeBacklogVideosAction, writeBacklogPitchesAction } from "../actions";
import { ActionButton, AutoRefresh, Elapsed, RelTime } from "../components/client";
import { EmptyState, PageHeader, SectionHead } from "../components/ui";
import { db } from "../../lib/db";
import { verdictChip } from "../../lib/first-look";
import { momentum } from "../../lib/momentum";
import { AllCaughtUp, LiveThumb } from "./client";

export const metadata: Metadata = { title: "Pitches" };

function PitchCard({ database, opp, pitch, small }: { database: DB; opp: Opportunity; pitch: Pitch; small?: boolean }) {
  const chip = verdictChip(database, opp);
  const product = (pitch.landing as { product_name?: string }).product_name ?? opp.title;
  const digest = pitch.digest as unknown as PitchDigest;
  const decided = pitch.decision === "interested" ? "You went deeper" : pitch.decision === "passed" ? "You passed" : null;
  const taste = tasteFor(database, opp.id);
  return (
    <li>
      <Link href={`/pitches/${opp.id}`} className={`pitch-card${small ? " small" : ""}`} transitionTypes={["nav-forward"]}>
        <LiveThumb src={previewSrc("pitch-preview", pitch.id)} title={`Pitch page for ${product}`} />
        <span className="pc-body">
          <span className="pc-top">
            <span className={`pill ${chip.tone === "muted" ? "plain" : chip.tone}`}>{decided ?? chip.label}</span>
            {taste && (
              <span className={`pill plain taste-mark taste-${taste}`} title={taste === "like" ? "You liked this kind of idea" : "You disliked this kind of idea"}>
                {taste === "like" ? <ThumbsUp aria-hidden /> : <ThumbsDown aria-hidden />}
                {taste === "like" ? "Liked" : "Disliked"}
              </span>
            )}
            <span className="faint xs">
              <RelTime iso={pitch.decidedAt ?? pitch.createdAt} />
            </span>
          </span>
          <strong className="pc-name">{product}</strong>
          {!small && <span className="pc-tldr">{digest.tldr}</span>}
        </span>
      </Link>
    </li>
  );
}

export default async function PitchesPage({ searchParams }: { searchParams: Promise<{ cleared?: string }> }) {
  const { cleared } = await searchParams;
  const database = await db();
  const queue = firstLookQueue(database);
  const waiting = new Set(queue.map((i) => i.opp.id));
  const writing = listJobs(database, { statuses: ["queued", "running", "blocked_no_harness", "paused"] }).filter((j) => j.stage === "pitch");
  const backlog = pitchBacklog(database);
  const unfilmed = videoBacklog(database).length;
  const looked = [...currentPitches(database).values()]
    .filter((p) => !waiting.has(p.opportunityId))
    .sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt))
    .map((p) => ({ pitch: p, opp: getOpportunity(database, p.opportunityId)! }))
    .filter((x) => x.opp);
  const writingOpps = writing.length
    ? new Map(database.select().from(schema.opportunities).where(inArray(schema.opportunities.id, writing.map((j) => j.opportunityId ?? -1))).all().map((o) => [o.id, o]))
    : new Map<number, Opportunity>();
  const nothing = queue.length === 0 && writing.length === 0 && looked.length === 0;

  return (
    <div className="page">
      {writing.length > 0 && <AutoRefresh ms={4000} />}
      <PageHeader
        title="Pitches"
        description="Every idea Verify judged, as the landing page it would have. Look first; open the research only when a page grabs you."
        actions={
          queue.length > 0 ? (
            <Link href={`/pitches/${queue[0]!.opp.id}`} className="btn primary" transitionTypes={["nav-forward"]}>
              Start your first look
              <ArrowRight aria-hidden />
            </Link>
          ) : undefined
        }
      />

      {nothing && backlog.length === 0 && (
        <div className="card">
          <EmptyState
            icon={Megaphone}
            title="No pitches yet"
            action={
              <Link href="/" className="btn">
                Open the pipeline
              </Link>
            }
          >
            Run Scout from the sidebar. Each idea Verify judges gets its landing page here, for your first look.
          </EmptyState>
        </div>
      )}

      {queue.length === 0 && looked.length > 0 && <AllCaughtUp momentum={momentum(database)} celebrate={cleared === "1"} writing={writing.length} />}

      {backlog.length > 0 && (
        <div className="callout info backlog" style={{ marginBottom: 28 }}>
          <History aria-hidden />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="callout-title">
              {backlog.length === 1 ? "1 idea was" : `${backlog.length} ideas were`} judged without a pitch page
            </div>
            <p className="small">Judged before pitches existed, or while they were off. Each gets one short run with no web access; Verify&apos;s kills are included so your eyes get the last word.</p>
            <ul className="backlog-list">
              {backlog.slice(0, 8).map((o) => (
                <li key={o.id}>
                  <Link href={`/pitches/${o.id}`}>{o.title}</Link>
                  <span className="faint"> · {verdictChip(database, o).label}</span>
                </li>
              ))}
              {backlog.length > 8 && <li className="faint">and {backlog.length - 8} more</li>}
            </ul>
          </div>
          <ActionButton
            action={writeBacklogPitchesAction}
            className="btn primary"
            icon={<Sparkles aria-hidden />}
            confirm={{
              title: `Write ${backlog.length} pitch page${backlog.length === 1 ? "" : "s"}?`,
              body: `${backlog.length} short agent run${backlog.length === 1 ? "" : "s"} on your harnesses (uses quota; no web access). Nothing is published: they are for your eyes.`,
              confirmLabel: "Write them",
            }}
          >
            Write {backlog.length === 1 ? "it" : `all ${backlog.length}`}
          </ActionButton>
        </div>
      )}

      {unfilmed > 0 && (
        <div className="callout backlog" style={{ marginBottom: 28 }}>
          <Clapperboard aria-hidden />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="callout-title">{unfilmed === 1 ? "1 pitch has" : `${unfilmed} pitches have`} no video yet</div>
            <p className="small">New pitches get a short vertical film automatically. These came before, or while videos were off. You can also make one from a pitch&apos;s page.</p>
          </div>
          <ActionButton
            action={makeBacklogVideosAction}
            className="btn"
            icon={<Clapperboard aria-hidden />}
            confirm={{
              title: `Make ${unfilmed} video${unfilmed === 1 ? "" : "s"}?`,
              body: `${unfilmed} agent run${unfilmed === 1 ? "" : "s"} on your harnesses (uses quota; no web access), then about a minute of local rendering each. Nothing is published.`,
              confirmLabel: "Make them",
            }}
          >
            Make {unfilmed === 1 ? "it" : `all ${unfilmed}`}
          </ActionButton>
        </div>
      )}

      {queue.length > 0 && (
        <section style={{ marginBottom: 32 }}>
          <SectionHead title="Waiting for your first look" hint={`${queue.length} · Verify's survivors first, then its kills`} />
          <ul className="pitch-grid">
            {queue.map((i) => (
              <PitchCard key={i.opp.id} database={database} opp={i.opp} pitch={i.pitch} />
            ))}
          </ul>
        </section>
      )}

      {writing.length > 0 && (
        <section style={{ marginBottom: 32 }}>
          <SectionHead title="Being written" hint={`${writing.length}`} />
          <ul className="writing-list">
            {writing.map((j) => (
              <li key={j.id}>
                <LoaderCircle className={j.status === "running" ? "spin" : ""} aria-hidden />
                <span className="truncate">{writingOpps.get(j.opportunityId ?? -1)?.title ?? `Job #${j.id}`}</span>
                <span className="faint xs">{j.status === "running" ? <>on {j.currentHarness} · <Elapsed since={j.startedAt ?? j.updatedAt} /></> : j.status === "queued" ? "queued" : (j.blockedReason ?? j.status.replace(/_/g, " "))}</span>
                <Link href={`/jobs/${j.id}`} className="btn ghost sm">
                  Watch
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {looked.length > 0 && (
        <details className="archive" open={queue.length === 0 && writing.length === 0}>
          <summary>
            <ChevronRight size={16} aria-hidden />
            Looked at
            <span className="faint">{looked.length} · decided, or past the first look</span>
          </summary>
          <ul className="pitch-grid small" style={{ marginTop: 14 }}>
            {looked.map(({ opp, pitch }) => (
              <PitchCard key={opp.id} database={database} opp={opp} pitch={pitch} small />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
