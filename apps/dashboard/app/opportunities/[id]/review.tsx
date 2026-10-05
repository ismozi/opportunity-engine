/** What runs on an agent-written test page before your approval: the code checks and the audit, next to the approve button. */
import Link from "next/link";
import { ScanSearch, ShieldCheck } from "lucide-react";
import type { AuditSeverity, PageLanding, StoredAudit } from "@oe/core";
import { runAuditAction } from "../../actions";
import { RelTime } from "../../components/client";
import { Callout, Card, CheckItem, Pill, Status } from "../../components/ui";
import { RunJobButton } from "./actions-menu";

interface CheckReportView {
  ranAt?: string;
  errors?: string[];
  warnings?: string[];
  items?: Array<{ id: string; label: string; status: "pass" | "fail" | "warn"; detail?: string }>;
}

/** One row per check: the worst result wins; failures and warnings keep their details. */
function rows(report: CheckReportView): Array<{ label: string; status: "pass" | "fail" | "warn"; details: string[] }> {
  const by = new Map<string, { label: string; status: "pass" | "fail" | "warn"; details: string[] }>();
  const rank = { pass: 0, warn: 1, fail: 2 } as const;
  for (const i of report.items ?? []) {
    const cur = by.get(i.label) ?? { label: i.label, status: "pass" as const, details: [] };
    if (rank[i.status] > rank[cur.status]) cur.status = i.status;
    if (i.status !== "pass" && i.detail) cur.details.push(i.detail);
    else if (i.status === "pass" && cur.details.length === 0 && i.detail) cur.details = [i.detail];
    by.set(i.label, cur);
  }
  return [...by.values()].sort((a, b) => rank[b.status] - rank[a.status]);
}

export function ChecksCard({ checks }: { checks: CheckReportView | null }) {
  if (!checks?.items) {
    return (
      <Card title="Code checks" hint="not run yet">
        <p className="small muted">The checks run in a headless browser when the page is written, and again just before publishing.</p>
      </Card>
    );
  }
  const list = rows(checks);
  const failing = list.filter((r) => r.status === "fail").length;
  return (
    <Card
      title="Code checks"
      hint={checks.ranAt ? undefined : ""}
      actions={failing ? <Status tone="crit">{failing} failing</Status> : <Status tone="good">Passed</Status>}
    >
      <div className="stack-sm">
        <ul className="checklist">
          {list.map((r) => (
            <CheckItem key={r.label} ok={r.status === "fail" ? false : r.status === "pass" ? true : null} note={r.details.slice(0, 3).join(" · ") || undefined}>
              {r.label}
              {r.status === "warn" && <span className="xs faint"> · worth a look</span>}
            </CheckItem>
          ))}
        </ul>
        <p className="xs faint">
          In headless Chromium at desktop width and 375 px, light and dark, served with the real CSP against a test edge
          {checks.ranAt ? (
            <>
              {" "}
              · <RelTime iso={checks.ranAt} />
            </>
          ) : null}
          .
        </p>
      </div>
    </Card>
  );
}

const SEVERITY: Record<AuditSeverity, { tone: "crit" | "warn" | "info"; label: string }> = {
  high: { tone: "crit", label: "High" },
  medium: { tone: "warn", label: "Medium" },
  low: { tone: "info", label: "Low" },
};
const FIT: Record<string, { tone: "good" | "info" | "warn"; label: string }> = {
  made_for_it: { tone: "good", label: "Made for it" },
  adequate: { tone: "info", label: "Adequate" },
  generic: { tone: "warn", label: "Generic" },
};

