import type { Metadata } from "next";
import Link from "next/link";
import { allHarnessStatuses, getSettings, listJobs, listNotifications } from "@oe/core";
import { markAllNotificationsRead, runScout, toggleKillSwitch } from "./actions";
import { KillSwitchButton, Nav, NotificationsMenu, SubmitButton } from "./components/client";
import { db, isDemo } from "../lib/db";
import { until } from "../lib/format";
import "./globals.css";

export const metadata: Metadata = {
  title: "Opportunity Engine",
  description: "Local dashboard: scout, verify, test and build market opportunities",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const database = await db();
  const s = getSettings(database);
  const notifications = listNotifications(database, { limit: 20 });
  const statuses = allHarnessStatuses(database, s).filter((h) => s.harnessPriority.includes(h.id) && h.status !== "no_adapter");
  const available = statuses.filter((h) => h.status === "available");
  const nextFree = statuses.filter((h) => h.until).map((h) => h.until!).sort()[0];
  const blocked = listJobs(database, { statuses: ["blocked_no_harness"] });

  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            Opportunity Engine
          </Link>
          <Nav />
          <div className="topbar-actions">
            <form action={runScout}>
              <SubmitButton className="primary" pendingText="Queuing…">
                ▶ Run scout
              </SubmitButton>
            </form>
            <NotificationsMenu items={notifications} markAllRead={markAllNotificationsRead} />
            <KillSwitchButton engaged={s.killSwitch.engaged} toggle={toggleKillSwitch} />
          </div>
        </header>
        {s.killSwitch.engaged && (
          <div className="banner bad">KILL SWITCH ENGAGED — every job is paused and no agent will run until you resume.</div>
        )}
        {!s.killSwitch.engaged && available.length === 0 && (
          <div className="banner warn">
            No harness is available right now.{nextFree ? ` Next one frees up ${until(nextFree)}.` : " Check the Harnesses panel."}
            {blocked.length > 0 && ` ${blocked.length} job(s) waiting.`}
            <Link href="/harnesses">Harnesses →</Link>
          </div>
        )}
        {isDemo() && <div className="banner info">Demo mode: fake harnesses replay recorded runs. No tokens are spent and nothing is fetched.</div>}
        <main>{children}</main>
      </body>
    </html>
  );
}
