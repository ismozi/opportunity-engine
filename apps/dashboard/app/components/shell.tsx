"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Activity,
  ArrowLeft,
  Bell,
  CirclePause,
  Cpu,
  FileText,
  LoaderCircle,
  Megaphone,
  Clapperboard,
  Monitor,
  Moon,
  Play,
  Radar,
  Search,
  Settings,
  SquareKanban,
  Sun,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { HARNESS_STATUS, STATE_META } from "../../lib/meta";
import { ago, until } from "../../lib/format";
import { Dialog, Toaster, toast } from "./client";
import { AppMarker, FreshOnReturn, haptic, PullToRefresh, SystemBars } from "./feel";
import { TabLink } from "./tab-link";
import { TabIcon } from "./tab-icon";

export interface NotificationView {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface ShellHarness {
  id: string;
  label: string;
  status: string;
  busy: number;
  until: string | null;
}

export interface ShellProps {
  children: React.ReactNode;
  banner?: React.ReactNode;
  counts: { attention: number; running: number; reels: number };
  harnessIssue: boolean;
  harnesses: ShellHarness[];
  notifications: NotificationView[];
  killSwitch: boolean;
  demo: boolean;
  opportunities: Array<{ id: number; title: string; state: string }>;
  runScout: (count?: number) => Promise<void>;
  toggleKillSwitch: (engaged: boolean) => Promise<void>;
  markAllRead: () => Promise<void>;
}

/** Scout runs one click can start (`MAX_SCOUT_BATCH` in @oe/stages caps it server-side). */
const SCOUT_COUNTS = [1, 2, 3, 4, 5];

export function LogoMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2.5 11.5 6 8l2.5 2.5L12.5 6" />
      <circle cx="13" cy="5" r="1.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

const NAV: Array<{ href: string; label: string; icon: LucideIcon; key: "pipeline" | "pitches" | "reels" | "jobs" | "budget" | "coverage" }> = [
  { href: "/reels", label: "Reels", icon: Clapperboard, key: "reels" },
  { href: "/pipeline", label: "Pipeline", icon: SquareKanban, key: "pipeline" },
  { href: "/pitches", label: "Ideas", icon: Megaphone, key: "pitches" },
  { href: "/jobs", label: "Jobs", icon: Activity, key: "jobs" },
  { href: "/budget", label: "Budget", icon: Wallet, key: "budget" },
  { href: "/coverage", label: "Coverage", icon: Radar, key: "coverage" },
];
const CONFIGURE: Array<{ href: string; label: string; icon: LucideIcon; key: "harnesses" | "prompts" | "settings" }> = [
  { href: "/harnesses", label: "Harnesses", icon: Cpu, key: "harnesses" },
  { href: "/prompts", label: "Prompts", icon: FileText, key: "prompts" },
  { href: "/settings", label: "Settings", icon: Settings, key: "settings" },
];

/** The phone's tab bar: the four screens you live in, and everything else behind "More" (the sidebar as a sheet). */
const TABS = NAV.filter((n) => ["pipeline", "pitches", "reels", "jobs"].includes(n.key));

/** Detail screens get a back button in the phone's top bar instead of the brand, pointing at their list. */
function parentOf(path: string): { href: string; label: string } | null {
  const m = /^\/(pitches|opportunities|jobs|prompts)\/[^/]+/.exec(path);
  if (!m) return null;
  return { pitches: { href: "/pitches", label: "Ideas" }, opportunities: { href: "/pipeline", label: "Pipeline" }, jobs: { href: "/jobs", label: "Jobs" }, prompts: { href: "/prompts", label: "Prompts" } }[m[1] as "pitches"];
}

function isActive(path: string, href: string): boolean {
  if (href === "/pipeline") return path === "/pipeline" || path.startsWith("/opportunities");
  return path === href || path.startsWith(`${href}/`);
}

// ─────────────────────────── theme ───────────────────────────

type ThemePref = "system" | "light" | "dark";

function useTheme(): [ThemePref, (t: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>("system");
  useEffect(() => {
    try {
      const t = localStorage.getItem("oe-theme");
      if (t === "light" || t === "dark") setPref(t);
    } catch {
      // storage blocked: stay on the system theme
    }
  }, []);
  const set = useCallback((t: ThemePref) => {
    setPref(t);
    const root = document.documentElement;
    if (t === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", t);
    try {
      if (t === "system") localStorage.removeItem("oe-theme");
      else localStorage.setItem("oe-theme", t);
    } catch {
      // ignore
    }
  }, []);
  return [pref, set];
}

const THEME_NEXT: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };
const THEME_ICON: Record<ThemePref, LucideIcon> = { system: Monitor, light: Sun, dark: Moon };
const THEME_LABEL: Record<ThemePref, string> = { system: "Theme: follows the system", light: "Theme: light", dark: "Theme: dark" };

// ─────────────────────────── shell ───────────────────────────

export function Shell(props: ShellProps) {
  const { children, banner, counts, harnessIssue, harnesses, notifications, killSwitch, demo, opportunities, runScout, toggleKillSwitch, markAllRead } = props;
  const path = usePathname();
  const [navOpen, setNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const [scoutPending, startScout] = useTransition();

  useEffect(() => {
    setNavOpen(false);
    inAppNavigations++;
  }, [path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key === "Escape") {
        setNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [scoutCount, setScoutCount] = useState(1);
  const scout = () => startScout(async () => runScout(scoutCount));
  const ThemeIcon = THEME_ICON[theme];

  return (
    <div className={/^\/opportunities\/\d+\/chat$/.test(path) ? "app chat-shell" : "app"}>
      {navOpen && <div className="sidebar-scrim" onClick={() => setNavOpen(false)} aria-hidden />}
      <aside className={`sidebar ${navOpen ? "open" : ""}`} aria-label="Main">
        <Link href="/" className="brand">
          <span className="brand-mark">
            <LogoMark />
          </span>
          <span className="brand-text">
            Opportunity Engine
            {demo && (
              <span className="brand-sub" title="Fake harnesses replay recorded runs. No tokens are spent and nothing is fetched.">
                <span className="dot info" aria-hidden style={{ width: 6, height: 6 }} />
                Demo mode · no tokens spent
              </span>
            )}
          </span>
        </Link>
        <div className="stack-sm" style={{ marginBottom: 10 }}>
          <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
            <button type="button" className="btn primary block" onClick={scout} disabled={scoutPending || killSwitch} title={killSwitch ? "Everything is paused" : "Research new opportunities (uses agent quota)"} style={{ flex: 1, minWidth: 0 }}>
              {scoutPending ? <LoaderCircle className="spin" aria-hidden /> : <Play aria-hidden />}
              {scoutCount > 1 ? `Run ${scoutCount} scouts` : "Run scout"}
            </button>
            <select
              className="select"
              aria-label="Scout runs to start"
              title="Scout runs to start side by side (each uses agent quota; how many run at once is set on the Harnesses page)"
              value={scoutCount}
              onChange={(e) => setScoutCount(Number(e.target.value))}
              disabled={scoutPending || killSwitch}
              style={{ width: 64, flex: "none" }}
            >
              {SCOUT_COUNTS.map((n) => (
                <option key={n} value={n}>
                  ×{n}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn block" onClick={() => setPaletteOpen(true)} style={{ justifyContent: "flex-start", color: "var(--text-3)" }}>
            <Search aria-hidden />
            Search or jump to…
            <span className="kbd">⌘K</span>
          </button>
        </div>
        <nav className="nav">
          {NAV.map((n) => {
            const active = isActive(path, n.href);
            return (
              <TabLink key={n.href} href={n.href} className={`nav-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
                <n.icon size={16} aria-hidden />
                {n.label}
                {n.key === "pipeline" && counts.attention > 0 && (
                  <span className="nav-count attention" title={`${counts.attention} item(s) need you`}>
                    {counts.attention}
                  </span>
                )}
                {n.key === "reels" && counts.reels > 0 && (
                  <span className="nav-count attention" title={`${counts.reels} idea${counts.reels === 1 ? "" : "s"} waiting in Reels`}>
                    {counts.reels}
                  </span>
                )}
                {n.key === "jobs" && counts.running > 0 && (
                  <span className="nav-count" title={`${counts.running} running`}>
                    <span className="dot running" aria-hidden />
                    {counts.running}
                  </span>
                )}
              </TabLink>
            );
          })}
          <div className="nav-label">Configure</div>
          {CONFIGURE.map((n) => {
            const active = isActive(path, n.href);
            return (
              <TabLink key={n.href} href={n.href} className={`nav-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
                <n.icon size={16} aria-hidden />
                {n.label}
                {n.key === "harnesses" && harnessIssue && <span className="nav-count" title="A harness needs attention"><span className="dot warn" aria-hidden /></span>}
              </TabLink>
            );
          })}
        </nav>

        <div className="sidebar-section">
          <div className="nav-label" style={{ paddingTop: 0 }}>
            Harnesses
          </div>
          {harnesses.length === 0 && <div className="sidebar-harness faint">None in the priority list</div>}
          {harnesses.map((h) => {
            const m = HARNESS_STATUS[h.status] ?? { label: h.status, tone: "muted" };
            const state = h.status === "available" ? (h.busy ? "running" : "ready") : h.until ? `${m.label.toLowerCase()} · ${until(h.until)}` : m.label.toLowerCase();
            return (
              <Link key={h.id} href="/harnesses" className="sidebar-harness" title={`${h.label}: ${state}`}>
                <span className={`dot ${h.status === "available" ? (h.busy ? "running" : "good") : m.tone === "crit" ? "crit" : m.tone === "warn" ? "warn" : "muted"}`} aria-hidden />
                <span className="truncate">{h.label}</span>
                <span className="state">{state}</span>
              </Link>
            );
          })}
          <div className="sidebar-footer">
            <Notifications items={notifications} markAllRead={markAllRead} />
            <button type="button" className="btn ghost icon sm" onClick={() => setTheme(THEME_NEXT[theme])} aria-label={THEME_LABEL[theme]} data-tip={THEME_LABEL[theme]} data-tip-pos="start" suppressHydrationWarning>
              <ThemeIcon aria-hidden />
            </button>
            <span className="spacer" />
            <PauseAll engaged={killSwitch} toggle={toggleKillSwitch} />
          </div>
        </div>
      </aside>

      <div className="main">
        <MobileBar path={path} attention={counts.attention} onSearch={() => setPaletteOpen(true)} />
        {banner}
        {children}
      </div>

      <TabBar path={path} counts={counts} onMore={() => (haptic("tick"), setNavOpen(true))} moreOpen={navOpen} />
      <PullToRefresh />
      <SystemBars />
      <AppMarker />
      <FreshOnReturn />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        opportunities={opportunities}
        killSwitch={killSwitch}
        onScout={scout}
        onToggleKill={() => toggleKillSwitch(!killSwitch).then(() => toast({ title: killSwitch ? "Resumed" : "Everything is paused" }))}
        onTheme={setTheme}
      />
      <Toaster />
    </div>
  );
}

// ─────────────────────────── phone chrome ───────────────────────────

/** Screens seen since the dashboard loaded: Back only walks history that stays inside it. */
let inAppNavigations = 0;

function MobileBar({ path, attention, onSearch }: { path: string; attention: number; onSearch: () => void }) {
  const router = useRouter();
  const parent = parentOf(path);
  const back = () => {
    haptic("tick");
    // Back through history when we came from inside the dashboard (keeps scroll positions), else up to the list.
    if (inAppNavigations > 1) router.back();
    else if (parent) router.push(parent.href, { transitionTypes: ["nav-back"] });
  };
  return (
    <div className="mobile-bar">
      {parent ? (
        <button type="button" className="mobile-back" onClick={back} aria-label={`Back to ${parent.label}`}>
          <ArrowLeft aria-hidden />
          <span>{parent.label}</span>
        </button>
      ) : (
        <Link href="/" className="row-tight mobile-brand">
          <span className="brand-mark" style={{ width: 24, height: 24 }}>
            <LogoMark size={14} />
          </span>
          Opportunity Engine
        </Link>
      )}
      <span className="spacer" />
      <button type="button" className="btn ghost icon" aria-label="Search" onClick={onSearch}>
        <Search aria-hidden />
      </button>
      {attention > 0 && (
        <Link href="/pipeline" className="nav-count attention pop" key={attention} title="Needs you">
          {attention}
        </Link>
      )}
    </div>
  );
}

function TabBar({ path, counts, onMore, moreOpen }: { path: string; counts: ShellProps["counts"]; onMore: () => void; moreOpen: boolean }) {
  const at = TABS.findIndex((t) => isActive(path, t.href));
  const index = moreOpen ? TABS.length : at < 0 ? TABS.length : at;
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((t, i) => {
        const active = i === index;
        const badge = t.key === "reels" ? counts.reels : t.key === "pipeline" ? counts.attention : 0;
        return (
          <TabLink
            key={t.href}
            href={t.href}
            className={`tab ${active ? "active" : ""}`}
            aria-label={t.label}
            aria-current={active ? "page" : undefined}
            transitionTypes={["nav-tab"]}
            onClick={() => haptic("tick")}
          >
            <span className="tab-icon">
              <TabIcon kind={t.key as "reels" | "pipeline" | "pitches" | "jobs"} active={active} />
              {badge > 0 && <span className="tab-notice" role="img" aria-label={`${badge} ${t.key === "reels" ? "ideas waiting" : "items need you"}`} />}
              {t.key === "jobs" && counts.running > 0 && <span className="tab-live" aria-label={`${counts.running} running`} />}
            </span>
          </TabLink>
        );
      })}
      <button type="button" className={`tab ${index === TABS.length ? "active" : ""}`} onClick={onMore} aria-label="More: everything else" aria-expanded={moreOpen}>
        <span className="tab-icon">
          <TabIcon kind="more" active={index === TABS.length} />
        </span>
      </button>
    </nav>
  );
}

// ─────────────────────────── kill switch ───────────────────────────

function PauseAll({ engaged, toggle }: { engaged: boolean; toggle: (engaged: boolean) => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  if (engaged) {
    return (
      <button type="button" className="btn primary sm" disabled={pending} onClick={() => start(async () => toggle(false))} title="Resume every job">
        {pending ? <LoaderCircle className="spin" aria-hidden /> : <Play aria-hidden />}
        Resume
      </button>
    );
  }
  return (
    <>
      <button type="button" className="btn danger-ghost sm" onClick={() => setAsking(true)} title="Kill switch: stop every agent now">
        <CirclePause aria-hidden />
        Pause all
      </button>
      <Dialog
        open={asking}
        onClose={() => !pending && setAsking(false)}
        title="Pause everything?"
        description="Every running agent is stopped right away and no job starts until you resume. Queued work stays queued."
        footer={
          <>
            <button type="button" className="btn" onClick={() => setAsking(false)} disabled={pending}>
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              disabled={pending}
              autoFocus
              onClick={() =>
                start(async () => {
                  await toggle(true);
                  setAsking(false);
                  toast({ title: "Everything is paused", description: "Resume from the banner or the sidebar." });
                })
              }
            >
              {pending && <LoaderCircle className="spin" aria-hidden />}
              Pause everything
            </button>
          </>
        }
      />
    </>
  );
}

/** The Resume button inside the red kill-switch banner. */
export function ResumeButton({ toggle }: { toggle: (engaged: boolean) => Promise<void> }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn on-dark sm end" disabled={pending} onClick={() => start(async () => toggle(false))}>
      {pending ? <LoaderCircle className="spin" aria-hidden /> : <Play aria-hidden />}
      Resume all jobs
    </button>
  );
}

// ─────────────────────────── notifications ───────────────────────────

const NOTIF_TONE: Record<string, string> = { approval_waiting: "warn", job_failed: "crit", blocked_no_harness: "warn", all_cooling_down: "warn", info: "info" };

function Notifications({ items, markAllRead }: { items: NotificationView[]; markAllRead: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  const unread = items.filter((n) => !n.readAt).length;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="popover-anchor" ref={ref}>
      <button type="button" className="btn ghost sm" onClick={() => setOpen((o) => !o)} aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`} aria-expanded={open}>
        <Bell aria-hidden />
        {unread > 0 && <span className="tabular">{unread}</span>}
      </button>
      {open && (
        <div className="popover above left-edge notif-panel" role="dialog" aria-label="Notifications">
          <div className="notif-head">
            <strong>Notifications</strong>
            <span className="spacer" />
            {unread > 0 && (
              <button type="button" className="btn xs" disabled={pending} onClick={() => start(async () => markAllRead())}>
                Mark all read
              </button>
            )}
          </div>
          {items.length === 0 && <div className="empty compact">Nothing yet. You'll hear about approvals, failures and blocked jobs here.</div>}
          {items.map((n) => {
            const body = (
              <>
                <span className={`dot ${n.readAt ? "hollow" : (NOTIF_TONE[n.kind] ?? "info")}`} aria-hidden />
                <div>
                  <div className="title">{n.title}</div>
                  {n.body && <div className="faint" style={{ marginTop: 2 }}>{n.body}</div>}
                  <div className="faint xs" style={{ marginTop: 4 }}>
                    {ago(n.createdAt)}
                  </div>
                </div>
              </>
            );
            return n.link ? (
              <Link key={n.id} href={n.link} className="notif-item" onClick={() => setOpen(false)}>
                {body}
              </Link>
            ) : (
              <div key={n.id} className="notif-item">
                {body}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── command palette ───────────────────────────

interface Command {
  id: string;
  group: "Actions" | "Go to" | "Opportunities";
  label: string;
  hint?: string;
  icon: LucideIcon;
  keywords?: string;
  run: () => void;
  dot?: string;
}

function CommandPalette({
  open,
  onClose,
  opportunities,
  killSwitch,
  onScout,
  onToggleKill,
  onTheme,
}: {
  open: boolean;
  onClose: () => void;
  opportunities: Array<{ id: number; title: string; state: string }>;
  killSwitch: boolean;
  onScout: () => void;
  onToggleKill: () => void;
  onTheme: (t: ThemePref) => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setQ("");
      setSel(0);
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => router.push(href);
    return [
      { id: "scout", group: "Actions", label: "Run scout", hint: "research new opportunities", icon: Play, run: onScout, keywords: "start research find" },
      { id: "kill", group: "Actions", label: killSwitch ? "Resume all jobs" : "Pause all jobs", hint: "kill switch", icon: killSwitch ? Play : CirclePause, run: onToggleKill, keywords: "kill switch stop" },
      { id: "theme-light", group: "Actions", label: "Use light theme", icon: Sun, run: () => onTheme("light"), keywords: "appearance" },
      { id: "theme-dark", group: "Actions", label: "Use dark theme", icon: Moon, run: () => onTheme("dark"), keywords: "appearance" },
      { id: "theme-system", group: "Actions", label: "Follow the system theme", icon: Monitor, run: () => onTheme("system"), keywords: "appearance auto" },
      ...[...NAV, ...CONFIGURE].map((n) => ({ id: `go-${n.href}`, group: "Go to" as const, label: n.label, icon: n.icon, run: go(n.href) })),
      ...opportunities.map((o) => ({
        id: `opp-${o.id}`,
        group: "Opportunities" as const,
        label: o.title,
        hint: STATE_META[o.state]?.label ?? o.state,
        icon: SquareKanban,
        dot: STATE_META[o.state]?.color,
        keywords: `#${o.id}`,
        run: go(`/opportunities/${o.id}`),
      })),
    ];
  }, [router, opportunities, killSwitch, onScout, onToggleKill, onTheme]);

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return commands.filter((c) => c.group !== "Opportunities" || commands.indexOf(c) < 40);
    const scored = commands
      .map((c) => {
        const hay = `${c.label} ${c.keywords ?? ""} ${c.hint ?? ""}`.toLowerCase();
        const label = c.label.toLowerCase();
        const score = label.startsWith(term) ? 3 : label.includes(` ${term}`) ? 2 : hay.includes(term) ? 1 : 0;
        return { c, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored.map((x) => x.c);
  }, [q, commands]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const choose = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  let lastGroup = "";
  return (
    <dialog
      ref={ref}
      className="dialog palette"
      aria-label="Command palette"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <>
          <div className="palette-input">
            <Search aria-hidden />
            <input
              autoFocus
              placeholder="Search pages, opportunities and actions…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSel((s) => Math.min(results.length - 1, s + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSel((s) => Math.max(0, s - 1));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  choose(results[sel]);
                }
              }}
              aria-controls="palette-list"
              aria-activedescendant={results[sel] ? `cmd-${results[sel]!.id}` : undefined}
            />
            <span className="kbd">esc</span>
          </div>
          <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
            {results.length === 0 && <div className="palette-empty">No matches for “{q}”.</div>}
            {results.map((c, i) => {
              const header = c.group !== lastGroup ? c.group : null;
              lastGroup = c.group;
              return (
                <div key={c.id}>
                  {header && <div className="palette-group">{header}</div>}
                  <div
                    id={`cmd-${c.id}`}
                    role="option"
                    aria-selected={i === sel}
                    className="palette-item"
                    onMouseMove={() => setSel(i)}
                    onClick={() => choose(c)}
                  >
                    {c.dot ? <span className="state-dot" style={{ background: c.dot }} aria-hidden /> : <c.icon aria-hidden />}
                    <span className="truncate">{c.label}</span>
                    {c.hint && <span className="hint">{c.hint}</span>}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="palette-foot">
            <span>
              <span className="kbd">↑</span> <span className="kbd">↓</span> to move
            </span>
            <span>
              <span className="kbd">↵</span> to open
            </span>
            <span>
              <span className="kbd">/</span> or <span className="kbd">⌘K</span> anywhere
            </span>
          </div>
        </>
      )}
    </dialog>
  );
}
