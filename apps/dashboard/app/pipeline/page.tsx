import Link from "next/link";
import { ArrowRight, ChevronRight, CircleHelp, Clock, Coins, Inbox, Megaphone, Play, ShieldCheck, Sprout, TriangleAlert, type LucideIcon } from "lucide-react";
import {
  PIPELINE_STATES,
  boardCards,
  conceptsFor,
  everVerified,
  familyLabel,
  getSettings,
  listJobs,
  listOpportunities,
  pendingApprovals,
  testStats,
  testsFor,
  type BoardCard,
  type DB,
} from "@oe/core";
import { AutoRefresh, DismissibleItem, Elapsed, Fold } from "../components/client";
import { dismissAttentionAction } from "../actions";
import { EmptyState, Meter, PageHeader, Pill, ScoreBars } from "../components/ui";
import { attentionItems, type AttentionItem } from "../../lib/attention";
import { db } from "../../lib/db";
import { costLabel, pct, plural } from "../../lib/format";
import { shortFamily } from "../../lib/family";
import { STATE_META, stageLabel, stateLabel } from "../../lib/meta";

export const metadata = { title: "Pipeline" };

/**
 * Scout researches and verifies in one job, so an idea joins the pipeline once its research passes (VERIFIED).
 * DISCOVERED holds only older research and revived ideas: they live on the Ideas page, not here.
 */
const MAIN = ["VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"] as const;
const LATER = PIPELINE_STATES.filter((s) => s !== "DISCOVERED" && !(MAIN as readonly string[]).includes(s));
const EMPTY_HINT: Record<string, string> = {
  VERIFIED: "Ideas whose research passed. Watch their films in Reels and validate one to make its page.",
  CONCEPTED: "Concepts wait here while their landing pages are written.",
  ASSETS_READY: "Landing pages waiting for your approval.",
  TESTING: "Live landing pages collecting signups.",
};
const ATTN_ICON: Record<AttentionItem["kind"], LucideIcon> = {
  approval: ShieldCheck,
  pitches: Megaphone,
  operator: TriangleAlert,
  edge: TriangleAlert,
  blocked: Clock,
  failed: TriangleAlert,
  harness: TriangleAlert,
};

interface CardExtras {
  approval: boolean;
  /** The live test with the most visitors, and how many tests are live. */
  test?: { visitors: number; signups: number; rate: number | null; goal: number; name: string; live: number };
}

function extrasFor(database: DB, cards: BoardCard[]): Map<number, CardExtras> {
  const pending = new Set(pendingApprovals(database).map((a) => a.opportunityId));
  const out = new Map<number, CardExtras>();
  for (const c of cards) {
    const extra: CardExtras = { approval: pending.has(c.opp.id) };
    if (c.opp.state === "TESTING") {
      const live = testsFor(database, c.opp.id)
        .filter((t) => t.status === "live")
        .map((t) => ({ t, st: testStats(database, t.id) }))
        .sort((a, b) => b.st.visitors - a.st.visitors);
      const lead = live[0];
      if (lead) {
        const names = new Map(conceptsFor(database, c.opp.id).map((x) => [x.id, x.name]));
        extra.test = {
          visitors: lead.st.visitors,
          signups: lead.st.signups,
          rate: lead.st.signupRate,
          goal: Number((lead.t.plan as { min_visitors?: number }).min_visitors ?? 100),
          name: names.get(lead.t.conceptId) ?? lead.t.projectName,
          live: live.length,
        };
      }
    }
    out.set(c.opp.id, extra);
  }
  return out;
}

