import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CONSTRAINT_KEYS,
  boardCards,
  eq,
  familyLabel,
  getOpportunity,
  inArray,
  or,
  schema,
  sourcesFor,
  transitionsFor,
  type Opportunity,
  type Run,
  type Source,
} from "@oe/core";
import { CONSTRAINT_LABELS } from "@oe/stages";
import { humanTransition, runConcept } from "../../actions";
import { AssetsTab, ConceptTab, TestTab } from "./m2";
import { RunButton } from "./m2-client";
import { ActionForm, AutoRefresh } from "../../components/client";
import { StateBadge, YesNo } from "../../components/server";
import { db } from "../../../lib/db";
import { costLabel, dateTime, duration, num, usd } from "../../../lib/format";

type Json = Record<string, unknown>;
const TABS = [
  ["overview", "Overview"],
  ["evidence", "Evidence"],
  ["concept", "Concept"],
  ["assets", "Assets"],
  ["test", "Test"],
  ["runs", "Runs"],
  ["history", "History"],
] as const;
const LATER = [["Decision memo", "M3"]];

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

function Scores({ scout, verified }: { scout: Json | null; verified: Json | null }) {
  const keys = ["demand_visibility", "structural_reason", "why_now_strength", "competition_gap", "solo_feasibility", "obviousness_penalty"];
  if (!scout && !verified) return <p className="muted">No scores.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Score (1–5)</th>
          <th className="num">Scout</th>
          <th className="num">Verified</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => (
          <tr key={k}>
            <td>
              {k.replace(/_/g, " ")}
              {k === "obviousness_penalty" && <span className="faint small"> (lower is better)</span>}
            </td>
            <td className="num">{String(scout?.[k] ?? "—")}</td>
            <td className="num">
              <strong>{String(verified?.[k] ?? "—")}</strong>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Overview({ opp }: { opp: Opportunity }) {
  const c = (opp.candidate ?? {}) as Json;
  const v = (opp.verification ?? null) as Json | null;
  const machine = (c.machine ?? {}) as Json;
  const scoutChecks = (c.constraint_check ?? {}) as Record<string, { pass: boolean; note: string }>;
  const verifyChecks = (v?.constraint_check ?? {}) as Record<string, { pass: boolean; note: string }>;
  const competition: Array<Json & { by: string }> = [
    ...arr<Json>(c.competition).map((x) => ({ ...x, by: "scout" })),
    ...arr<Json>(v?.competition).map((x) => ({ ...x, by: "verifier" })),
  ];
  return (
    <div className="stack">
      {v && (
        <div className="panel panel-body">
          <div className="row">
            <strong>Verifier verdict:</strong>
            <span className={`badge ${v.verdict === "pass" ? "ok" : "bad"}`}>{str(v.verdict)}</span>
            <span>{str(v.summary)}</span>
          </div>
          {arr<string>(v.kill_reasons).length > 0 && (
            <ul>
              {arr<string>(v.kill_reasons).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {str(v.competition_verdict) && <p className="muted">Competition: {str(v.competition_verdict)}</p>}
        </div>
      )}
      <div className="grid-2">
        <div className="panel panel-body">
          <dl className="kv">
            <dt>Mechanism</dt>
            <dd>{str(c.mechanism) || "—"}</dd>
            <dt>Why now</dt>
            <dd>{str(c.why_now) || "—"}</dd>
            <dt>First principle</dt>
            <dd>{str(c.first_principle) || "—"}</dd>
            <dt>Radar</dt>
            <dd>{str(machine.radar) || "—"}</dd>
            <dt>Engine</dt>
            <dd>{str(machine.engine) || "—"}</dd>
            <dt>Front door</dt>
            <dd>{str(machine.front_door) || "—"}</dd>
            <dt>Monetization</dt>
            <dd>{str(machine.monetization) || "—"}</dd>
            <dt>First step this week</dt>
            <dd>{str(c.first_step_this_week) || "—"}</dd>
            <dt>Scout's verdict</dt>
            <dd>{str(c.honest_verdict) || "—"}</dd>
          </dl>
        </div>
        <div className="panel">
          <Scores scout={opp.scoutScores as Json | null} verified={opp.verifiedScores as Json | null} />
        </div>
      </div>

      <div className="panel table-wrap">
        <table>
          <thead>
            <tr>
              <th>Constraint</th>
              <th>Scout</th>
              <th>Verifier</th>
            </tr>
          </thead>
          <tbody>
            {CONSTRAINT_KEYS.map((k) => (
              <tr key={k}>
                <td>{CONSTRAINT_LABELS[k]}</td>
                <td>
                  <YesNo value={scoutChecks[k]?.pass} yes="pass" no="fail" /> <span className="small muted">{scoutChecks[k]?.note}</span>
                </td>
                <td>
                  <YesNo value={verifyChecks[k]?.pass} yes="pass" no="fail" /> <span className="small muted">{verifyChecks[k]?.note}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <h2>Competition</h2>
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {competition.length === 0 && (
                  <tr>
                    <td className="muted">None listed.</td>
                  </tr>
                )}
                {competition.map((x, i) => (
                  <tr key={i}>
                    <td>
                      {str(x.url) ? (
                        <a href={str(x.url)} target="_blank" rel="noreferrer">
                          {str(x.name)}
                        </a>
                      ) : (
                        str(x.name)
                      )}
                      <div className="small faint">{x.by as string}</div>
                    </td>
                    <td className="small">{str(x.pricing)}</td>
                    <td className="small muted">{str(x.gap)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="panel panel-body">
          <h3>Where customers already are</h3>
          <ul>
            {arr<Json>(c.customers_self_identify).map((x, i) => (
              <li key={i}>
                <span className="badge">{str(x.channel)}</span> {str(x.detail)}{" "}
                {str(x.url) && (
                  <a href={str(x.url)} target="_blank" rel="noreferrer">
                    link
                  </a>
                )}
              </li>
            ))}
          </ul>
          <h3>Live targets</h3>
          <ul>
            {arr<Json>(c.live_targets).map((x, i) => (
              <li key={i}>
                {str(x.evidence_url) ? (
                  <a href={str(x.evidence_url)} target="_blank" rel="noreferrer">
                    {str(x.name)}
                  </a>
                ) : (
                  str(x.name)
                )}{" "}
                <span className="muted">— {str(x.note)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="grid-2">
        {(["risks", "guardrails", "failure_modes"] as const).map((k) => (
          <div key={k} className="panel panel-body">
            <h3>{k.replace("_", " ")}</h3>
            <ul>
              {arr<string>(c[k]).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function Evidence({ sources, opp }: { sources: Source[]; opp: Opportunity }) {
  const counted = sources.filter((s) => s.verified).length;
  return (
    <div className="stack">
      <p className="muted">
        Evidence rule: at least 2 sources that exist, support their claim, and were published within 90 days.{" "}
        {opp.state === "DISCOVERED" ? "Not verified yet." : opp.seeded ? "Seeded opportunity (entered by hand, not re-verified)." : `${counted} source(s) counted.`}
      </p>
      <div className="panel table-wrap">
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th>Kind</th>
              <th>Claimed date</th>
              <th>Page date (HTTP)</th>
              <th>Verifier date</th>
              <th>HTTP</th>
              <th>Supports claim</th>
              <th>Counts</th>
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.id}>
                <td style={{ maxWidth: 420 }}>
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.title || s.url}
                  </a>
                  <div className="small muted">{s.claim}</div>
                  {s.agentQuote && <div className="small faint">“{s.agentQuote}”</div>}
                  {s.agentNote && <div className="small faint">Verifier: {s.agentNote}</div>}
                  <div className="small faint">from {s.origin}</div>
                </td>
                <td>
                  <span className="badge">{s.kind}</span>
                </td>
                <td className="nowrap">
                  {s.claimedPublishedAt ?? "—"}
                  {s.datePrecision !== "day" && <div className="small faint">approx. ({s.datePrecision})</div>}
                </td>
                <td className="nowrap">{s.pagePublishedAt ?? <span className="faint">—</span>}</td>
                <td className="nowrap">{s.agentPublishedAt ?? <span className="faint">—</span>}</td>
                <td className="nowrap">
                  {s.httpStatus ? (
                    <span className={`badge ${s.httpStatus < 400 ? "ok" : s.httpStatus === 404 || s.httpStatus === 410 ? "bad" : "warn"}`}>{s.httpStatus}</span>
                  ) : s.httpError ? (
                    <span className="badge bad" title={s.httpError}>
                      error
                    </span>
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
                <td>
                  <YesNo value={s.agentSupportsClaim} />
                </td>
                <td style={{ maxWidth: 240 }}>
                  <YesNo value={s.verified} yes="counted" no="not counted" />
                  {s.verifiedReason && <div className="small muted">{s.verifiedReason}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Runs({ runs }: { runs: Array<Run & { jobStage: string }> }) {
  return (
    <div className="panel table-wrap">
      <table>
        <thead>
          <tr>
            <th>Run</th>
            <th>Stage</th>
            <th>Harness / model</th>
            <th>Status</th>
            <th>Prompt version</th>
            <th className="num">Tokens</th>
            <th className="num">USD</th>
            <th className="num">Time</th>
            <th>Started</th>
          </tr>
        </thead>
        <tbody>
          {runs.length === 0 && (
            <tr>
              <td colSpan={9} className="muted">
                No agent runs.
              </td>
            </tr>
          )}
          {runs.map((r) => (
            <tr key={r.id}>
              <td>
                <Link href={`/jobs/${r.jobId}`}>#{r.id}</Link>
                {r.isRepair && <span className="badge warn">repair</span>}
              </td>
              <td>{r.stage}</td>
              <td>
                {r.harnessId} <span className="mono small muted">{r.model ?? "default"}</span>
              </td>
              <td>
                <span className={`badge ${r.status === "ok" ? "ok" : r.status === "aborted" ? "warn" : "bad"}`}>
                  {r.status}
                  {r.errorKind ? `: ${r.errorKind}` : ""}
                </span>
              </td>
              <td className="mono small">{r.promptVersion}</td>
              <td className="num">{num((r.inputTokens ?? 0) + (r.outputTokens ?? 0))}</td>
              <td className="num">{r.usd == null ? "unknown" : `${r.billing === "subscription" ? "≈" : ""}${usd(r.usd, 3)}`}</td>
              <td className="num">{duration(r.durationMs)}</td>
              <td className="nowrap muted">{dateTime(r.startedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function OpportunityPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  const database = await db();
  const opp = getOpportunity(database, Number(id));
  if (!opp) notFound();
  const card = boardCards(database).find((c) => c.opp.id === opp.id)!;
  const cost = costLabel(card.cost);
  const jobIds = database
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(or(eq(schema.jobs.opportunityId, opp.id), opp.scoutJobId ? eq(schema.jobs.id, opp.scoutJobId) : eq(schema.jobs.id, -1)))
    .all()
    .map((j) => j.id);
  const runs = jobIds.length
    ? database.select().from(schema.runs).where(inArray(schema.runs.jobId, jobIds)).all().map((r) => ({ ...r, jobStage: r.stage }))
    : [];
  const kill = humanTransition.bind(null, opp.id, "KILLED");
  const park = humanTransition.bind(null, opp.id, "PARKED");
  const unpark = opp.parkedFrom ? humanTransition.bind(null, opp.id, opp.parkedFrom as "VERIFIED") : null;

  return (
    <>
      {(opp.state === "DISCOVERED" || opp.state === "CONCEPTED" || tab === "test") && <AutoRefresh ms={tab === "test" ? 5000 : 3000} />}
      <div className="page-head">
        <div style={{ maxWidth: 900 }}>
          <div className="row small muted">
            <Link href="/">← Board</Link>
            <span>#{opp.id}</span>
          </div>
          <h1>{opp.title}</h1>
          <p>{opp.oneLiner}</p>
          <div className="row">
            <StateBadge state={opp.state} />
            <span className="badge">{familyLabel(opp.mechanismFamily)}</span>
            <span>
              ★ <strong>{opp.overallScore?.toFixed(1) ?? "—"}</strong>
            </span>
            <span className="muted">{card.daysInStage}d in stage</span>
            <span className="muted" title={cost.hint}>
              cost {cost.text}
            </span>
            {opp.scoutHarness && (
              <span className="muted small">
                scouted by {opp.scoutHarness}/{opp.scoutModel ?? "default"}
              </span>
            )}
            {opp.crossCheck === false && <span className="badge warn">verified on the same harness as Scout</span>}
            {opp.crossCheck === true && <span className="badge ok">cross-model verified</span>}
          </div>
          {opp.killReason && (
            <p className="small" style={{ color: "var(--bad)" }}>
              Killed: {opp.killReason}
            </p>
          )}
        </div>
        {opp.state !== "KILLED" && (
          <div className="panel panel-body" style={{ minWidth: 280 }}>
            {["VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"].includes(opp.state) && (
              <>
                <RunButton action={runConcept.bind(null, opp.id)} title="Design 1–3 product concepts (uses agent quota). Assets follow automatically.">
                  {opp.state === "VERIFIED" ? "▶ Run Concept" : "↻ Re-run Concept"}
                </RunButton>
                <hr />
              </>
            )}
            {opp.state === "PARKED" && unpark ? (
              <ActionForm action={unpark} submitLabel={`Unpark (back to ${opp.parkedFrom})`}>
                <input type="text" name="reason" placeholder="Reason (required)" required />
              </ActionForm>
            ) : (
              <ActionForm action={park} submitLabel="Park" submitClassName="small">
                <input type="text" name="reason" placeholder="Why park it? (required)" required />
              </ActionForm>
            )}
            <hr />
            <ActionForm action={kill} submitLabel="Kill" submitClassName="danger small">
              <input type="text" name="reason" placeholder="Why kill it? (required)" required />
            </ActionForm>
          </div>
        )}
      </div>

      <nav className="tabs">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`/opportunities/${opp.id}?tab=${key}`} className={tab === key ? "active" : undefined}>
            {label}
          </Link>
        ))}
        {LATER.map(([label, m]) => (
          <span key={label} className="disabled" title={`Arrives in ${m}`}>
            {label} <span className="small">({m})</span>
          </span>
        ))}
      </nav>

      {tab === "overview" && <Overview opp={opp} />}
      {tab === "concept" && <ConceptTab database={database} opp={opp} />}
      {tab === "assets" && <AssetsTab database={database} opp={opp} />}
      {tab === "test" && <TestTab database={database} opp={opp} />}
      {tab === "evidence" && <Evidence sources={sourcesFor(database, opp.id)} opp={opp} />}
      {tab === "runs" && <Runs runs={runs} />}
      {tab === "history" && (
        <div className="panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>From → to</th>
                <th>Actor</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {transitionsFor(database, opp.id).map((t) => (
                <tr key={t.id}>
                  <td className="nowrap muted">{dateTime(t.createdAt)}</td>
                  <td className="nowrap">
                    {t.fromState ?? "∅"} → <strong>{t.toState}</strong>
                  </td>
                  <td>
                    <span className="badge">{t.actorType}</span> {t.actor}
                  </td>
                  <td>
                    {t.reason}
                    {t.jobId && (
                      <>
                        {" "}
                        <Link href={`/jobs/${t.jobId}`} className="small">
                          job #{t.jobId}
                        </Link>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
