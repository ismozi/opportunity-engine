import Link from "next/link";
import { ArrowRight, ChevronRight, CircleHelp, Clock, Coins, Columns3, Gauge, Inbox, List, Megaphone, Play, Scale, ShieldCheck, Sprout, TriangleAlert, type LucideIcon } from "lucide-react";
import {
  PIPELINE_STATES,
  boardCards,
  conceptsFor,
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
import { ActionButton, AutoRefresh, Elapsed, RelTime } from "../components/client";
import { applyScoreBarToAll } from "../actions";
import { Card, EmptyState, Meter, PageHeader, Pill, ScoreBars, SectionHead, StatePill } from "../components/ui";
import { awaitsVerifyDecision } from "@oe/stages";
import { attentionItems, type AttentionItem } from "../../lib/attention";
import { db } from "../../lib/db";
import { costLabel, pct, plural } from "../../lib/format";
import { shortFamily } from "../../lib/family";
import { STATE_META, stageLabel, stateLabel } from "../../lib/meta";

export const metadata = { title: "Pipeline" };

const MAIN = ["DISCOVERED", "VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"] as const;
const LATER = PIPELINE_STATES.filter((s) => !(MAIN as readonly string[]).includes(s));
const EMPTY_HINT: Record<string, string> = {
  DISCOVERED: "Scout's new candidates land here while Verify checks them. Ones you revive wait here for your call.",
  VERIFIED: "Ideas that survive Verify. Look at their pitch, then go deeper to design concepts.",
  CONCEPTED: "Concepts wait here while their landing pages are written.",
  ASSETS_READY: "Landing pages waiting for your approval.",
  TESTING: "Live landing pages collecting signups.",
};
const ATTN_ICON: Record<AttentionItem["kind"], LucideIcon> = {
  approval: ShieldCheck,
  pitches: Megaphone,
  scorebar: Gauge,
  review: Scale,
  calibration: Gauge,
  operator: TriangleAlert,
  edge: TriangleAlert,
  blocked: Clock,
  failed: TriangleAlert,
  harness: TriangleAlert,
};

interface CardExtras {
  approval: boolean;
  /** Verify left it for you, or you revived it. */
  yourCall?: boolean;
  /** The live test with the most visitors, and how many tests are live. */
  test?: { visitors: number; signups: number; rate: number | null; goal: number; name: string; live: number };
}

function extrasFor(database: DB, cards: BoardCard[]): Map<number, CardExtras> {
  const pending = new Set(pendingApprovals(database).map((a) => a.opportunityId));
  const out = new Map<number, CardExtras>();
  for (const c of cards) {
    const extra: CardExtras = { approval: pending.has(c.opp.id), yourCall: c.opp.state === "DISCOVERED" && awaitsVerifyDecision(database, c.opp.id) };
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
      {(extra?.approval || extra?.yourCall || opp.seeded || opp.crossCheck === false || opp.state === "TESTING") && (
        <div className="flags">
          {extra?.yourCall && (
            <Pill tone="warn" icon={Scale} title="Waiting for your decision: open it to verify, re-run or kill">
              Your call
            </Pill>
          )}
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
          {opp.crossCheck === false && (
            <Pill tone="plain" title="Verify ran on the same harness as Scout, so there was no cross-model check">
              Same-harness check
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
    <section className="board-col" aria-label={m?.label ?? state}>
      <div className="board-col-head">
        <span className="state-dot" style={{ background: m?.color }} aria-hidden />
        <span className="name">{m?.label ?? state}</span>
        <span className="count">{cards.length}</span>
        <span className="help" data-tip={m?.desc} data-tip-pos="end" tabIndex={0} aria-label={m?.desc}>
          <CircleHelp size={14} aria-hidden />
        </span>
      </div>
      <div className="board-col-body">
        {cards.length === 0 ? <div className="board-empty">{EMPTY_HINT[state] ?? "Nothing here yet."}</div> : cards.map((c) => <OppCard key={c.opp.id} card={c} extra={extras.get(c.opp.id)} />)}
      </div>
    </section>
  );
}

function Board({ cards, extras }: { cards: BoardCard[]; extras: Map<number, CardExtras> }) {
  const byState = (s: string) => cards.filter((c) => c.opp.state === s).sort((a, b) => (b.opp.overallScore ?? 0) - (a.opp.overallScore ?? 0));
  const laterWithCards = LATER.filter((s) => byState(s).length > 0);
  const laterEmpty = LATER.filter((s) => byState(s).length === 0);
  const archived = cards.filter((c) => c.opp.state === "KILLED" || c.opp.state === "PARKED").sort((a, b) => Date.parse(b.opp.stateChangedAt) - Date.parse(a.opp.stateChangedAt));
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
      )}
    </>
  );
}

function TableView({ cards, extras }: { cards: BoardCard[]; extras: Map<number, CardExtras> }) {
  const order = [...PIPELINE_STATES, "PARKED", "KILLED"] as string[];
  const rows = [...cards].sort((a, b) => order.indexOf(a.opp.state) - order.indexOf(b.opp.state) || (b.opp.overallScore ?? 0) - (a.opp.overallScore ?? 0));
  return (
    <div className="card">
      <div className="table-wrap">
        <table className="table hover">
          <thead>
            <tr>
              <th>Opportunity</th>
              <th>Stage</th>
              <th>Score</th>
              <th className="num">In stage</th>
              <th className="num">Cost</th>
              <th>Last change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const cost = costLabel(c.cost);
              const extra = extras.get(c.opp.id);
              return (
                <tr key={c.opp.id}>
                  <td style={{ maxWidth: 520 }}>
                    <Link href={`/opportunities/${c.opp.id}`} className="row-link">
                      {c.opp.title}
                    </Link>
                    <div className="faint xs truncate">{shortFamily(c.opp.mechanismFamily)}</div>
                  </td>
                  <td>
                    <div className="row">
                      <StatePill state={c.opp.state} />
                      {extra?.approval && (
                        <Pill tone="warn" icon={ShieldCheck}>
                          Approval
                        </Pill>
                      )}
                    </div>
                  </td>
                  <td>
                    <ScoreBars score={c.opp.overallScore} />
                  </td>
                  <td className="num">{c.daysInStage}d</td>
                  <td className="num" title={cost.hint}>
                    {cost.text}
                  </td>
                  <td className="faint nowrap">
                    <RelTime iso={c.opp.stateChangedAt} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const database = await db();
  const s = getSettings(database);
  const cards = boardCards(database);
  const extras = extrasFor(database, cards);
  const attention = attentionItems(database, s);
  const active = listJobs(database, { statuses: ["running", "queued", "paused"] });
  const titles = new Map(listOpportunities(database).map((o) => [o.id, o.title]));
  const count = (st: string) => cards.filter((c) => c.opp.state === st).length;
  const inTest = cards.filter((c) => ["CONCEPTED", "ASSETS_READY", "TESTING"].includes(c.opp.state)).length;
  const isTable = view === "table";

  return (
    <div className="page wide">
      <AutoRefresh ms={4000} />
      <PageHeader
        title="Pipeline"
        description={
          cards.length === 0
            ? "Every opportunity moves left to right: discovered, verified, concepts, landing page, test — with your approval before anything goes public."
            : `${plural(cards.length, "opportunity", "opportunities")} · ${count("VERIFIED")} verified · ${inTest} in testing · ${count("KILLED")} killed`
        }
        actions={
          cards.length > 0 && (
            <div className="segmented" role="group" aria-label="View">
              <Link href="/pipeline" aria-current={!isTable ? "page" : undefined}>
                <Columns3 aria-hidden />
                Board
              </Link>
              <Link href="/pipeline?view=table" aria-current={isTable ? "page" : undefined}>
                <List aria-hidden />
                Table
              </Link>
            </div>
          )
        }
      />

      {attention.length > 0 && (
        <section style={{ marginBottom: 28 }}>
          <SectionHead title="Needs you" hint={plural(attention.length, "item")} />
          <div className="attention">
            {attention.map((a) => {
              const Icon = ATTN_ICON[a.kind];
              return (
                <div key={a.id} className="attn">
                  <span className={`attn-icon ${a.tone}`}>
                    <Icon aria-hidden />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="attn-title">{a.title}</div>
                    <div className="attn-desc clamp-2">{a.desc}</div>
                  </div>
                  {a.kind === "scorebar" ? (
                    <ActionButton
                      action={applyScoreBarToAll}
                      className="btn sm primary"
                      confirm={{
                        title: "Apply the score bar?",
                        body: (
                          <>
                            <p>Each one is decided from the scores Verify already gave. Kills can be revived from the opportunity page.</p>
                            <ul style={{ marginTop: 8, paddingLeft: 18 }}>
                              {a.lines?.map((l) => (
                                <li key={l}>{l}</li>
                              ))}
                            </ul>
                          </>
                        ),
                        confirmLabel: "Apply the bar",
                      }}
                    >
                      {a.action}
                    </ActionButton>
                  ) : (
                    <Link href={a.href} className={`btn sm ${a.kind === "approval" || a.kind === "review" || a.kind === "pitches" ? "primary" : ""}`}>
                      {a.action}
                      <ArrowRight aria-hidden />
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {active.length > 0 && (
        <section style={{ marginBottom: 28 }}>
          <Card title="Running now" hint={plural(active.length, "job")} bodyClassName="">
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
          </Card>
        </section>
      )}

      {cards.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Inbox}
            title="No opportunities yet"
            action={
              <span className="faint small">
                Use <strong>Run scout</strong> in the sidebar, or <code>pnpm db:seed</code> to add the example from the spec.
              </span>
            }
          >
            Scout researches candidates on the web; Verify then tries to kill each one with dated evidence. Survivors show up here.
          </EmptyState>
        </div>
      ) : isTable ? (
        <TableView cards={cards} extras={extras} />
      ) : (
        <Board cards={cards} extras={extras} />
      )}

      {cards.length > 0 && attention.length === 0 && active.length === 0 && count("VERIFIED") > 0 && !isTable && (
        <p className="faint small" style={{ marginTop: 20, display: "flex", gap: 6, alignItems: "center" }}>
          <Play size={13} aria-hidden /> Next: validate an idea in Reels to make its page and continue to Concept.
        </p>
      )}
    </div>
  );
}