function OppCard({ card, extra }: { card: BoardCard; extra?: CardExtras }) {
  const { opp } = card;
  const cost = costLabel(card.cost);
  return (
    <Link href={`/opportunities/${opp.id}`} className="opp-card">
      <div className="family">
        <span className="truncate" title={familyLabel(opp.mechanismFamily)}>
          {shortFamily(opp.mechanismFamily)}
        </span>
      </div>
      <div className="title clamp-2">{opp.title}</div>
      <div className="one-liner clamp-2">{opp.oneLiner}</div>
      {extra?.test && (
        <>
        {extra.test.live > 1 && <div className="faint xs">Leading: {extra.test.name}</div>}
        <div className="test-strip" title={`${extra.test.name}: ${extra.test.visitors} of the planned ${extra.test.goal} visitors`}>
          <div>
            <b>{extra.test.visitors}</b>
            <span>visitors</span>
          </div>
          <div>
            <b>{extra.test.signups}</b>
            <span>signups</span>
          </div>
          <div>
            <b>{pct(extra.test.rate)}</b>
            <span>rate</span>
          </div>
          <Meter kind="goal" value={extra.test.visitors} max={extra.test.goal} label="Visitors against the planned sample" />
        </div>
        </>
      )}
      {(extra?.approval || opp.seeded || opp.state === "TESTING") && (
        <div className="flags">
          {extra?.approval && (
            <Pill tone="warn" icon={ShieldCheck}>
              Approval waiting
            </Pill>
          )}
          {opp.state === "TESTING" && (
            <span className="pill good">
              <span className="dot live" aria-hidden />
              {extra?.test && extra.test.live > 1 ? `${extra.test.live} tests live` : "Live"}
            </span>
          )}
          {opp.seeded && (
            <Pill tone="plain" icon={Sprout} title="Entered by hand from the spec (section 10), not scouted">
              Seed
            </Pill>
          )}
        </div>
      )}
      {opp.state === "KILLED" && opp.killReason && <div className="kill-reason clamp-2">{opp.killReason}</div>}
      <div className="meta">
        <ScoreBars score={opp.overallScore} />
        <span title="Days in this stage">
          <Clock aria-hidden />
          {card.daysInStage === 0 ? "today" : `${card.daysInStage}d`}
        </span>
        <span title={cost.hint}>
          <Coins aria-hidden />
          {cost.text}
        </span>
      </div>
    </Link>
  );
}

function Column({ state, cards, extras }: { state: string; cards: BoardCard[]; extras: Map<number, CardExtras> }) {
  const m = STATE_META[state];
  return (
    <Fold
      id={`pipeline-col-${state}`}
      className="board-col"
      headClassName="board-col-head"
      bodyClassName="board-col-body"
      label={m?.label ?? state}
      head={
        <>
          <span className="state-dot" style={{ background: m?.color }} aria-hidden />
          <span className="name">{m?.label ?? state}</span>
          <span className="count">{cards.length}</span>
        </>
      }
      extra={
        <span className="help" data-tip={m?.desc} data-tip-pos="end" tabIndex={0} aria-label={m?.desc}>
          <CircleHelp size={14} aria-hidden />
        </span>
      }
    >
      {cards.length === 0 ? <div className="board-empty">{EMPTY_HINT[state] ?? "Nothing here yet."}</div> : cards.map((c) => <OppCard key={c.opp.id} card={c} extra={extras.get(c.opp.id)} />)}
    </Fold>
  );
}

function Board({ cards, archived, extras }: { cards: BoardCard[]; archived: BoardCard[]; extras: Map<number, CardExtras> }) {
  const byState = (s: string) => cards.filter((c) => c.opp.state === s).sort((a, b) => (b.opp.overallScore ?? 0) - (a.opp.overallScore ?? 0));
  const laterWithCards = LATER.filter((s) => byState(s).length > 0);
  const laterEmpty = LATER.filter((s) => byState(s).length === 0);
  return (
    <>
      <div className="board">
        {[...MAIN, ...laterWithCards].map((s) => (
          <Column key={s} state={s} cards={byState(s)} extras={extras} />
        ))}
      </div>
      {laterEmpty.length > 0 && (
        <div className="board-later" aria-label="Later stages">
          <span>Later stages, nothing there yet:</span>
          {laterEmpty.map((s) => (
            <span key={s} title={STATE_META[s]?.desc}>
              <span className="state-dot" style={{ background: STATE_META[s]?.color, opacity: 0.55 }} aria-hidden />
              {stateLabel(s)}
            </span>
          ))}
        </div>
      )}
      {archived.length > 0 && (
        <ArchiveFold archived={archived} extras={extras} />
      )}
    </>
  );
}

/** Verified ideas that were killed or parked later; closed until you open it (remembered like the other folds). */
function ArchiveFold({ archived, extras }: { archived: BoardCard[]; extras: Map<number, CardExtras> }) {
  return (
    <details className="archive">
      <summary>
        <ChevronRight size={16} aria-hidden />
        Killed and parked
        <span className="faint">{archived.length}</span>
      </summary>
      <div className="archive-grid">
        {archived.map((c) => (
          <OppCard key={c.opp.id} card={c} extra={extras.get(c.opp.id)} />
        ))}
      </div>
    </details>
  );
}

