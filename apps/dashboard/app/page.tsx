import Link from "next/link";
import { PIPELINE_STATES, allHarnessStatuses, boardCards, familyLabel, getSettings, listJobs, pendingApprovals, type BoardCard } from "@oe/core";
import { AutoRefresh } from "./components/client";
import { HarnessPill } from "./components/server";
import { db } from "../lib/db";
import { costLabel } from "../lib/format";

const COLUMNS = [...PIPELINE_STATES, "KILLED", "PARKED"] as const;

function Card({ card }: { card: BoardCard }) {
  const { opp } = card;
  const cost = costLabel(card.cost);
  return (
    <div className="card">
      <Link href={`/opportunities/${opp.id}`} className="card-title">
        {opp.title}
      </Link>
      <div className="family">
        <span className="badge" title={opp.mechanismFamily}>
          {familyLabel(opp.mechanismFamily)}
        </span>
      </div>
      <div className="card-meta">
        <span title="Overall score (1–5)">
          ★ <span className="score">{opp.overallScore?.toFixed(1) ?? "—"}</span>
        </span>
        <span title="Days in this stage">{card.daysInStage}d in stage</span>
        <span title={cost.hint}>{cost.text}</span>
        {opp.seeded && <span className="badge accent">seed</span>}
        {opp.crossCheck === false && (
          <span className="badge warn" title="Verify ran on the same harness and model as Scout">
            no cross-check
          </span>
        )}
      </div>
      {opp.state === "KILLED" && opp.killReason && <div className="kill">{opp.killReason}</div>}
    </div>
  );
}

export default async function BoardPage() {
  const database = await db();
  const s = getSettings(database);
  const cards = boardCards(database);
  const active = listJobs(database, { statuses: ["running", "queued", "blocked_no_harness", "paused"] });
  const harnesses = allHarnessStatuses(database, s).filter((h) => s.harnessPriority.includes(h.id));
  const approvals = pendingApprovals(database);

  return (
    <>
      <AutoRefresh ms={3000} />
      <div className="page-head">
        <div>
          <h1>Pipeline</h1>
          <div className="subtitle">
            {cards.length} opportunities · {cards.filter((c) => c.opp.state === "VERIFIED").length} verified ·{" "}
            {cards.filter((c) => c.opp.state === "KILLED").length} killed
          </div>
        </div>
        <div className="row">
          {harnesses.map((h) => (
            <HarnessPill key={h.id} status={h} />
          ))}
        </div>
      </div>

      {approvals.length > 0 && (
        <div className="panel" style={{ marginBottom: 16, borderColor: "var(--warn)" }}>
          <div className="panel-head">
            <span className="badge warn">{approvals.length}</span>
            <h2>Waiting for your approval</h2>
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {approvals.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="badge">{a.gate}</span>
                    </td>
                    <td>{a.summary}</td>
                    <td className="right">
                      <Link href={`/opportunities/${a.opportunityId}?tab=assets`}>Review →</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {active.length > 0 && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-head">
            <span className="dot live" />
            <h2>Active jobs</h2>
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {active.map((j) => (
                  <tr key={j.id}>
                    <td className="nowrap">
                      <Link href={`/jobs/${j.id}`}>#{j.id}</Link> {j.stage}
                    </td>
                    <td>
                      <span className={`badge ${j.status === "running" ? "ok" : j.status === "blocked_no_harness" ? "warn" : ""}`}>{j.status.replace(/_/g, " ")}</span>
                    </td>
                    <td className="muted">{j.currentHarness ?? j.blockedReason ?? ""}</td>
                    <td className="right">
                      <Link href={`/jobs/${j.id}`}>Watch live →</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="board">
        {COLUMNS.map((state) => {
          const list = cards.filter((c) => c.opp.state === state).sort((a, b) => (b.opp.overallScore ?? 0) - (a.opp.overallScore ?? 0));
          return (
            <section key={state} className={`col${list.length === 0 ? " empty" : ""}`} aria-label={state}>
              <div className="col-head">
                {state.replace(/_/g, " ")} <span className="faint">{list.length}</span>
              </div>
              {list.length > 0 && (
                <div className="col-body">
                  {list.map((c) => (
                    <Card key={c.opp.id} card={c} />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {cards.length === 0 && (
        <div className="panel panel-body" style={{ marginTop: 16 }}>
          <strong>No opportunities yet.</strong> Click <em>Run scout</em> to research candidates, or run <code>pnpm db:seed</code> to add the
          SPEC section 10 opportunity.
        </div>
      )}
    </>
  );
}
