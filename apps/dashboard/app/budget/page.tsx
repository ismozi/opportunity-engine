import { checkGlobalSpend, getSettings, spendBreakdown, startOfLocalDay, startOfLocalMonth, type SpendRow } from "@oe/core";
import { AutoRefresh } from "../components/client";
import { db } from "../../lib/db";
import { minutes, num, usd } from "../../lib/format";

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className={`meter${pct >= 100 ? " bad" : pct >= 80 ? " warn" : ""}`}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

function Breakdown({ title, rows, keyLabel }: { title: string; rows: SpendRow[]; keyLabel: string }) {
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{keyLabel}</th>
              <th className="num">Runs</th>
              <th className="num">Time</th>
              <th className="num">Tokens</th>
              <th className="num">Real USD</th>
              <th className="num">Notional USD</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  No runs.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.key}</td>
                <td className="num">{r.runs}</td>
                <td className="num">{minutes(r.minutes)}</td>
                <td className="num">{num(r.tokens)}</td>
                <td className="num">{usd(r.usdReal, 3)}</td>
                <td className="num">{r.usdNotional ? usd(r.usdNotional, 3) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default async function BudgetPage() {
  const database = await db();
  const s = getSettings(database);
  const now = new Date();
  const spend = checkGlobalSpend(database, s, now);
  const month = startOfLocalMonth(now);
  const twoWeeks = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13);
  return (
    <>
      <AutoRefresh ms={5000} />
      <div className="page-head">
        <div>
          <h1>Budget</h1>
          <div className="subtitle">
            Real USD comes from API-billed harnesses. Subscription harnesses report a notional USD that is not money spent; they are capped by runs and
            time per day.
          </div>
        </div>
      </div>
      <div className="stats">
        <div className="stat">
          <div className="label">Agent spend today</div>
          <div className="value">
            {usd(spend.dayUsd)} <span className="small muted">/ {usd(s.spendCaps.perDayUsd)}</span>
          </div>
          <Bar value={spend.dayUsd} max={s.spendCaps.perDayUsd} />
        </div>
        <div className="stat">
          <div className="label">Agent spend this month</div>
          <div className="value">
            {usd(spend.monthUsd)} <span className="small muted">/ {usd(s.spendCaps.perMonthUsd)}</span>
          </div>
          <Bar value={spend.monthUsd} max={s.spendCaps.perMonthUsd} />
        </div>
        <div className="stat">
          <div className="label">Per-run cap</div>
          <div className="value">{usd(s.spendCaps.perRunUsd)}</div>
        </div>
        <div className="stat">
          <div className="label">Ad spend this month</div>
          <div className="value">
            $0.00 <span className="small muted">/ {usd(s.adBudgetMonthlyUsd)}</span>
          </div>
          <div className="small muted">Paid ads are off (M4+).</div>
        </div>
        <div className="stat">
          <div className="label">Out-of-pocket cap</div>
          <div className="value">$100</div>
          <div className="small muted">Hosting, domains and ads count toward it (M2+).</div>
        </div>
      </div>
      {!spend.ok && (
        <p className="banner warn" style={{ marginTop: 12 }}>
          {spend.reason} — API-billed harnesses are paused until it resets.
        </p>
      )}
      <div className="grid-2" style={{ marginTop: 16 }}>
        <Breakdown title="By harness — today" rows={spendBreakdown(database, "harness", startOfLocalDay(now))} keyLabel="Harness" />
        <Breakdown title="By harness — this month" rows={spendBreakdown(database, "harness", month)} keyLabel="Harness" />
        <Breakdown title="By stage — this month" rows={spendBreakdown(database, "stage", month)} keyLabel="Stage" />
        <Breakdown title="By day — last 14 days" rows={spendBreakdown(database, "day", twoWeeks)} keyLabel="Day" />
      </div>
    </>
  );
}