export default async function PipelinePage() {
  const database = await db();
  const s = getSettings(database);
  const verified = everVerified(database);
  const all = boardCards(database);
  // Only verified ideas are in the pipeline: unresearched or older unverified ones live on the Ideas page.
  const cards = all.filter((c) => c.opp.state !== "DISCOVERED" && c.opp.state !== "KILLED" && c.opp.state !== "PARKED");
  const archived = all
    .filter((c) => (c.opp.state === "KILLED" || c.opp.state === "PARKED") && verified.has(c.opp.id))
    .sort((a, b) => Date.parse(b.opp.stateChangedAt) - Date.parse(a.opp.stateChangedAt));
  const extras = extrasFor(database, [...cards, ...archived]);
  const attention = attentionItems(database, s);
  const active = listJobs(database, { statuses: ["running", "queued", "paused"] }).filter((j) => j.stage !== "verify");
  const titles = new Map(listOpportunities(database).map((o) => [o.id, o.title]));
  const count = (st: string) => cards.filter((c) => c.opp.state === st).length;
  const inTest = cards.filter((c) => ["CONCEPTED", "ASSETS_READY", "TESTING"].includes(c.opp.state)).length;
  const empty = cards.length === 0 && archived.length === 0;

  return (
    <div className="page wide">
      <AutoRefresh ms={4000} />
      <PageHeader
        title="Pipeline"
        description={
          empty
            ? "Ideas join once Scout's research passes, then move left to right: verified, concepts, landing page, test — with your approval before anything goes public."
            : `${count("VERIFIED")} verified · ${inTest} in testing${archived.length ? ` · ${archived.length} killed or parked` : ""}`
        }
      />

      {active.length > 0 && (
        <Fold
          id="pipeline-running"
          className="fold pipeline-section"
          head={
            <>
              <h2 className="section-title">Running now</h2>
              <span className="hint">{plural(active.length, "job")}</span>
            </>
          }
        >
          <div className="card">
            {active.map((j) => (
              <Link key={j.id} href={`/jobs/${j.id}`} className="running-item">
                <span className={`dot ${j.status === "running" ? "running" : "hollow"}`} aria-hidden />
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 500 }}>{stageLabel(j.stage)}</span>
                  {j.opportunityId && <span className="faint"> · {titles.get(j.opportunityId) ?? `#${j.opportunityId}`}</span>}
                  <div className="faint xs">
                    {j.status === "running" ? `on ${j.currentHarness ?? "a harness"}` : j.status === "paused" ? "paused by the kill switch" : "queued"}
                    {j.attempts > 1 ? ` · attempt ${j.attempts}` : ""}
                  </div>
                </div>
                <span className="faint xs">{j.status === "running" ? <Elapsed since={j.startedAt ?? j.updatedAt} /> : null}</span>
                <span className="btn xs">
                  Watch
                  <ArrowRight aria-hidden />
                </span>
              </Link>
            ))}
          </div>
        </Fold>
      )}

      {attention.length > 0 && (
        <Fold
          id="pipeline-attention"
          className="fold pipeline-section"
          head={
            <>
              <h2 className="section-title">Needs you</h2>
              <span className="hint">{plural(attention.length, "item")}</span>
            </>
          }
        >
          <div className="attention">
            {attention.map((a) => {
              const Icon = ATTN_ICON[a.kind];
              return (
                <DismissibleItem key={a.id} title={a.title} dismiss={dismissAttentionAction.bind(null, a.id)}>
                  <span className={`attn-icon ${a.tone}`}>
                    <Icon aria-hidden />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="attn-title">{a.title}</div>
                    <div className="attn-desc clamp-2">{a.desc}</div>
                  </div>
                  <Link href={a.href} className={`btn sm ${a.kind === "approval" || a.kind === "pitches" ? "primary" : ""}`}>
                    {a.action}
                    <ArrowRight aria-hidden />
                  </Link>
                </DismissibleItem>
              );
            })}
          </div>
        </Fold>
      )}

      {empty ? (
        <div className="card">
          <EmptyState
            icon={Inbox}
            title="Nothing verified yet"
            action={
              <span className="faint small">
                Use <strong>Run scout</strong> in the sidebar, or <code>pnpm db:seed</code> to add the example from the spec.
              </span>
            }
          >
            Scout discovers ideas and checks their sources and competition in one job. Ideas whose research passes join the pipeline here, and get films for your review in Reels.
          </EmptyState>
        </div>
      ) : (
        <Board cards={cards} archived={archived} extras={extras} />
      )}

      {cards.length > 0 && attention.length === 0 && active.length === 0 && count("VERIFIED") > 0 && (
        <p className="faint small" style={{ marginTop: 20, display: "flex", gap: 6, alignItems: "center" }}>
          <Play size={13} aria-hidden /> Next: validate an idea in Reels to make its page and continue to Concept.
        </p>
      )}
    </div>
  );
}
