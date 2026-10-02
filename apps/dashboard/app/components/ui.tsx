/** Presentational building blocks (server-safe: no hooks). Interactive pieces live in client.tsx / shell.tsx. */
import Link from "next/link";
import { Check, ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleX, Info, Minus, TriangleAlert, type LucideIcon } from "lucide-react";
import { HARNESS_STATUS, JOB_STATUS, RUN_STATUS, STATE_META, STEPS, stepIndex, type Tone } from "../../lib/meta";

const TONE_ICON: Record<Tone, LucideIcon> = { good: CircleCheck, warn: TriangleAlert, crit: CircleX, info: Info, muted: CircleDashed };

export function PageHeader({
  title,
  description,
  actions,
  crumbs,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  crumbs?: Array<{ href?: string; label: string }>;
}) {
  return (
    <header className="page-header">
      <div className="titles">
        {crumbs && <Crumbs items={crumbs} />}
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-desc">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Crumbs({ items }: { items: Array<{ href?: string; label: string }> }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((c, i) => (
        <span key={i} className="row-tight">
          {i > 0 && <ChevronRight size={13} aria-hidden />}
          {c.href ? <Link href={c.href}>{c.label}</Link> : <span>{c.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export function SectionHead({ title, hint, actions, id }: { title: React.ReactNode; hint?: React.ReactNode; actions?: React.ReactNode; id?: string }) {
  return (
    <div className="section-head" id={id}>
      <h2 className="section-title">{title}</h2>
      {hint && <span className="hint">{hint}</span>}
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  hint,
  actions,
  footer,
  children,
  className = "",
  bodyClassName = "card-body",
  id,
}: {
  title?: React.ReactNode;
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section className={`card ${className}`} id={id}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h3>{title}</h3>}
          {hint && <span className="hint">{hint}</span>}
          {actions && <div className="actions">{actions}</div>}
        </div>
      )}
      {children !== undefined && children !== null && <div className={bodyClassName}>{children}</div>}
      {footer && <div className="card-foot">{footer}</div>}
    </section>
  );
}

export function Pill({ tone, icon: Icon, children, title, className = "" }: { tone?: Tone | "plain" | "ink"; icon?: LucideIcon; children: React.ReactNode; title?: string; className?: string }) {
  return (
    <span className={`pill ${tone && tone !== "muted" ? tone : ""} ${className}`} title={title}>
      {Icon && <Icon aria-hidden />}
      {children}
    </span>
  );
}

/** Colored icon + label (status never relies on color alone). */
export function Status({ tone, children, icon, title }: { tone: Tone; children: React.ReactNode; icon?: LucideIcon; title?: string }) {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <span className={`status ${tone}`} title={title}>
      <Icon aria-hidden />
      {children}
    </span>
  );
}

export function StatePill({ state, size }: { state: string; size?: "lg" }) {
  const m = STATE_META[state];
  return (
    <span className={`pill ${size === "lg" ? "lg" : ""}`} title={m?.desc}>
      <span className="state-dot" style={{ background: m?.color ?? "var(--axis)" }} aria-hidden />
      {m?.label ?? state}
    </span>
  );
}

export function StateDot({ state }: { state: string }) {
  const m = STATE_META[state];
  return <span className="state-dot" style={{ background: m?.color ?? "var(--axis)" }} title={m?.label} aria-hidden />;
}

export function JobStatus({ status }: { status: string }) {
  const m = JOB_STATUS[status] ?? { label: status, tone: "muted" as Tone };
  if (status === "running") {
    return (
      <span className="status info">
        <span className="dot running" aria-hidden />
        {m.label}
      </span>
    );
  }
  return <Status tone={m.tone}>{m.label}</Status>;
}

export function RunStatus({ status, detail }: { status: string; detail?: string | null }) {
  const m = RUN_STATUS[status] ?? { label: status, tone: "muted" as Tone };
  if (status === "running") {
    return (
      <span className="status info">
        <span className="dot running" aria-hidden />
        Running
      </span>
    );
  }
  return (
    <Status tone={m.tone} title={detail ?? undefined}>
      {m.label}
      {detail ? <span className="faint">· {detail}</span> : null}
    </Status>
  );
}

export function HarnessStatus({ status, busy, label }: { status: string; busy?: number; label?: string }) {
  const m = HARNESS_STATUS[status] ?? { label: status.replace(/_/g, " "), tone: "muted" as Tone };
  if (status === "available" && busy) {
    return (
      <span className="status info">
        <span className="dot running" aria-hidden />
        {label ?? "Running a job"}
      </span>
    );
  }
  return <Status tone={m.tone}>{label ?? m.label}</Status>;
}

export function EmptyState({ icon: Icon = CircleDashed, title, children, action, compact }: { icon?: LucideIcon; title: string; children?: React.ReactNode; action?: React.ReactNode; compact?: boolean }) {
  return (
    <div className={`empty ${compact ? "compact" : ""}`}>
      <div className="empty-icon">
        <Icon aria-hidden />
      </div>
      <div className="empty-title">{title}</div>
      {children && <div className="empty-desc">{children}</div>}
      {action}
    </div>
  );
}

