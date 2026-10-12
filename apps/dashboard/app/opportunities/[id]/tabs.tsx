/** Overview, Evidence, Runs and History tabs of an opportunity (server components). */
import Link from "next/link";
import { Bot, ChevronRight, CircleCheck, CircleX, ExternalLink, FileSearch, Gauge, Quote, Scale, ShieldAlert, User } from "lucide-react";
import { constraintRows, scoreLabel, type Opportunity, type Run, type ScoreBarAssessment, type Source, type Transition } from "@oe/core";
import { CONSTRAINT_LABELS } from "@oe/stages";
import { RelTime } from "../../components/client";
import { Callout, Card, CheckItem, EmptyState, OutLink, Pill, RunStatus, SectionHead, Status, YesNo } from "../../components/ui";
import { dateShort, dateTime, duration, num, usd } from "../../../lib/format";
import { stageLabel, stateLabel } from "../../../lib/meta";
import { shapeRows } from "../../../lib/prize";

type Json = Record<string, unknown>;
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Where Scout started from (2026-10-07 on): a new capability or a need served badly. */
export const lensLabel = (lens: unknown) => (lens === "capability" ? "Something AI can newly do" : lens === "need" ? "A need served badly" : "");

const SCORE_ROWS: Array<[string, string, string]> = [
  ["demand_visibility", "Visible demand", "People are asking for it in public"],
  ["structural_reason", "Structural reason", "Why the gap exists and persists"],
  ["why_now_strength", "Why now", "Something changed recently"],
  ["competition_gap", "Competition gap", "Room left by what already exists"],
  ["solo_feasibility", "Solo feasibility", "Buildable by one developer"],
  ["revenue_ceiling", "Revenue ceiling", "What it could earn a month if it wins the buyers it can reach"],
];
/** Scored before the revenue ceiling replaced it (2026-10-04). */
const LEGACY_ROW: [string, string, string] = ["obviousness_penalty", "Obviousness (old score)", "Lower is better: how obvious it is to others"];

interface KillReasonView {
  criterion?: string;
  constraint?: string;
  reason?: string;
  evidence?: Array<{ from?: string; url?: string; quote?: string }>;
}
const CRITERION: Record<string, string> = { already_served: "Already served", no_live_demand: "No live demand", constraint: "Fails a constraint" };

