import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import Link from "next/link";
import Script from "next/script";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { CirclePause, TriangleAlert } from "lucide-react";
import { allHarnessStatuses, getSettings, listJobs, listNotifications, listOpportunities } from "@oe/core";
import { markAllNotificationsRead, runScout, toggleKillSwitch } from "./actions";
import { ResumeButton, Shell } from "./components/shell";
import { reelReviewQueue } from "@oe/stages";
import { attentionItems } from "../lib/attention";
import { db, isDemo } from "../lib/db";
import { until } from "../lib/format";
import "./globals.css";
import Loading from "./loading";

export const metadata: Metadata = {
  title: { default: "Opportunity Engine", template: "%s · Opportunity Engine" },
  description: "Scout, verify, test and build market opportunities — locally, with your approval at every gate.",
  appleWebApp: { capable: true, title: "Opportunities", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

/** Edge to edge on phones (the chrome pads itself with the safe-area insets); the bars follow the theme. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f5" },
    { media: "(prefers-color-scheme: dark)", color: "#0f0f0e" },
  ],
};

/** Applies a stored light/dark choice before the first paint (no flash). "System" leaves it to the media query. */
const THEME_SCRIPT = `try{var t=localStorage.getItem('oe-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <body>
        <Script id="oe-theme" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <Suspense fallback={<Loading />}>
          <DashboardShell>{children}</DashboardShell>
        </Suspense>
      </body>
    </html>
  );
}

/** SQLite stays request-bound; only the document shell is prerendered. */
async function DashboardShell({ children }: { children: React.ReactNode }) {
  const database = await db();
  const s = getSettings(database);
  const statuses = allHarnessStatuses(database, s);
  const ranked = s.harnessPriority.map((id) => statuses.find((h) => h.id === id)).filter((h) => h && h.status !== "no_adapter") as typeof statuses;
  const available = ranked.filter((h) => h.status === "available");
  const nextFree = ranked.filter((h) => h.until).map((h) => h.until!).sort()[0];
  const blocked = listJobs(database, { statuses: ["blocked_no_harness"] });
  const running = listJobs(database, { statuses: ["running"] });
  const attention = attentionItems(database, s);
  const harnessIssue = ranked.some((h) => ["not_installed", "not_authenticated", "cooling_down", "capped"].includes(h.status));

  const banner = s.killSwitch.engaged ? (
    <div className="sysbar crit" role="alert">
      <CirclePause size={16} aria-hidden />
      <strong>Everything is paused.</strong>
      <span>No agent runs until you resume. Queued work stays queued.</span>
      <ResumeButton toggle={toggleKillSwitch} />
    </div>
  ) : available.length === 0 && ranked.length > 0 ? (
    <div className="sysbar warn" role="status">
      <TriangleAlert size={16} aria-hidden />
      <span>
        <strong>No harness is available.</strong> {nextFree ? `The next one frees up ${until(nextFree)}.` : "Check the Harnesses page."}
        {blocked.length > 0 && ` ${blocked.length} job${blocked.length === 1 ? " is" : "s are"} waiting.`}
      </span>
      <Link href="/harnesses" className="btn sm end">
        Open Harnesses
      </Link>
    </div>
  ) : null;

  return (
    <Shell
      banner={banner}
      counts={{ attention: attention.length, running: running.length, reels: reelReviewQueue(database).length }}
      harnessIssue={harnessIssue}
      harnesses={ranked.map((h) => ({ id: h.id, label: h.label, status: h.status, busy: h.busy, until: h.until ?? null }))}
      notifications={listNotifications(database, { limit: 25 }).map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body ?? "",
        link: n.link,
        createdAt: n.createdAt,
        readAt: n.readAt,
      }))}
      killSwitch={s.killSwitch.engaged}
      demo={isDemo()}
      opportunities={listOpportunities(database).map((o) => ({ id: o.id, title: o.title, state: o.state }))}
      runScout={runScout}
      toggleKillSwitch={toggleKillSwitch}
      markAllRead={markAllNotificationsRead}
    >
      {children}
    </Shell>
  );
}