export function Callout({ tone, title, icon, children }: { tone?: Tone; title?: React.ReactNode; icon?: LucideIcon; children?: React.ReactNode }) {
  const Icon = icon ?? (tone ? TONE_ICON[tone] : Info);
  return (
    <div className={`callout ${tone && tone !== "muted" ? tone : ""}`} role={tone === "crit" ? "alert" : undefined}>
      <Icon aria-hidden />
      <div>
        {title && <div className="callout-title">{title}</div>}
        {children}
      </div>
    </div>
  );
}

export function Kpi({
  label,
  icon: Icon,
  value,
  unit,
  sub,
  children,
}: {
  label: React.ReactNode;
  icon?: LucideIcon;
  value: React.ReactNode;
  unit?: string;
  sub?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="kpi">
      <div className="kpi-label">
        {Icon && <Icon aria-hidden />}
        {label}
      </div>
      <div className="kpi-value">
        {value}
        {unit && <span className="unit">{unit}</span>}
      </div>
      {sub && <div className="kpi-sub">{sub}</div>}
      {children}
    </div>
  );
}

/**
 * A ratio against a number. kind "limit" (usage vs a cap): amber from 80%, red at 100%. kind "goal" (progress toward
 * a target): green once reached. The track is a lighter step of the fill.
 */
export function Meter({ value, max, label, kind = "limit" }: { value: number; max: number; label?: string; kind?: "limit" | "goal" }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const tone = kind === "goal" ? (pct >= 100 ? "done" : "") : pct >= 100 ? "crit" : pct >= 80 ? "warn" : "";
  return (
    <div className={`meter ${tone}`} role="meter" aria-valuenow={Math.round(value * 100) / 100} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

export function ScoreBars({ score }: { score: number | null | undefined }) {
  const n = score == null ? 0 : Math.round(score);
  return (
    <span className="score" title={score == null ? "No score yet" : `Overall score ${score.toFixed(1)} of 5`}>
      <span className="score-bars" aria-hidden>
        {[1, 2, 3, 4, 5].map((i) => (
          <i key={i} className={i <= n ? "on" : ""} />
        ))}
      </span>
      {score == null ? <span className="faint">—</span> : score.toFixed(1)}
    </span>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export interface TabItem {
  href: string;
  label: string;
  active?: boolean;
  count?: number | null;
  disabled?: string;
  badge?: React.ReactNode;
}

export function Tabs({ items, label }: { items: TabItem[]; label: string }) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((t) =>
        t.disabled ? (
          <span key={t.label} className="tab disabled" title={t.disabled}>
            {t.label}
            <span className="pill plain">{t.disabled}</span>
          </span>
        ) : (
          <Link key={t.label} href={t.href} className={`tab ${t.active ? "active" : ""}`} aria-current={t.active ? "page" : undefined} scroll={false}>
            {t.label}
            {t.count != null && <span className="count">{t.count}</span>}
            {t.badge}
          </Link>
        ),
      )}
    </nav>
  );
}

/** Where an opportunity is in the pipeline. `stoppedAt` marks the step a killed / parked opportunity left from. */
export function Stepper({ state, stoppedAt }: { state: string; stoppedAt?: string | null }) {
  const stopped = state === "KILLED" || state === "PARKED";
  const at = stepIndex(stopped ? stoppedAt : state);
  return (
    <ol className="stepper" aria-label="Pipeline progress">
      {STEPS.map((s, i) => {
        const cls = i < at ? "done" : i === at ? (state === "KILLED" ? "stopped" : state === "PARKED" ? "paused" : "current") : "";
        return (
          <li key={s.key} className={`step ${cls}`} aria-current={i === at ? "step" : undefined}>
            <div className="step-track">
              <span className="step-dot" />
              <span className="step-line" />
            </div>
            <span className="step-label">
              {s.label}
              {i === at && stopped && <span className="step-note">{state === "KILLED" ? "killed here" : "parked here"}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function CheckItem({ ok, children, note }: { ok: boolean | null | undefined; children: React.ReactNode; note?: React.ReactNode }) {
  const cls = ok == null ? "na" : ok ? "ok" : "no";
  const Icon = ok == null ? Minus : ok ? CircleCheck : CircleX;
  return (
    <li className={cls}>
      <Icon aria-label={ok == null ? "not checked" : ok ? "pass" : "fail"} />
      <span>
        {children}
        {note && <span className="note">{note}</span>}
      </span>
    </li>
  );
}

export function YesNo({ value, yes = "Yes", no = "No" }: { value: boolean | null | undefined; yes?: string; no?: string }) {
  if (value == null) return <span className="faint">—</span>;
  return value ? (
    <Status tone="good" icon={Check}>
      {yes}
    </Status>
  ) : (
    <Status tone="crit" icon={CircleAlert}>
      {no}
    </Status>
  );
}

/** A thin horizontal bar for table cells (single series: slot-1 color). */
export function InlineBar({ value, max, label }: { value: number; max: number; label?: string }) {
  const pct = max > 0 ? Math.max(value > 0 ? 3 : 0, (value / max) * 100) : 0;
  return (
    <div className="inline-bar" title={label} aria-hidden>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

/** A link that opens outside the dashboard (sources, threads, published pages). */
export function OutLink({ href, children, className = "link" }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {children}
    </a>
  );
}