export function AuditCard({
  bundleId,
  audit,
  running,
  failedJobId,
  checksFailing,
}: {
  bundleId: number;
  audit: { result: StoredAudit; createdAt: string; harnessId: string | null; model: string | null; jobId: number | null } | undefined;
  running: { id: number } | undefined;
  failedJobId: number | null;
  checksFailing: boolean;
}) {
  const again = (
    <RunJobButton className="btn sm" action={runAuditAction.bind(null, bundleId)} title="Ask an agent to read this page again and report">
      {audit ? "Audit again" : "Run the audit"}
    </RunJobButton>
  );
  if (!audit) {
    return (
      <Card title="Audit" actions={running ? <Status tone="info">Running</Status> : again}>
        {running ? (
          <p className="small muted">
            An agent is reading the page's files. Its notes appear here, and you can approve once it's done. <Link className="link" href={`/jobs/${running.id}`}>Live log</Link>
          </p>
        ) : failedJobId ? (
          <Callout tone="crit" title="The audit run failed">
            Approving waits for an audit. <Link className="link" href={`/jobs/${failedJobId}`}>See why</Link>, then run it again.
          </Callout>
        ) : (
          <p className="small muted">{checksFailing ? "The audit runs once the page passes its code checks." : "A second agent reads the page before you approve it: honesty, trademarks, how clear the disclosures are, the code, and the design."}</p>
        )}
      </Card>
    );
  }
  const r = audit.result;
  const fit = FIT[r.design_fit.verdict] ?? FIT.adequate!;
  const counts = (["high", "medium", "low"] as const).map((sev) => [sev, r.issues.filter((i) => i.severity === sev).length] as const).filter(([, n]) => n > 0);
  return (
    <Card
      title="Audit"
      actions={running ? <Status tone="info">Running again</Status> : again}
      footer={
        <span className="xs faint">
          {audit.harnessId ?? "agent"}
          {audit.model ? ` · ${audit.model}` : ""} · <RelTime iso={audit.createdAt} />
          {audit.jobId ? (
            <>
              {" "}
              · <Link className="link" href={`/jobs/${audit.jobId}`}>log</Link>
            </>
          ) : null}
        </span>
      }
    >
      <div className="stack">
        <div className="row" style={{ gap: 6 }}>
          {counts.length ? (
            counts.map(([sev, n]) => (
              <Status key={sev} tone={SEVERITY[sev].tone}>
                {n} {SEVERITY[sev].label.toLowerCase()}
              </Status>
            ))
          ) : (
            <Status tone="good" icon={ShieldCheck}>
              No issues
            </Status>
          )}
          <Pill tone={fit.tone} icon={ScanSearch} title="Does the design fit this product and its audience?">
            Design: {fit.label}
          </Pill>
        </div>
        <p className="small">{r.summary}</p>
        {r.issues.length > 0 && (
          <ol className="audit-issues">
            {r.issues.map((i, n) => (
              <li key={n} className="audit-issue">
                <div className="row" style={{ gap: 6 }}>
                  <Status tone={SEVERITY[i.severity].tone}>{SEVERITY[i.severity].label}</Status>
                  <span className="xs faint">
                    {i.area}
                    {i.file ? ` · ${i.file}` : ""}
                  </span>
                </div>
                <blockquote className="audit-quote">{i.quote}</blockquote>
                {!i.quoteFound && <p className="xs faint">This quote isn't in the page word for word: the auditor paraphrased.</p>}
                <p className="small" style={{ fontWeight: 500 }}>
                  {i.problem}
                </p>
                <p className="small muted">{i.notes}</p>
              </li>
            ))}
          </ol>
        )}
        <details>
          <summary className="link xs" style={{ cursor: "pointer", width: "fit-content" }}>
            Why the design is “{fit.label.toLowerCase()}”
          </summary>
          <p className="small muted" style={{ marginTop: 8 }}>
            {r.design_fit.notes}
          </p>
        </details>
      </div>
    </Card>
  );
}

/** The agent's design reasoning for its page (agent-written pages have no art-direction choices to show). */
export function DesignBriefCard({ landing, action }: { landing: PageLanding; action: React.ReactNode }) {
  return (
    <Card title="Design" hint="written by the agent for this product" actions={action}>
      <div className="stack-sm">
        <p className="small" style={{ fontWeight: 500 }}>
          {landing.brief.concept}
        </p>
        <dl className="dl" style={{ gridTemplateColumns: "max-content minmax(0,1fr)", gap: "6px 14px", fontSize: 13 }}>
          <dt>Audience</dt>
          <dd>{landing.brief.audience}</dd>
          <dt>Feeling</dt>
          <dd>{landing.brief.feeling}</dd>
          <dt>Type</dt>
          <dd>{landing.fonts.length ? landing.fonts.join(", ") : "System fonts"}</dd>
        </dl>
      </div>
    </Card>
  );
}
