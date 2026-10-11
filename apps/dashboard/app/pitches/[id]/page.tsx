import type { Metadata } from "next";
import { previewSrc } from "../../../lib/preview";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ArrowUpRight, CircleCheck, CircleX, LoaderCircle, Lock, Megaphone, Quote, Sparkles, TriangleAlert } from "lucide-react";
import { and, desc, eq, getOpportunity, inArray, latestPitch, schema, sourcesFor, tasteFor, transitionsFor, type DB, type LandingInput } from "@oe/core";
import { cannotPitch, firstLookQueue } from "@oe/stages";
import { goDeeperAction, passAction, setTasteAction, writePitchAction } from "../../actions";
import { ActionButton, AutoRefresh, Elapsed, RelTime, TasteButtons } from "../../components/client";
import { EmptyState } from "../../components/ui";
import { db } from "../../../lib/db";
import { dateShort } from "../../../lib/format";
import { briefFor, type Brief } from "../../../lib/first-look";
import { momentum } from "../../../lib/momentum";
import { PreviewFrame } from "../../opportunities/[id]/m2-client";
import { Decide } from "../client";
import { PitchFilm } from "./film";
import { FullPicture } from "./full-picture";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const database = await db();
  const opp = getOpportunity(database, Number(id));
  const pitch = opp ? latestPitch(database, opp.id) : undefined;
  return { title: pitch ? `${(pitch.landing as { product_name?: string }).product_name ?? "Pitch"} · First look` : (opp?.title ?? "Pitch") };
}

const ACTIVE = ["queued", "running", "blocked_no_harness", "paused"];

function activeJob(database: DB, opportunityId: number, stages: string[]) {
  return database
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.opportunityId, opportunityId), inArray(schema.jobs.stage, stages), inArray(schema.jobs.status, ACTIVE)))
    .orderBy(desc(schema.jobs.id))
    .get();
}

function Tiles({ brief }: { brief: Brief }) {
  return (
    <div className="glance" role="list" aria-label="At a glance">
      {brief.tiles.map((t) => (
        <div key={t.label} className={`glance-tile ${t.tone ?? ""}`} role="listitem" title={t.title}>
          <span className="glance-label">{t.label}</span>
          <span className="glance-value">
            {t.value}
            {t.unit && <span className="unit">{t.unit}</span>}
          </span>
          <span className="glance-sub">{t.sub}</span>
        </div>
      ))}
    </div>
  );
}

