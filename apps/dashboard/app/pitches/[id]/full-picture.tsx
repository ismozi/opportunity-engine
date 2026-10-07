/** The research behind a pitch, one collapsed section per question, each with its answer in one line. */
import Link from "next/link";
import { ArrowRight, BookOpen, ChevronRight, CircleCheck, CircleDashed, CircleX, Coins, Compass, FileSearch, Gauge, Palette, Scale, ShieldAlert, Users } from "lucide-react";
import { DIRECTIONS, type LandingInput, type Opportunity, type PageLanding, type Pitch, type Source, type Transition } from "@oe/core";
import { ActionButton, RelTime } from "../../components/client";
import { OutLink, Pill } from "../../components/ui";
import { familyLabel } from "@oe/core";
import { dateShort } from "../../../lib/format";
import type { Brief } from "../../../lib/first-look";
import { shapeRows } from "../../../lib/prize";
import { writePitchAction } from "../../actions";
import { CompetitionTable, ConstraintsCard, ScoresCard, Verdict, competitionOf, lensLabel } from "../../opportunities/[id]/tabs";

type Json = Record<string, unknown>;
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const firstSentence = (t: string, max = 140) => {
  const s = /^.*?[.!?](?=\s|$)/.exec(t.trim())?.[0] ?? t.trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};
const host = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").split("/")[0] ?? url;

function Section({ id, icon: Icon, title, gist, children, open }: { id: string; icon: typeof BookOpen; title: string; gist: React.ReactNode; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="fp" id={id} open={open}>
      <summary>
        <span className="fp-icon">
          <Icon aria-hidden />
        </span>
        <span className="fp-title">{title}</span>
        <span className="fp-gist">{gist}</span>
        <ChevronRight className="fp-chev" aria-hidden />
      </summary>
      <div className="fp-body">{children}</div>
    </details>
  );
}

function Rows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="dl">
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function SourceItem({ s }: { s: Source }) {
  const date = s.agentPublishedAt ?? s.claimedPublishedAt;
  const quote = s.agentQuote ?? s.quote;
  return (
    <li className="fp-source">
      <span className={`fp-mark ${s.verified ? "good" : s.verified === false ? "crit" : "muted"}`} title={s.verified ? "Counted as evidence" : s.verified === false ? `Not counted${s.verifiedReason ? `: ${s.verifiedReason}` : ""}` : "Not checked"}>
        {s.verified ? <CircleCheck aria-label="counted" /> : s.verified === false ? <CircleX aria-label="not counted" /> : <CircleDashed aria-label="not checked" />}
      </span>
      <div style={{ minWidth: 0 }}>
        <OutLink href={s.url}>{s.title || host(s.url)}</OutLink>
        <div className="faint xs">
          {host(s.url)} · {date ? dateShort(date) : "date unknown"} · {s.kind}
        </div>
        <p className="small" style={{ marginTop: 4 }}>
          {s.claim}
        </p>
        {quote && <blockquote className="fp-quote">“{quote}”</blockquote>}
      </div>
    </li>
  );
}

