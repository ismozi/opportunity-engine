import Link from "next/link";
import { Compass, Gauge, Radar } from "lucide-react";
import { FAMILY_KEYS, MECHANISM_FAMILIES, SHAPE_KEYS, familyCoverage, familyLabel, getSettings, listOpportunities, shapeCoverage, shapeLabel, verifyCalibration } from "@oe/core";
import { Heat } from "../components/data";
import { Callout, EmptyState, InlineBar, Kpi, PageHeader, Pill, SectionHead, Status } from "../components/ui";
import { pct } from "../../lib/format";
import { db } from "../../lib/db";
import { STATE_META } from "../../lib/meta";

export const metadata = { title: "Coverage" };

const COLUMNS = [
  ["scouted", "Scouted"],
  ["verified", "Research passed"],
  ["tested", "Tested"],
  ["killed", "Killed"],
  ["parked", "Parked"],
] as const;

export default async function CoveragePage() {
  const database = await db();
  const found = familyCoverage(database);
  const byFamily = new Map(found.map((c) => [c.family, c]));
  const known = FAMILY_KEYS.map((k) => byFamily.get(k) ?? { family: k, scouted: 0, verified: 0, tested: 0, killed: 0, parked: 0 });
  const others = found.filter((c) => !(FAMILY_KEYS as string[]).includes(c.family));
  const rows = [...known, ...others].sort((a, b) => b.scouted - a.scouted || familyLabel(a.family).localeCompare(familyLabel(b.family)));
  const explored = known.filter((c) => c.scouted > 0).length;
  const untouched = known.filter((c) => c.scouted === 0);
  const max = Math.max(1, ...rows.map((r) => r.scouted));
  const opps = listOpportunities(database);
  const sum = (k: (typeof COLUMNS)[number][0]) => rows.reduce((t, r) => t + r[k], 0);
  const settings = getSettings(database);
  const calibration = verifyCalibration(database, settings);
  const shapesFound = shapeCoverage(database);
  const byShape = new Map(shapesFound.map((c) => [c.family, c]));
  const shapeRows = [
    ...SHAPE_KEYS.map((k) => byShape.get(k) ?? { family: k, scouted: 0, verified: 0, tested: 0, killed: 0, parked: 0, guessed: 0 }),
    ...shapesFound.filter((c) => !(SHAPE_KEYS as string[]).includes(c.family)),
  ].sort((a, b) => b.scouted - a.scouted || shapeLabel(a.family).localeCompare(shapeLabel(b.family)));
  const shapeMax = Math.max(1, ...shapeRows.map((r) => r.scouted));
  const anyGuessed = shapeRows.some((r) => r.guessed > 0);
  const { window, minSample, maxKillRate } = settings.verifyCalibration;

  return (
    <div className="page">
      <PageHeader crumbs={[{ href: "/settings", label: "Settings" }]} title="Coverage" description="Which kinds of opportunity Scout has explored and how they progressed. Families and product shapes nobody has looked at yet are where the next scout run is most likely to find something new." />
      {opps.length === 0 ? (
        <div className="card">
          <EmptyState icon={Radar} title="Nothing scouted yet">
            Run scout from the sidebar. Each candidate is filed under one of the {FAMILY_KEYS.length} mechanism families.
          </EmptyState>
        </div>
      ) : (
        <div className="stack-lg">
          <div className="kpis">
            <Kpi label="Families explored" value={explored} unit={`of ${FAMILY_KEYS.length}`} />
            <Kpi label="Opportunities scouted" value={sum("scouted")} />
            <Kpi label="Research passed" value={sum("verified")} />
            <Kpi label="Killed" value={sum("killed")} sub="by research checks, the evidence rule, or you" />
          </div>
          {untouched.length > 0 && (
            <Callout icon={Compass} tone="info" title={`${untouched.length} famil${untouched.length === 1 ? "y" : "ies"} not explored yet`}>
              {untouched.map((c) => familyLabel(c.family)).join(" · ")}
            </Callout>
          )}
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mechanism family</th>
                    {COLUMNS.map(([k, label]) => (
                      <th key={k} style={{ textAlign: "center" }}>
                        {label}
                      </th>
                    ))}
                    <th>Opportunities</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const mine = opps.filter((o) => o.mechanismFamily === r.family);
                    return (
                      <tr key={r.family}>
                        <td style={{ maxWidth: 360 }}>
                          <div style={{ fontWeight: 500 }}>{familyLabel(r.family)}</div>
                          {r.family in MECHANISM_FAMILIES ? null : <div className="faint xs">named by Scout</div>}
                        </td>
                        {COLUMNS.map(([k]) => (
                          <td key={k} style={{ textAlign: "center" }}>
                            <Heat value={r[k]} max={max} />
                          </td>
                        ))}
                        <td style={{ maxWidth: 360 }}>
                          {mine.length === 0 ? (
                            <Pill tone="plain">Not explored yet</Pill>
                          ) : (
                            <div className="row" style={{ gap: "4px 10px" }}>
                              {mine.slice(0, 4).map((o) => (
                                <Link key={o.id} href={`/opportunities/${o.id}`} className="row-tight small" title={STATE_META[o.state]?.label}>
                                  <span className="state-dot" style={{ background: STATE_META[o.state]?.color }} aria-hidden />
                                  <span className="truncate" style={{ maxWidth: 220 }}>
                                    {o.title}
                                  </span>
                                </Link>
                              ))}
                              {mine.length > 4 && <span className="faint xs">+{mine.length - 4} more</span>}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <p className="faint xs">Cell color deepens with the count (one blue scale, numbers always shown). “Tested” counts opportunities that reached a live test or later.</p>

          <section id="shapes" style={{ scrollMarginTop: 24 }}>
            <SectionHead title="Product shapes" hint="what the customer gets, whatever the mechanism · Scout favors the least explored" />
            <div className="card">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Product shape</th>
                      {COLUMNS.map(([k, label]) => (
                        <th key={k} style={{ textAlign: "center" }}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shapeRows.map((r) => (
                      <tr key={r.family}>
                        <td style={{ maxWidth: 360 }}>
                          <div style={{ fontWeight: 500 }}>{r.family === "unknown" ? "Not recorded" : shapeLabel(r.family)}</div>
                          {r.family === "unknown" ? (
                            <div className="faint xs">scouted before shapes were recorded</div>
                          ) : r.guessed > 0 ? (
                            <div className="faint xs">{r.guessed === r.scouted ? "guessed from the titles" : `${r.guessed} guessed from the title`}</div>
                          ) : (SHAPE_KEYS as string[]).includes(r.family) ? null : (
                            <div className="faint xs">named by Scout</div>
                          )}
                        </td>
                        {COLUMNS.map(([k]) => (
                          <td key={k} style={{ textAlign: "center" }}>
                            <Heat value={r[k]} max={shapeMax} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {anyGuessed && <p className="faint xs" style={{ marginTop: 8 }}>Opportunities from before shapes were recorded are counted under a guess from their title.</p>}
          </section>

          <section id="verify" style={{ scrollMarginTop: 24 }}>
            <SectionHead
              title="Earlier Verify judgments"
              hint={`last ${window} judgments per harness and model · flagged above ${pct(maxKillRate, 0)} kills once ${minSample} are in`}
            />
            <div className="card">
              {calibration.length === 0 ? (
                <EmptyState compact icon={Gauge} title="No earlier Verify judgments" />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Harness · model</th>
                        <th className="num">Judged</th>
                        <th className="num">Passed</th>
                        <th className="num">Your call</th>
                        <th className="num" title="Killed with a quoted hard failure">Killed</th>
                        <th className="num" title="Killed because the corrected score was below the bar">Below bar</th>
                        <th style={{ width: "22%" }}>Kill rate</th>
                        <th className="num">Revived by you</th>
                        <th className="num" title="Killed by the evidence rule: facts about the sources, not judgments">Evidence-rule kills</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calibration.map((r) => (
                        <tr key={`${r.harness}/${r.model}`}>
                          <td>
                            <span style={{ fontWeight: 500 }}>{r.harness}</span> <span className="id">{r.model}</span>
                            {r.alert && (
                              <div style={{ marginTop: 4 }}>
                                <Status tone="warn">May be too harsh</Status>
                              </div>
                            )}
                          </td>
                          <td className="num">{r.judged}</td>
                          <td className="num">{r.passed}</td>
                          <td className="num">{r.borderline}</td>
                          <td className="num">{r.killed}</td>
                          <td className="num">{r.belowBar}</td>
                          <td>
                            <div className="row" style={{ flexWrap: "nowrap" }}>
                              <InlineBar value={r.killed + r.belowBar} max={Math.max(1, r.judged)} />
                              <span className="tabular xs nowrap">{pct(r.killRate, 0)}</span>
                            </div>
                          </td>
                          <td className="num">{r.revived}</td>
                          <td className="num faint">{r.evidenceKilled}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <p className="faint xs" style={{ marginTop: 8 }}>
              A verifier that kills almost everything is miscalibrated, not rigorous. A hard kill has to quote its proof; weak ideas fall below the score bar, and every
              score change needs a reason. Both kinds of kill count toward the kill rate. When it gets one wrong, revive it from the opportunity page: revivals show up here.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