export default async function FirstLookPage({ params }: Params) {
  const { id } = await params;
  const database = await db();
  const opp = getOpportunity(database, Number(id));
  if (!opp) notFound();
  const pitch = latestPitch(database, opp.id);
  const brief = briefFor(database, opp, pitch);
  const sources = sourcesFor(database, opp.id);
  const transitions = transitionsFor(database, opp.id);
  const queue = firstLookQueue(database);
  const at = queue.findIndex((i) => i.opp.id === opp.id);
  const href = (i: number | undefined) => (i != null && queue[i] ? `/pitches/${queue[i]!.opp.id}` : null);
  const prevHref = at > 0 ? href(at - 1) : null;
  const nextHref = at >= 0 ? href(at + 1) : href(0);
  const pitchJob = activeJob(database, opp.id, ["pitch"]);
  const videoJob = activeJob(database, opp.id, ["film_brief", "video", "video_edit"]);
  const laterJob = activeJob(database, opp.id, ["concept", "assets", "design"]);
  const landing = brief.landing as LandingInput | null;
  const product = landing?.product_name ?? opp.title;
  const status = brief.status;
  const decidable = (status === "verified" || status === "your_call" || status === "killed") && !pitch?.decision;
  const noPitchWhy = cannotPitch(database, opp);
  const lastT = transitions.at(-1);
  const taste = tasteFor(database, opp.id);
  const tasteAction = setTasteAction.bind(null, opp.id);

  let note: React.ReactNode = null;
  if (pitch?.decision === "interested") {
    note = (
      <div className="fl-note good">
        <CircleCheck aria-hidden />
        <div>
          <strong>You chose to go deeper</strong> <RelTime iso={pitch.decidedAt} />
          {pitch.decisionNote && <span className="muted">: {pitch.decisionNote}</span>}
          <div className="small muted" style={{ marginTop: 4 }}>
            {laterJob ? (
              <>
                {laterJob.stage === "concept" ? "Designing concepts from this pitch" : "Writing the test pages and kits"} {laterJob.status === "running" ? <>· <Elapsed since={laterJob.startedAt ?? laterJob.updatedAt} /></> : `· ${laterJob.status.replace(/_/g, " ")}`}{" "}
                <Link href={`/jobs/${laterJob.id}`} className="link">
                  Watch
                </Link>
              </>
            ) : (
              <>
                Its concepts, test pages and kits are on{" "}
                <Link href={`/opportunities/${opp.id}?tab=assets`} className="link">
                  its page
                </Link>
                .
              </>
            )}
          </div>
        </div>
      </div>
    );
  } else if (pitch?.decision === "passed") {
    note = (
      <div className="fl-note">
        <CircleX aria-hidden />
        <div>
          <strong>You passed</strong> <RelTime iso={pitch.decidedAt} />
          {pitch.decisionNote && <span className="muted">: {pitch.decisionNote}</span>}
          <div className="small muted" style={{ marginTop: 4 }}>
            Changed your mind? Revive it from{" "}
            <Link href={`/opportunities/${opp.id}`} className="link">
              its page
            </Link>
            .
          </div>
        </div>
      </div>
    );
  } else if (status === "final") {
    note = (
      <div className="fl-note crit">
        <Lock aria-hidden />
        <div>
          <strong>A rule killed it</strong>, so it can&apos;t go further.
          <div className="small muted" style={{ marginTop: 4 }}>
            {opp.killReason}
          </div>
        </div>
      </div>
    );
  } else if (status === "beyond") {
    note = (
      <div className="fl-note">
        <ArrowUpRight aria-hidden />
        <div>
          <strong>Past the first look.</strong>{" "}
          <Link href={`/opportunities/${opp.id}`} className="link">
            Its page
          </Link>{" "}
          shows what&apos;s next.
        </div>
      </div>
    );
  } else if (status === "unjudged") {
    note = (
      <div className="fl-note">
        <LoaderCircle className="spin" aria-hidden />
        <div>Verify is still judging it; its pitch is written right after.</div>
      </div>
    );
  }

  return (
    <div className="page wide first-look">
      {(pitchJob || videoJob || laterJob?.status === "running") && <AutoRefresh ms={3000} />}
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/pitches" transitionTypes={["nav-back"]}>Pitches</Link>
        <span aria-hidden>›</span>
        <span>{at >= 0 ? `${at + 1} of ${queue.length} waiting` : product}</span>
      </nav>

      <div className="fl-grid">
        <div className="fl-stage">
          {pitch ? (
            <PreviewFrame tall src={previewSrc("pitch-preview", pitch.id)} displayUrl="pitch preview · never published · forms are off" title={`Pitch page for ${product}`} />
          ) : (
            <div className="card fl-empty">
              {pitchJob ? (
                <EmptyState icon={LoaderCircle} title="Writing its pitch page">
                  {pitchJob.status === "running" ? <>On {pitchJob.currentHarness} · <Elapsed since={pitchJob.startedAt ?? pitchJob.updatedAt} />. </> : "Queued. "}
                  It appears here when it&apos;s done.{" "}
                  <Link href={`/jobs/${pitchJob.id}`} className="link">
                    Watch
                  </Link>
                </EmptyState>
              ) : (
                <EmptyState
                  icon={Megaphone}
                  title="No pitch page yet"
                  action={noPitchWhy ? undefined : <ActionButton action={writePitchAction.bind(null, opp.id)} className="btn primary" icon={<Sparkles aria-hidden />}>Write its pitch</ActionButton>}
                >
                  {noPitchWhy ? `It can't get one: ${noPitchWhy}.` : "A short run writes the landing page this idea would have, from its research. No web access."}
                </EmptyState>
              )}
            </div>
          )}
        </div>

        <aside className="fl-rail" aria-label="The brief">
          <header className="fl-head">
            <span className={`pill ${brief.chip.tone === "muted" ? "plain" : brief.chip.tone}`} title={brief.chip.title}>
              {brief.chip.label}
            </span>
            <h1 className="fl-product">{product}</h1>
            <p className="fl-tldr">{brief.digest?.tldr ?? opp.oneLiner}</p>
            <TasteButtons initial={taste} action={tasteAction} source="pitch" label="Your kind of idea?" />
          </header>

          {decidable && (
            <Decide
              status={status as "verified" | "your_call" | "killed"}
              product={product}
              goDeeper={goDeeperAction.bind(null, opp.id)}
              pass={passAction.bind(null, opp.id)}
              prevHref={prevHref}
              nextHref={nextHref}
              doneHref="/pitches"
              left={Math.max(1, queue.length - Math.max(0, at))}
              momentum={momentum(database)}
            />
          )}
          {note}
          {!decidable && nextHref && (
            <Link href={nextHref} className="btn block" transitionTypes={["nav-forward"]}>
              Next pitch waiting
              <ArrowRight aria-hidden />
            </Link>
          )}

          {pitch && <PitchFilm database={database} pitch={pitch} taste={<TasteButtons initial={taste} action={tasteAction} source="video" variant="compact" label="Rate the idea" />} />}

          <section className="fl-sec" aria-label="At a glance">
            <Tiles brief={brief} />
          </section>

          {brief.signals.length > 0 && (
            <section className="fl-sec">
              <h2 className="fl-h">Why people need it</h2>
              <ol className="signals">
                {brief.signals.map((s) => (
                  <li key={s.url + s.text}>
                    <span>{s.text}</span>
                    <a href={s.url} target="_blank" rel="noreferrer" className="src">
                      {s.host}
                      {s.date ? ` · ${dateShort(s.date)}` : ""}
                    </a>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {brief.quotes.length > 0 && (
            <section className="fl-sec">
              <h2 className="fl-h">In their words</h2>
              <div className="stack-sm">
                {brief.quotes.map((q) => (
                  <figure key={q.url + q.text} className="their-words">
                    <Quote aria-hidden />
                    <blockquote>{q.text}</blockquote>
                    <figcaption>
                      <a href={q.url} target="_blank" rel="noreferrer">
                        {q.host}
                      </a>
                      {q.date ? ` · ${dateShort(q.date)}` : ""}
                      {!q.verified && " · not verified"}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}

          {(brief.digest || str(opp.candidate?.why_now)) && (
            <section className="fl-sec two-up">
              <div>
                <h2 className="fl-h">Why now</h2>
                <p>{brief.digest?.why_now ?? str(opp.candidate?.why_now)}</p>
              </div>
              {brief.digest?.catch && (
                <div className="catch">
                  <h2 className="fl-h">
                    <TriangleAlert aria-hidden />
                    The catch
                  </h2>
                  <p>{brief.digest.catch}</p>
                </div>
              )}
            </section>
          )}

          <a href="#full" className="fl-more">
            The full picture
            <span className="faint">evidence, competition, Verify&apos;s review, risks</span>
          </a>
          {lastT && (
            <p className="faint xs">
              Last change <RelTime iso={lastT.createdAt} />: {lastT.reason.length > 140 ? `${lastT.reason.slice(0, 139)}…` : lastT.reason}
            </p>
          )}
        </aside>
      </div>

      <FullPicture opp={opp} pitch={pitch} brief={brief} sources={sources} transitions={transitions} canRewrite={!noPitchWhy && !pitchJob} />
    </div>
  );
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
