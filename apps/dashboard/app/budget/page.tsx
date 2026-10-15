import Link from "next/link";
import { CalendarDays, Coins, Megaphone, Timer } from "lucide-react";
import { checkGlobalSpend, getSettings, spendBreakdown, startOfLocalDay, startOfLocalMonth, type SpendRow } from "@oe/core";
import { AutoRefresh } from "../components/client";
import { Callout, Card, EmptyState, InlineBar, Kpi, Meter, PageHeader } from "../components/ui";
import { db } from "../../lib/db";
import { minutes, num, usd } from "../../lib/format";
import { stageLabel } from "../../lib/meta";
import { BudgetChart, type DayRow } from "./chart";

export const metadata = { title: "Budget" };

function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function Breakdown({ title, rows, label, hint }: { title: string; rows: SpendRow[]; label: (k: string) => string; hint?: string }) {
  const maxTime = Math.max(1e-9, ...rows.map((r) => r.minutes));
  return (
    <Card title={title} hint={hint} bodyClassName="">
      {rows.length === 0 ? (
        <EmptyState compact title="No runs in this period" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{title.startsWith("By stage") ? "Stage" : "Harness"}</th>
                <th style={{ width: "26%" }}>Agent time</th>
                <th className="num">Runs</th>
                <th className="num">Tokens</th>
                <th className="num">Real USD</th>
                <th className="num">Notional</th>
              </tr>
            </thead>
            <tbody>
              {[...rows]
                .sort((a, b) => b.minutes - a.minutes)
                .map((r) => (
                  <tr key={r.key}>
                    <td style={{ fontWeight: 500 }}>{label(r.key)}</td>
                    <td>
                      <div className="row" style={{ flexWrap: "nowrap" }}>
                        <InlineBar value={r.minutes} max={maxTime} />
                        <span className="tabular faint xs nowrap">{minutes(r.minutes)}</span>
                      </div>
                    </td>
                    <td className="num">{r.runs}</td>
                    <td className="num">{num(r.tokens)}</td>
                    <td className="num">{usd(r.usdReal, 2)}</td>
                    <td className="num faint">{r.usdNotional ? `≈${usd(r.usdNotional, 2)}` : "—"}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default async function BudgetPage() {
  const database = await db();
  const s = getSettings(database);
  const now = new Date();
  const spend = checkGlobalSpend(database, s, now);
  const today = spendBreakdown(database, "harness", startOfLocalDay(now));
  const todayMinutes = today.reduce((t, r) => t + r.minutes, 0);
  const todayRuns = today.reduce((t, r) => t + r.runs, 0);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13);
  const byDay = new Map(spendBreakdown(database, "day", start).map((r) => [r.key, r]));
  const days: DayRow[] = Array.from({ length: 14 }, (_, i) => {
    const d = localDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const r = byDay.get(d);
    return { day: d, usdReal: r?.usdReal ?? 0, usdNotional: r?.usdNotional ?? 0, minutes: r?.minutes ?? 0, runs: r?.runs ?? 0, tokens: r?.tokens ?? 0 };
  });
  const anyReal = days.some((d) => d.usdReal > 0);
  const month = startOfLocalMonth(now);

  return (
    <div className="page">
      <AutoRefresh ms={8000} />
      <PageHeader crumbs={[{ href: "/settings", label: "Settings" }]}
        title="Budget"
        description="Real USD comes from API-billed harnesses and counts toward the caps. Subscription harnesses report a notional price that isn't money spent; they're limited by their own quota instead."
        actions={
          <Link href="/settings/spending" className="btn">
            Change the caps
          </Link>
        }
      />
      <div className="stack-lg">
        {!spend.ok && (
          <Callout tone="crit" title="A spend cap is reached">
            {spend.reason}. API-billed harnesses are paused until it resets.
          </Callout>
        )}
        <div className="kpis">
          <Kpi label="Spent today" icon={Coins} value={usd(spend.dayUsd)} sub={`of ${usd(s.spendCaps.perDayUsd)} per day · ${usd(s.spendCaps.perRunUsd)} per run`}>
            <Meter value={spend.dayUsd} max={s.spendCaps.perDayUsd} label="Today's spend against the daily cap" />
          </Kpi>
          <Kpi label="This month" icon={CalendarDays} value={usd(spend.monthUsd)} sub={`of ${usd(s.spendCaps.perMonthUsd)} per month`}>
            <Meter value={spend.monthUsd} max={s.spendCaps.perMonthUsd} label="This month's spend against the monthly cap" />
          </Kpi>
          <Kpi label="Agent time today" icon={Timer} value={minutes(todayMinutes)} sub={`${todayRuns} run${todayRuns === 1 ? "" : "s"} across ${today.length} harness${today.length === 1 ? "" : "es"}`} />
          <Kpi label="Ads this month" icon={Megaphone} value="$0.00" sub={s.adBudgetMonthlyUsd > 0 ? `of ${usd(s.adBudgetMonthlyUsd)} budget` : "Paid ads are off (budget $0)"} />
        </div>
        <BudgetChart rows={days} initial={anyReal ? "usdReal" : "minutes"} />
        <div className="grid-2">
          <Breakdown title="By harness" hint="this month" rows={spendBreakdown(database, "harness", month)} label={(k) => k} />
          <Breakdown title="By stage" hint="this month" rows={spendBreakdown(database, "stage", month)} label={(k) => stageLabel(k)} />
        </div>
        <p className="faint xs">Concepts must also start under $100 in total (hosting, domains and ads included). Nothing in M2 costs money: landing pages and the edge run on Cloudflare's free tier.</p>
      </div>
    </div>
  );
}