function KillReasons({ reasons }: { reasons: Array<KillReasonView | string> }) {
  return (
    <ul className="stack" style={{ listStyle: "none", padding: 0 }}>
      {reasons.map((r, i) =>
        typeof r === "string" ? (
          <li key={i} className="small">
            {r}
          </li>
        ) : (
          <li key={i} className="stack-sm">
            <div className="small">
              <strong>{r.criterion === "constraint" && r.constraint ? CONSTRAINT_LABELS[r.constraint] ?? r.constraint : CRITERION[r.criterion ?? ""] ?? r.criterion}</strong>
              <span className="muted"> — {r.reason}</span>
            </div>
            {(r.evidence ?? []).map((e, j) => (
              <blockquote key={j} className="draft small" style={{ margin: 0, padding: "8px 12px" }}>
                “{e.quote}”
                <div className="faint xs" style={{ marginTop: 4 }}>
                  {e.from === "page" && e.url ? <OutLink href={e.url}>{e.url.replace(/^https?:\/\//, "")}</OutLink> : "quoted from the opportunity"}
                </div>
              </blockquote>
            ))}
          </li>
        ),
      )}
    </ul>
  );
}

/** Each score Verify changed, with its reason; changes without one were ignored by the bar. */
function ScoreChanges({ bar }: { bar: ScoreBarAssessment }) {
  return (
    <ul className="stack-sm small" style={{ listStyle: "none", padding: 0 }}>
      {bar.changes.map((c) => (
        <li key={c.key}>
          <strong>{scoreLabel(c.key)}</strong>{" "}
          <span className="tabular">
            {c.from} → {c.to}
          </span>
          {c.why ? <span className="muted"> — {c.why}</span> : null}
          {!c.counted && <span className="faint"> — ignored: no reason given, Scout&apos;s {c.from} stands</span>}
        </li>
      ))}
    </ul>
  );
}

/** The verifier's judgment: verdict, the case for, what killed it (with proof), concerns, and what didn't hold. */
export function Verdict({ v, opp, transitions }: { v: Json; opp: Opportunity; transitions: Transition[] }) {
  const verdict = str(v.verdict);
  const bar = v.scoreBar as ScoreBarAssessment | undefined;
  // Your latest decision about this verdict, if the last word on it was yours (applying the score bar isn't a judgment).
  const last = transitions.filter((t) => t.fromState === "DISCOVERED" || (t.fromState === "KILLED" && t.toState === "DISCOVERED")).at(-1);
  const barApplied = !!last && /score bar applied to an earlier Verify/i.test(last.reason);
  const yours = last?.actorType === "human" && !barApplied ? last : undefined;
  const yourWord = yours ? (yours.fromState === "KILLED" ? "you revived it" : yours.toState === "VERIFIED" ? "you marked it verified" : yours.toState === "KILLED" ? "you killed it" : "you parked it") : null;
  const evidenceKill = opp.state === "KILLED" && (opp.killReason ?? "").startsWith("Evidence rule");
  const reasons = arr<KillReasonView | string>(v.kill_reasons);
  const concerns = arr<string>(v.concerns);
  // The summary is already shown; don't repeat "the verifier called it borderline: <summary>".
  const review = arr<string>(v.review).filter((r) => !r.startsWith("The verifier called it borderline"));
  const unsupported = arr<{ reason?: KillReasonView; why?: string[] }>(v.unsupportedKills);
  const revived = yours?.fromState === "KILLED";
  const at = (b: ScoreBarAssessment) => `${b.score.toFixed(1)} after ${v.researcher === "scout" ? "Scout" : "Verify"} (${b.pass ? "bar" : "needs"} ${b.bar.toFixed(1)})`;
  const wedge = (v.wedge_check ?? null) as { holds?: boolean; note?: string } | null;
  const duplicateKill = opp.state === "KILLED" && opp.duplicateOf != null && (opp.killReason ?? "").startsWith("Duplicate of");
  const gapFail = bar?.gap && !bar.gap.pass ? bar.gap : undefined;
  const head = duplicateKill
    ? { tone: "crit" as const, icon: CircleX, title: `A repeat of #${opp.duplicateOf}` }
    : evidenceKill
    ? { tone: "crit" as const, icon: CircleX, title: v.researcher === "scout" ? "The evidence rule killed it" : verdict === "kill" ? "Killed: the evidence rule and the reviewer both said no" : "The reviewer let it through, but the evidence rule killed it" }
    : gapFail && !bar!.pass && !revived
      ? { tone: "crit" as const, icon: Gauge, title: `${gapFail.wedge.holds ? "Crowded" : "No wedge"}: competition gap ${gapFail.value} (needs ${gapFail.floor})` }
    : bar && !bar.pass
      ? { tone: revived ? ("warn" as const) : ("crit" as const), icon: Gauge, title: revived ? "Below the bar: you revived it" : `Below the bar: ${at(bar)}` }
      : review.length > 0 && verdict !== "borderline"
        ? { tone: "warn" as const, icon: Scale, title: yourWord ? `A problem Verify couldn't prove: ${yourWord}` : "Your call: Verify raised a problem it couldn't prove" }
        : verdict === "pass" || (bar?.pass && barApplied)
          ? { tone: "good" as const, icon: CircleCheck, title: bar ? `Passed: ${at(bar)}` : "Passed the review" }
          : verdict === "borderline"
            ? { tone: "warn" as const, icon: Scale, title: yourWord ? `Borderline: ${yourWord}` : "Borderline: your call" }
            : { tone: revived ? ("warn" as const) : ("crit" as const), icon: CircleX, title: yourWord ? `Killed by the review: ${yourWord}` : "Killed by the review" };
  return (
    <section className="stack">
      <Callout tone={head.tone} icon={head.icon} title={head.title}>
        <p style={{ marginTop: 2 }}>{str(v.summary)}</p>
        {(evidenceKill || duplicateKill) && <p className="muted" style={{ marginTop: 6 }}>{opp.killReason}</p>}
        {duplicateKill && (
          <p style={{ marginTop: 6 }}>
            <Link href={`/opportunities/${opp.duplicateOf}`}>Open #{opp.duplicateOf}</Link>
          </p>
        )}
        {review.length > 0 && !evidenceKill && !yours && (
          <ul style={{ marginTop: 6 }}>
            {review.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        {yours && !evidenceKill && (
          <p style={{ marginTop: 6 }}>
            <strong>You, <RelTime iso={yours.createdAt} />:</strong> {yours.reason.replace(/^(Your call|Revived): /, "")}
          </p>
        )}
      </Callout>
      <div className="grid-2">
        {bar && bar.changes.length > 0 && (
          <Card title="How Verify scored it" hint={`${at(bar)} · ${bar.changes.some((c) => c.why) ? "each change with its reason" : "scored before reasons were required: see its summary and concerns"}`}>
            <ScoreChanges bar={bar} />
          </Card>
        )}
        {str(v.case_for) && (
          <Card title="The case for it" hint="written before looking for problems">
            <p className="small" style={{ lineHeight: 1.6 }}>
              {str(v.case_for)}
            </p>
          </Card>
        )}
        {(reasons.length > 0 || concerns.length > 0 || str(v.competition_verdict) || wedge) && (
          <Card title={reasons.length ? "Why it was killed" : "Concerns"} hint={reasons.length ? "each reason with its proof" : "they never kill on their own"}>
            <div className="stack">
              {reasons.length > 0 && <KillReasons reasons={reasons} />}
              {reasons.length > 0 && concerns.length > 0 && <div className="eyebrow">Concerns (they never kill on their own)</div>}
              {concerns.length > 0 && (
                <ul className="stack-sm small" style={{ paddingLeft: 18 }}>
                  {concerns.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              )}
              {str(v.competition_verdict) && <p className="small muted">Competition: {str(v.competition_verdict)}</p>}
              {wedge && (
                <p className="small">
                  <strong>{wedge.holds ? "The wedge holds" : "The wedge doesn't hold"}</strong>
                  <span className="muted"> — {str(wedge.note)}</span>
                </p>
              )}
            </div>
          </Card>
        )}
      </div>
      {unsupported.length > 0 && (
        <details className="archive" style={{ marginTop: 0 }}>
          <summary>
            <ChevronRight size={16} aria-hidden />
            Kill reasons that didn't hold
            <span className="faint">{unsupported.length} · ignored because their quotes couldn't be checked</span>
          </summary>
          <ul className="stack-sm small" style={{ marginTop: 12, paddingLeft: 18 }}>
            {unsupported.map((u, i) => (
              <li key={i}>
                {u.reason?.reason} <span className="faint">({(u.why ?? []).join("; ")})</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Rows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="dl">
      {rows.map(([k, val]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{val}</dd>
        </div>
      ))}
    </dl>
  );
}

function List({ items, empty = "None listed." }: { items: string[]; empty?: string }) {
  if (items.length === 0) return <p className="faint small">{empty}</p>;
  return (
    <ul className="stack-sm" style={{ paddingLeft: 18, fontSize: 13.5 }}>
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}

/** Scout's competition and the verifier's, with who found each. */
export function competitionOf(opp: Opportunity): Array<Json & { by: string }> {
  const c = (opp.candidate ?? {}) as Json;
  const v = (opp.verification ?? null) as Json | null;
  return [...arr<Json>(c.competition).map((x) => ({ ...x, by: "Scout" })), ...(v?.researcher === "scout" ? [] : arr<Json>(v?.competition).map((x) => ({ ...x, by: "Verifier" })))];
}

export function CompetitionTable({ competition }: { competition: Array<Json & { by: string }> }) {
  return (
    <div className="card">
      {competition.length === 0 ? (
        <EmptyState compact icon={FileSearch} title="No competition listed" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Pricing</th>
                <th>Gap it leaves</th>
                <th>Found by</th>
              </tr>
            </thead>
            <tbody>
              {competition.map((x, i) => (
                <tr key={i}>
                  <td style={{ fontWeight: 500 }}>{str(x.url) ? <OutLink href={str(x.url)}>{str(x.name)}</OutLink> : str(x.name)}</td>
                  <td className="small">{str(x.pricing) || "—"}</td>
                  <td className="small muted" style={{ maxWidth: 460 }}>
                    {str(x.gap) || "—"}
                  </td>
                  <td className="faint small">{x.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The six scores after Verify, with Scout's in brackets where Verify changed them. */
export function ScoresCard({ opp }: { opp: Opportunity }) {
  const scout = (opp.scoutScores ?? null) as Json | null;
  const verified = (opp.verifiedScores ?? null) as Json | null;
  const shown = verified ?? scout;
  const legacy = shown?.revenue_ceiling == null && shown?.obviousness_penalty != null;
  const rows = legacy ? SCORE_ROWS.map((r) => (r[0] === "revenue_ceiling" ? LEGACY_ROW : r)) : SCORE_ROWS;
  return (
    <Card title="Scores" hint={(opp.verification as Json | null)?.researcher === "scout" ? "1–5 · final Scout research scores" : "1–5 · verified, with Scout's in brackets"}>
      {!scout && !verified ? (
        <p className="faint small">{opp.seeded ? "Not scored: it was entered by hand, not scouted." : "No scores yet."}</p>
      ) : (
        <div className="scores">
          {rows.map(([key, label, help]) => {
            const val = Number(verified?.[key] ?? scout?.[key] ?? 0);
            const s = scout?.[key];
            const changed = verified && s != null && Number(s) !== Number(verified[key]);
            return (
              <div key={key} className="score-row" title={help}>
                <span>{label}</span>
                <span className="tabular">
                  <strong>{val || "—"}</strong>
                  {changed && <span className="faint"> ({String(s)})</span>}
                </span>
                <span className="score-scale" aria-hidden>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <i key={i} className={i <= val ? "on" : ""} />
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/** Your constraints, as the verifier checked them (or Scout, before Verify). */
export function ConstraintsCard({ opp }: { opp: Opportunity }) {
  const c = (opp.candidate ?? {}) as Json;
  const v = (opp.verification ?? null) as Json | null;
  const scoutChecks = (c.constraint_check ?? {}) as Record<string, { pass: boolean; note: string }>;
  const verifyChecks = (v?.constraint_check ?? {}) as Record<string, { pass: boolean; note: string }>;
  const anyChecks = Object.keys(verifyChecks).length + Object.keys(scoutChecks).length > 0;
  return (
    <Card title="Constraints" hint={anyChecks ? (v && v.researcher !== "scout" ? "as checked by the verifier" : "as checked by Scout") : undefined}>
      {!anyChecks ? (
        <p className="faint small">Not checked{opp.seeded ? ": entered by hand" : " yet"}.</p>
      ) : (
      <ul className="checklist">
        {constraintRows({ ...scoutChecks, ...verifyChecks }).map(({ key, check }) => (
          <CheckItem key={key} ok={check?.pass} note={check?.note}>
            {CONSTRAINT_LABELS[key] ?? key}
          </CheckItem>
        ))}
      </ul>
      )}
    </Card>
  );
}

export function OverviewTab({ opp, transitions }: { opp: Opportunity; transitions: Transition[] }) {
  const c = (opp.candidate ?? {}) as Json;
  const v = (opp.verification ?? null) as Json | null;
  const machine = (c.machine ?? {}) as Json;
  const competition = competitionOf(opp);
  const customers = arr<Json>(c.customers_self_identify);
  const targets = arr<Json>(c.live_targets);
  const why: Array<[string, string]> = (
    [
      ["The wedge", str(c.wedge)],
      ["Starts from", lensLabel(c.lens)],
      ["Mechanism", str(c.mechanism) || str(c.mechanism_family_text)],
      ["Why now", str(c.why_now)],
      ["First principle", str(c.first_principle)],
      ["First step this week", str(c.first_step_this_week)],
      ["Scout's own verdict", str(c.honest_verdict)],
    ] as Array<[string, string]>
  ).filter(([, val]) => val);
  const money: Array<[string, string]> = (
    [
      ["Radar", str(machine.radar)],
      ["Engine", str(machine.engine)],
      ["Front door", str(machine.front_door)],
      ["Monetization", str(machine.monetization)],
      ...shapeRows(c),
    ] as Array<[string, string]>
  ).filter(([, val]) => val);
  const lists = (
    [
      ["Risks", arr<string>(c.risks)],
      ["Guardrails", arr<string>(c.guardrails)],
      ["Failure modes", arr<string>(c.failure_modes)],
    ] as Array<[string, string[]]>
  ).filter(([, items]) => items.length > 0);

  return (
    <div className="stack-lg">
      {v && <Verdict v={v} opp={opp} transitions={transitions} />}

      <div className="split">
        <div className="stack">
          {why.length > 0 && (
            <Card title="Why this could work">
              <Rows rows={why} />
            </Card>
          )}
          {money.length > 0 && (
            <Card title="How it makes money" hint="the machine">
              <Rows rows={money} />
            </Card>
          )}
          {why.length === 0 && money.length === 0 && (
            <Callout title={opp.seeded ? "Entered by hand" : "No research notes"}>
              {opp.seeded ? "The seeded opportunity carries only what the spec gives: the mechanism above and the competition below." : "Scout left no notes for this one."}
            </Callout>
          )}
          {lists.length > 0 && (
            <div className="grid-3">
              {lists.map(([title, items]) => (
                <Card key={title} title={title}>
                  <List items={items} />
                </Card>
              ))}
            </div>
          )}
        </div>

        <div className="stack">
          <ScoresCard opp={opp} />
          <ConstraintsCard opp={opp} />
        </div>
      </div>

      <section>
        <SectionHead title="What already exists" hint={str(c.competition_note) || (competition.length ? `${competition.length} found` : undefined)} />
        <CompetitionTable competition={competition} />
      </section>

      {(customers.length > 0 || targets.length > 0) && (
        <div className="grid-2">
          <Card title="Where customers already are">
            {customers.length === 0 ? (
              <p className="faint small">None listed.</p>
            ) : (
              <ul className="stack-sm" style={{ listStyle: "none", padding: 0 }}>
                {customers.map((x, i) => (
                  <li key={i} className="small">
                    <Pill tone="plain">{str(x.channel)}</Pill> <span>{str(x.detail)}</span>{" "}
                    {str(x.url) && (
                      <OutLink href={str(x.url)}>
                        <ExternalLink size={12} aria-label="open" />
                      </OutLink>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Live targets" hint="people asking right now">
            {targets.length === 0 ? (
              <p className="faint small">None listed.</p>
            ) : (
              <ul className="stack-sm" style={{ listStyle: "none", padding: 0 }}>
                {targets.map((x, i) => (
                  <li key={i} className="small">
                    {str(x.evidence_url) ? <OutLink href={str(x.evidence_url)}>{str(x.name)}</OutLink> : <strong>{str(x.name)}</strong>}
                    <span className="muted"> — {str(x.note)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

export function EvidenceTab({ sources, opp, minSources, maxAgeDays }: { sources: Source[]; opp: Opportunity; minSources: number; maxAgeDays: number }) {
  const counted = sources.filter((s) => s.verified).length;
  const ok = counted >= minSources;
  return (
    <div className="stack">
      {opp.seeded ? (
        <Callout tone="info" title="Entered by hand">
          This is the spec's seeded opportunity (section 10): its sources were added by hand and are not re-verified.
        </Callout>
      ) : opp.state === "DISCOVERED" ? (
        <Callout title="Not verified yet">Scout fetches each source, reads its publication date and quotes what supports the claim. The worker also checks every source URL.</Callout>
      ) : (
        <Callout tone={ok ? "good" : "crit"} title={ok ? `Evidence rule met: ${counted} of ${sources.length} sources counted` : `Evidence rule not met: ${counted} of ${sources.length} counted`}>
          The rule: at least {minSources} sources that exist, support their claim, and were published within {maxAgeDays} days.
        </Callout>
      )}
      {sources.length === 0 && (
        <div className="card">
          <EmptyState compact icon={FileSearch} title="No sources" />
        </div>
      )}
      {sources.map((s) => (
        <article key={s.id} className="card">
          <div className="card-body stack-sm">
            <div className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <OutLink href={s.url} className="link" >
                  <span style={{ fontWeight: 500 }}>{s.title || s.url}</span>
                </OutLink>
                <div className="faint xs truncate" style={{ marginTop: 2 }}>
                  {s.url.replace(/^https?:\/\//, "")}
                </div>
              </div>
              <Pill tone="plain">{s.kind}</Pill>
              {s.verified == null ? (
                <Status tone="muted">Not checked</Status>
              ) : s.verified ? (
                <Status tone="good">Counted</Status>
              ) : (
                <Status tone="crit">Not counted</Status>
              )}
            </div>
            <p className="small">{s.claim}</p>
            {s.agentQuote && (
              <blockquote className="small muted row" style={{ margin: 0, alignItems: "flex-start", flexWrap: "nowrap" }}>
                <Quote size={13} style={{ marginTop: 3, flex: "none" }} aria-hidden />
                <span>{s.agentQuote}</span>
              </blockquote>
            )}
            <div className="row xs faint" style={{ gap: "6px 18px" }}>
              <span>
                Claimed: <span className="muted">{s.claimedPublishedAt ? dateShort(s.claimedPublishedAt) : "—"}</span>
                {s.datePrecision !== "day" && ` (approx., ${s.datePrecision})`}
              </span>
              <span>
                On the page: <span className="muted">{s.pagePublishedAt ? dateShort(s.pagePublishedAt) : "—"}</span>
              </span>
              <span>
                Verifier read: <span className="muted">{s.agentPublishedAt ? dateShort(s.agentPublishedAt) : "—"}</span>
              </span>
              <span>
                HTTP:{" "}
                {s.httpStatus ? (
                  <span style={{ color: s.httpStatus < 400 ? "var(--good-text)" : s.httpStatus === 404 || s.httpStatus === 410 ? "var(--crit-text)" : "var(--warn-text)" }}>{s.httpStatus}</span>
                ) : s.httpError ? (
                  <span style={{ color: "var(--crit-text)" }} title={s.httpError}>
                    error
                  </span>
                ) : (
                  "—"
                )}
              </span>
              <span>
                Supports the claim: <YesNo value={s.agentSupportsClaim} />
              </span>
              <span>from {s.origin}</span>
            </div>
            {(s.verifiedReason || s.agentNote) && (
              <p className="xs muted">
                {s.verifiedReason}
                {s.verifiedReason && s.agentNote ? " · " : ""}
                {s.agentNote && <>Verifier: {s.agentNote}</>}
              </p>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

export function RunsTab({ runs }: { runs: Run[] }) {
  if (runs.length === 0) {
    return (
      <div className="card">
        <EmptyState compact icon={Bot} title="No agent runs yet" />
      </div>
    );
  }
  return (
    <div className="card">
      <div className="table-wrap">
        <table className="table hover">
          <thead>
            <tr>
              <th>Run</th>
              <th>Stage</th>
              <th>Harness · model</th>
              <th>Result</th>
              <th className="num">Tokens</th>
              <th className="num">Cost</th>
              <th className="num">Time</th>
              <th>Started</th>
            </tr>
          </thead>
          <tbody>
            {[...runs].reverse().map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/jobs/${r.jobId}`} className="row-link">
                    #{r.id}
                  </Link>
                  {r.isRepair && (
                    <Pill tone="plain" title="A second try on the same harness after invalid output">
                      repair
                    </Pill>
                  )}
                </td>
                <td>{stageLabel(r.stage)}</td>
                <td>
                  <span>{r.harnessId}</span> <span className="id">{r.model ?? "default"}</span>
                </td>
                <td>
                  <RunStatus status={r.status} detail={r.errorKind} />
                </td>
                <td className="num">{num((r.inputTokens ?? 0) + (r.outputTokens ?? 0))}</td>
                <td className="num" title={r.billing === "subscription" ? "Notional: reported by a subscription harness, not money spent" : undefined}>
                  {r.usd == null ? <span className="faint">unknown</span> : `${r.billing === "subscription" ? "≈" : ""}${usd(r.usd, 3)}`}
                </td>
                <td className="num">{duration(r.durationMs)}</td>
                <td className="faint nowrap">
                  <RelTime iso={r.startedAt} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function HistoryTab({ transitions }: { transitions: Transition[] }) {
  if (transitions.length === 0) {
    return (
      <div className="card">
        <EmptyState compact title="No history yet" />
      </div>
    );
  }
  return (
    <div className="card">
      <div className="card-body">
        <ol className="timeline">
          {[...transitions].reverse().map((t) => {
            const human = t.actorType === "human";
            const killed = t.toState === "KILLED";
            return (
              <li key={t.id}>
                <span className={`marker ${killed ? "crit" : human ? "human" : t.actorType === "system" ? "" : "good"}`}>
                  {killed ? <ShieldAlert aria-hidden /> : human ? <User aria-hidden /> : <Bot aria-hidden />}
                </span>
                <div>
                  <div className="t-title">
                    {t.fromState ? (
                      <>
                        {stateLabel(t.fromState)} → <strong>{stateLabel(t.toState)}</strong>
                      </>
                    ) : (
                      <>
                        Created as <strong>{stateLabel(t.toState)}</strong>
                      </>
                    )}
                  </div>
                  <div className="t-meta">
                    {human ? "You" : t.actor} · <span title={dateTime(t.createdAt)}>{dateTime(t.createdAt)}</span>
                    {t.jobId && (
                      <>
                        {" · "}
                        <Link href={`/jobs/${t.jobId}`} className="link">
                          job #{t.jobId}
                        </Link>
                      </>
                    )}
                  </div>
                  {t.reason && <div className="t-body">{t.reason}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