export function FullPicture({ opp, pitch, brief, sources, transitions, canRewrite }: { opp: Opportunity; pitch: Pitch | undefined; brief: Brief; sources: Source[]; transitions: Transition[]; canRewrite: boolean }) {
  const c = (opp.candidate ?? {}) as Json;
  const v = (opp.verification ?? null) as Json | null;
  const machine = (c.machine ?? {}) as Json;
  const competition = competitionOf(opp);
  const counted = sources.filter((s) => s.verified).length;
  const demand = sources.filter((s) => s.kind === "demand").length;
  const idea = (
    [
      ["The wedge", str(c.wedge)],
      ["Starts from", lensLabel(c.lens)],
      ["The mechanism", str(c.mechanism)],
      ["Why now", str(c.why_now)],
      ["First principle", str(c.first_principle)],
      ["First step this week", str(c.first_step_this_week)],
      ["Scout's own verdict", str(c.honest_verdict)],
    ] as Array<[string, string]>
  ).filter(([, x]) => x);
  const money = (
    [
      ["Radar", str(machine.radar)],
      ["Engine", str(machine.engine)],
      ["Front door", str(machine.front_door)],
      ["Monetization", str(machine.monetization)],
      ...shapeRows(c),
    ] as Array<[string, string]>
  ).filter(([, x]) => x);
  const customers = arr<Json>(c.customers_self_identify);
  const targets = arr<Json>(c.live_targets);
  const risks = arr<string>(c.risks);
  const failure = arr<string>(c.failure_modes);
  const guardrails = arr<string>(c.guardrails);
  const tile = (label: string) => brief.tiles.find((t) => t.label === label);
  const landing = (pitch?.landing ?? null) as LandingInput | null;
  const design = landing?.design ?? null;
  // Agent-written pages carry their design reasoning in `brief`; template pitches in `design.brief`.
  const pageBrief = pitch?.site ? (pitch.landing as unknown as PageLanding).brief : null;
  const designBrief = pageBrief ?? design?.brief ?? null;

  return (
    <section className="full-picture" id="full" aria-labelledby="full-title">
      <div className="section-head">
        <h2 className="section-title" id="full-title">
          The full picture
        </h2>
        <span className="hint">The research behind the page, one question at a time. Open what you want to check.</span>
        <span className="actions">
          <Link href={`/opportunities/${opp.id}`} className="btn sm">
            Opportunity page
            <ArrowRight aria-hidden />
          </Link>
        </span>
      </div>

      <Section id="idea" icon={Compass} title="The idea" gist={familyLabel(opp.mechanismFamily)}>
        <p className="small" style={{ marginBottom: 12 }}>
          <strong>{opp.title}.</strong> <span className="muted">{opp.oneLiner}</span>
        </p>
        {idea.length ? <Rows rows={idea} /> : <p className="faint small">{opp.seeded ? "Entered by hand from the spec: only the one-liner and the competition." : "Scout left no notes."}</p>}
      </Section>

      <Section
        id="evidence"
        icon={FileSearch}
        title="Evidence"
        gist={`${counted} of ${sources.length} source${sources.length === 1 ? "" : "s"} counted · ${demand} of people asking, ${sources.length - demand} trigger${sources.length - demand === 1 ? "" : "s"}`}
      >
        <ul className="fp-sources">
          {[...sources]
            .sort((a, b) => Number(!!b.verified) - Number(!!a.verified) || (b.agentPublishedAt ?? b.claimedPublishedAt ?? "").localeCompare(a.agentPublishedAt ?? a.claimedPublishedAt ?? ""))
            .map((s) => (
              <SourceItem key={s.id} s={s} />
            ))}
        </ul>
      </Section>

      <Section id="competition" icon={Users} title="What already exists" gist={str(v?.competition_verdict) ? firstSentence(str(v?.competition_verdict)) : `${competition.length} found`}>
        <CompetitionTable competition={competition} />
      </Section>

      <Section id="review" icon={Scale} title="Verify's review" gist={brief.chip.label}>
        {v ? <Verdict v={v} opp={opp} transitions={transitions} /> : <p className="faint small">{opp.seeded ? "Entered by hand: not reviewed." : "Not reviewed yet."}</p>}
      </Section>

      <Section id="scores" icon={Gauge} title="Scores and constraints" gist={`${tile("Score")?.value ?? "—"} overall · constraints ${tile("Constraints")?.value ?? "—"} ${tile("Constraints")?.sub ?? ""}`}>
        <div className="grid-2">
          <ScoresCard opp={opp} />
          <ConstraintsCard opp={opp} />
        </div>
      </Section>

      <Section id="customers" icon={Coins} title="Customers and money" gist={str(machine.monetization) ? firstSentence(str(machine.monetization)) : `${customers.length} channel${customers.length === 1 ? "" : "s"}`}>
        <div className="grid-2">
          <div className="stack-sm">
            <div className="eyebrow">Where customers already are</div>
            {customers.length === 0 && targets.length === 0 ? (
              <p className="faint small">None listed.</p>
            ) : (
              <ul className="stack-sm" style={{ listStyle: "none", padding: 0 }}>
                {customers.map((x, i) => (
                  <li key={`c${i}`} className="small">
                    <Pill tone="plain">{str(x.channel)}</Pill> {str(x.url) ? <OutLink href={str(x.url)}>{str(x.detail)}</OutLink> : str(x.detail)}
                  </li>
                ))}
                {targets.map((x, i) => (
                  <li key={`t${i}`} className="small">
                    <Pill tone="plain">live</Pill> {str(x.evidence_url) ? <OutLink href={str(x.evidence_url)}>{str(x.name)}</OutLink> : str(x.name)}
                    <span className="muted"> — {str(x.note)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="stack-sm">
            <div className="eyebrow">How it makes money</div>
            {money.length ? <Rows rows={money} /> : <p className="faint small">Not described.</p>}
          </div>
        </div>
      </Section>

      <Section id="risks" icon={ShieldAlert} title="Risks" gist={risks.length + failure.length ? `${risks.length} risk${risks.length === 1 ? "" : "s"}, ${failure.length} way${failure.length === 1 ? "" : "s"} it could fail` : "none listed"}>
        <div className="grid-3">
          {(
            [
              ["Risks", risks],
              ["How it could fail", failure],
              ["Guardrails", guardrails],
            ] as Array<[string, string[]]>
          ).map(([title, items]) => (
            <div key={title} className="stack-sm">
              <div className="eyebrow">{title}</div>
              {items.length ? (
                <ul className="stack-sm small" style={{ paddingLeft: 18 }}>
                  {items.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : (
                <p className="faint small">None listed.</p>
              )}
            </div>
          ))}
        </div>
      </Section>

      {pitch && (
        <Section
          id="about"
          icon={Palette}
          title="About this pitch"
          gist={
            <>
              {pageBrief ? "designed by the agent" : design ? `${DIRECTIONS[design.direction]?.name ?? design.direction} direction` : "plain template"} · version {pitch.version} · written <RelTime iso={pitch.createdAt} />
            </>
          }
        >
          <div className="grid-2">
            {designBrief ? (
              <Rows
                rows={[
                  ["Audience", designBrief.audience],
                  ["Feeling", designBrief.feeling],
                  ["Concept", designBrief.concept],
                ]}
              />
            ) : (
              <p className="faint small">No design notes.</p>
            )}
            <div className="stack-sm">
              <p className="small muted">
                A preview for you: it is never published. If you go deeper, it becomes the first concept and the starting point of its test page, which waits for your approval like any other.
              </p>
              {pitch.lint.warnings.length > 0 && (
                <>
                  <div className="eyebrow">Worth a second look</div>
                  <ul className="stack-sm small" style={{ paddingLeft: 18 }}>
                    {pitch.lint.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </>
              )}
              <div className="row" style={{ gap: 8 }}>
                {canRewrite && (
                  <ActionButton action={writePitchAction.bind(null, opp.id)} className="btn sm" title="A new version, from the same research (uses agent quota)">
                    Write a new pitch
                  </ActionButton>
                )}
                {pitch.jobId && (
                  <Link href={`/jobs/${pitch.jobId}`} className="btn ghost sm">
                    Its run
                    <ArrowRight aria-hidden />
                  </Link>
                )}
              </div>
            </div>
          </div>
        </Section>
      )}
    </section>
  );
}
