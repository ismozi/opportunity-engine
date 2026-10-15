/** Concepts, Landing pages and Test tabs (M2). */
import Link from "next/link";
import { previewSrc } from "../../../lib/preview";
import {
  ArrowRight,
  CircleAlert,
  FileText,
  FlaskConical,
  Layers,
  Lock,
  MessageSquare,
  MessageSquareText,
  MousePointerClick,
  RefreshCw,
  Rocket,
  TriangleAlert,
  UserCheck,
  Users,
} from "lucide-react";
import {
  DIRECTIONS,
  TEXTURES,
  approvalsFor,
  bundlesForConcept,
  conceptsFor,
  dailyTestCounts,
  getBundle,
  getSettings,
  listJobs,
  auditFor,
  postsFor,
  signupsFor,
  sourceBreakdown,
  surveyFor,
  testFunnel,
  testPlanWarnings,
  testStats,
  testsFor,
  variantBreakdown,
  type Approval,
  type AssetBundle,
  type Concept,
  type DB,
  type DistributionKit,
  type LandingCopy,
  type LandingInput,
  type PageLanding,
  type Opportunity,
  type TestPlan,
  type TestRow,
} from "@oe/core";
import { FONTS, activeAudit, auditGate, designOf, edgeFromEnv, operatorMissing, utmLink } from "@oe/stages";
import { approvePublishAction, markPosted, redesignLanding, regenerateAssets, rejectPublishAction, savePlan, saveReplies, syncNow } from "../../actions";
import { ColumnChart } from "../../components/charts";
import { ActionButton, ActionForm, CopyButton, RelTime, ReasonButton } from "../../components/client";
import { Bullet, Funnel } from "../../components/data";
import { Markdown } from "../../components/markdown";
import { Callout, Card, CheckItem, EmptyState, InlineBar, Kpi, Meter, OutLink, Pill, SectionHead, Status } from "../../components/ui";
import { dateShort, dateTime, pct, plural } from "../../../lib/format";
import { APPROVAL_STATUS } from "../../../lib/meta";
import { RunJobButton } from "./actions-menu";
import { MarkPostedButton, PlanEditor, PreviewFrame, PublishForm } from "./m2-client";
import { AuditCard, ChecksCard, DesignBriefCard } from "./review";

type Json = Record<string, unknown>;
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

// ─────────────────────────── Concepts ───────────────────────────

function PlanBox({ c, adBudget }: { c: Concept; adBudget: number }) {
  const plan = c.testPlan as unknown as TestPlan;
  const warnings = testPlanWarnings(plan.channels, adBudget);
  return (
    <div className="panel-quiet stack-sm">
      <div className="row">
        <strong className="small">Pre-registered test plan</strong>
        <span className="spacer" />
        {c.planLockedAt ? (
          <Pill tone="plain" icon={Lock} title={`Locked when the test started, ${dateTime(c.planLockedAt)}`}>
            Locked
          </Pill>
        ) : (
          <Pill tone="plain">Editable until the test starts</Pill>
        )}
        {(c.planAmendments?.length ?? 0) > 0 && <Pill tone="crit">Amended</Pill>}
      </div>
      <dl className="dl" style={{ gridTemplateColumns: "max-content minmax(0,1fr)", gap: "8px 16px", fontSize: 13 }}>
        <dt>Sample</dt>
        <dd>
          {plan.min_visitors} targeted visitors or {plural(plan.duration_days, "day")}, whichever comes first
        </dd>
        <dt>Promising</dt>
        <dd>
          ≥ {pct(plan.success.signup_rate)} sign up, or ≥ {plan.success.preorders} refundable pre-orders
        </dd>
        <dt>Kill</dt>
        <dd>
          under {pct(plan.kill.signup_rate_below)} after {plan.kill.after_visitors} visitors
        </dd>
        <dt>Channels</dt>
        <dd>
          <ul style={{ paddingLeft: 16 }}>
            {plan.channels.map((ch) => (
              <li key={ch}>{ch}</li>
            ))}
          </ul>
        </dd>
      </dl>
      {warnings.map((w) => (
        <div key={w} className="row xs" style={{ color: "var(--warn-text)", flexWrap: "nowrap", alignItems: "flex-start" }}>
          <TriangleAlert size={13} style={{ marginTop: 2, flex: "none" }} aria-hidden />
          <span>{w}</span>
        </div>
      ))}
      {(c.planAmendments ?? []).map((a, i) => (
        <p key={i} className="xs" style={{ color: "var(--crit-text)" }}>
          Amended {dateTime(str(a.at))}: {str(a.reason)}
        </p>
      ))}
      {c.status === "active" && (
        <div>
          <PlanEditor plan={plan} locked={!!c.planLockedAt} save={savePlan.bind(null, c.id)} />
        </div>
      )}
    </div>
  );
}

function ConceptCard({ c, hasTest, hasBundle, adBudget }: { c: Concept; hasTest: boolean; hasBundle: boolean; adBudget: number }) {
  const d = c.data as Json;
  const where = (d.where_customers_are ?? {}) as Json;
  const pricing = (d.pricing ?? {}) as Json;
  const mvp = (d.mvp ?? {}) as Json;
  const risk = (d.riskiest_assumption ?? {}) as Json;
  const dropped = c.status !== "active";
  return (
    <article className="card" style={{ opacity: dropped ? 0.65 : 1 }}>
      <div className="card-head">
        <span className="pill plain tabular">{c.idx}</span>
        <h3 style={{ fontSize: 15 }}>{c.name}</h3>
        {hasTest && (
          <span className="pill good">
            <span className="dot live" aria-hidden />
            Test live
          </span>
        )}
        {dropped && <Pill tone="plain">Replaced by a newer Concept run</Pill>}
        {!dropped && (
          <div className="actions">
            <RunJobButton className="btn sm" action={regenerateAssets.bind(null, c.id)} title="Write a new landing page and distribution kit for this concept">
              {hasBundle ? "New landing page version" : "Write landing page"}
            </RunJobButton>
          </div>
        )}
      </div>
      <div className="card-body stack">
        <p style={{ fontSize: 16, fontWeight: 500, letterSpacing: "-0.01em" }}>{c.promise}</p>
        <div className="split-wide">
          <dl className="dl">
            <dt>Customer</dt>
            <dd>{c.targetCustomer}</dd>
            <dt>Price</dt>
            <dd>
              <strong>${String(pricing.price_usd ?? "?")}</strong> <span className="muted">{str(pricing.model).replace(/_/g, " ")}</span>
              {str(pricing.rationale) && <div className="faint small">{str(pricing.rationale)}</div>}
            </dd>
            <dt>MVP</dt>
            <dd>
              <span className="muted">{String(mvp.dev_days ?? "?")} developer-days · </span>
              {arr<string>(mvp.features).join(" · ")}
              {arr<string>(mvp.out_of_scope).length > 0 && <div className="faint small">Out of scope: {arr<string>(mvp.out_of_scope).join(" · ")}</div>}
            </dd>
            <dt>Riskiest assumption</dt>
            <dd>
              {str(risk.assumption)}
              {str(risk.derisk_in_one_day) && <div className="faint small">De-risk in a day: {str(risk.derisk_in_one_day)}</div>}
            </dd>
            <dt>Different because</dt>
            <dd>{str(d.differentiation)}</dd>
            <dt>Customers are</dt>
            <dd className="stack-sm">
              <ul style={{ paddingLeft: 16 }}>
                {arr<Json>(where.threads).map((t, i) => (
                  <li key={i}>
                    <OutLink href={str(t.url)}>{str(t.title) || str(t.url)}</OutLink> <span className="faint small">· {str(t.platform)} · {dateShort(str(t.published_at))}</span>
                  </li>
                ))}
              </ul>
              {arr<string>(where.search_queries).length > 0 && (
                <div className="row" style={{ gap: 6 }}>
                  {arr<string>(where.search_queries).map((q) => (
                    <Pill key={q} tone="plain">
                      “{q}”
                    </Pill>
                  ))}
                </div>
              )}
              {arr<Json>(where.marketplaces).length > 0 && <div className="faint small">Marketplaces: {arr<Json>(where.marketplaces).map((m) => str(m.name)).join(", ")}</div>}
            </dd>
          </dl>
          <PlanBox c={c} adBudget={adBudget} />
        </div>
      </div>
    </article>
  );
}

export function ConceptTab({ database, opp }: { database: DB; opp: Opportunity }) {
  const concepts = conceptsFor(database, opp.id);
  const live = new Set(testsFor(database, opp.id).filter((t) => t.status === "live").map((t) => t.conceptId));
  const adBudget = getSettings(database).adBudgetMonthlyUsd;
  if (concepts.length === 0) {
    return (
      <div className="card">
        <EmptyState icon={Layers} title="No concepts yet">
          {["VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"].includes(opp.state)
            ? "Run Concept (above) to design 1–3 products for this opportunity, each with a pre-registered test plan."
            : "Concepts are designed once the opportunity is verified."}
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="stack">
      {[...concepts]
        .sort((a, b) => Number(a.status !== "active") - Number(b.status !== "active") || a.idx - b.idx)
        .map((c) => (
          <ConceptCard key={c.id} c={c} hasTest={live.has(c.id)} hasBundle={bundlesForConcept(database, c.id).length > 0} adBudget={adBudget} />
        ))}
    </div>
  );
}

// ─────────────────────────── Landing pages ───────────────────────────

interface PageReview {
  checksRan: boolean;
  checksFailing: number;
  gate: ReturnType<typeof auditGate>;
}

function PublishCard({
  approval,
  bundle,
  problems,
  target,
  missingOperator,
  edgeOk,
  review,
}: {
  approval: Approval | undefined;
  bundle: AssetBundle;
  problems: string[];
  target: "cloudflare" | "local";
  missingOperator: string[];
  edgeOk: boolean;
  /** Agent-written pages: their code checks and audit gate the approval. */
  review?: PageReview;
}) {
  if (!approval) return null;
  if (approval.status === "pending") {
    const auditBlocks = review ? !review.gate.ok && !("needsConfirm" in review.gate && review.gate.needsConfirm) : false;
    const blocked = problems.length > 0 || missingOperator.length > 0 || (target === "cloudflare" && !edgeOk) || (review ? review.checksFailing > 0 || auditBlocks : false);
    const high = review && !review.gate.ok && "high" in review.gate ? (review.gate.high ?? 0) : 0;
    return (
      <Card
        title="Publish decision"
        actions={
          <span className="pill warn">
            <span className="dot warn" aria-hidden />
            Waiting for you
          </span>
        }
      >
        <div className="stack">
          <ul className="checklist">
            {review ? (
              <>
                <CheckItem ok={review.checksRan ? review.checksFailing === 0 : null} note={!review.checksRan ? "Not run yet" : review.checksFailing ? `${review.checksFailing} failing — see Code checks` : "Requests, consent, disclosures, contrast and honesty, in a real browser"}>
                  Code checks
                </CheckItem>
                <CheckItem ok={review.gate.ok ? true : high ? false : null} note={review.gate.ok ? "Done — read its notes below" : high ? `${high} high-severity issue${high === 1 ? "" : "s"}: you'll be asked to confirm` : `Waiting: ${review.gate.reason}`}>
                  Audit
                </CheckItem>
              </>
            ) : (
              <CheckItem ok={problems.length === 0} note={problems.length ? problems.join(" · ") : "No testimonials, counts, scarcity, release dates or third-party names"}>
                Honest copy
              </CheckItem>
            )}
            <CheckItem ok={missingOperator.length === 0} note={missingOperator.length ? <>Missing {missingOperator.join(", ")} — <Link className="link" href="/settings/identity">add it in Settings</Link></> : "Shown with every consent request (CASL)"}>
              Your operator identity
            </CheckItem>
            {target === "cloudflare" ? (
              <CheckItem ok={edgeOk} note={edgeOk ? "Events and signups go to your edge Worker" : "Run pnpm edge:setup, then restart pnpm dev"}>
                Cloudflare connected
              </CheckItem>
            ) : (
              <CheckItem ok note="The dashboard serves the page (Settings → Publish target)">
                Local target
              </CheckItem>
            )}
          </ul>
          <p className="xs faint">
            Approving publishes exactly version {bundle.version} <span className="mono">({bundle.hash.slice(0, 10)})</span> and starts its test with the plan locked. You are the publisher: read the preview first.
          </p>
          <PublishForm approve={approvePublishAction.bind(null, approval.id)} defaultName={String(approval.details?.projectName ?? "")} target={target} blocked={blocked} highIssues={high} />
          <ReasonButton
            action={rejectPublishAction.bind(null, approval.id)}
            label="Reject this version"
            className="btn ghost block"
            title="Reject this landing page?"
            description="Nothing is published. You can write a new version from the Concepts tab."
            placeholder="What's wrong with it? (optional)"
            confirmLabel="Reject"
            required={false}
            field="note"
          />
        </div>
      </Card>
    );
  }
  const m = APPROVAL_STATUS[approval.status] ?? { label: approval.status, tone: "muted" as const };
  const url = str(approval.result?.url);
  return (
    <Card title="Publish decision" actions={<Status tone={m.tone}>{m.label}</Status>}>
      <div className="stack-sm small">
        {approval.decidedBy && (
          <p className="muted">
            Decided by {approval.decidedBy === "me" ? "you" : approval.decidedBy} <RelTime iso={approval.decidedAt} />
            {approval.note ? ` — “${approval.note}”` : ""}
          </p>
        )}
        {url && (
          <p>
            Live at <OutLink href={url}>{url.replace(/^https?:\/\//, "")}</OutLink>
          </p>
        )}
        {approval.status === "failed" && <Callout tone="crit">{str(approval.result?.error)}</Callout>}
        {approval.jobId && (
          <Link href={`/jobs/${approval.jobId}`} className="link">
            Publish job log
          </Link>
        )}
      </div>
    </Card>
  );
}

/** How the page is art-directed: the agent's reasoning, the direction, colors and type, and a way to ask for another. */
function ArtDirectionCard({ concept, landing, busy }: { concept: Concept; landing: LandingInput; busy: boolean }) {
  const { design: d, palette: p, fonts } = designOf(landing);
  const dir = DIRECTIONS[d.direction];
  const swatches: Array<[string, string]> = [
    ["Brand", p.accent!],
    ["Second", p["accent-2"]!],
    ["Paper", p.paper!],
    ["Ink", p.ink!],
  ];
  const redesign = concept.status === "active" && (
    <RunJobButton className="btn sm" action={redesignLanding.bind(null, concept.id)} title="Ask an agent for a new art direction for this page. The copy and the distribution kit stay the same; it becomes a new version to approve.">
      {busy ? "Design running" : "New design"}
    </RunJobButton>
  );
  if (d.legacy) {
    return (
      <Card title="Art direction" actions={redesign}>
        <p className="small muted">
          This version was written before pages were art-directed, so it uses the plain default style. <strong>New design</strong> asks an agent to design it for this audience; the copy and the distribution kit stay the same.
        </p>
      </Card>
    );
  }
  return (
    <Card title="Art direction" hint={`${dir.name} · ${d.scheme}`} actions={redesign}>
      <div className="stack">
        <p className="small" style={{ fontWeight: 500 }}>
          {d.brief.concept}
        </p>
        <div className="row" style={{ gap: 12 }}>
          {swatches.map(([label, hex]) => (
            <span key={label} className="row xs muted" style={{ gap: 6 }} title={`${label} ${hex}`}>
              <span aria-hidden style={{ width: 18, height: 18, borderRadius: 5, background: hex, boxShadow: "inset 0 0 0 1px var(--line-3)" }} />
              {label}
            </span>
          ))}
        </div>
        <dl className="dl" style={{ gridTemplateColumns: "max-content minmax(0,1fr)", gap: "6px 14px", fontSize: 13 }}>
          <dt>Audience</dt>
          <dd>{d.brief.audience}</dd>
          <dt>Feeling</dt>
          <dd>{d.brief.feeling}</dd>
          <dt>Type</dt>
          <dd>{fonts.map((f) => FONTS[f as keyof typeof FONTS].family).join(", ")}</dd>
          <dt>Texture</dt>
          <dd>{TEXTURES[d.texture]}</dd>
        </dl>
      </div>
    </Card>
  );
}

function Kit({ concept, kit, test, posted }: { concept: Concept; kit: DistributionKit; test: TestRow | undefined; posted: Set<string> }) {
  return (
    <section className="stack">
      <SectionHead title="Distribution kit" hint="You post these yourself, from your own account, with the disclosure. The system never posts." />
      {kit.threads.map((t, i) => {
        const link = test?.url ? utmLink(test.url, { source: t.platform, medium: "reply", campaign: concept.slug, content: `thread-${i + 1}` }) : null;
        const reply = t.reply_draft.replace("{link}", link ?? "{link}");
        return (
          <article key={t.url + i} className="card">
            <div className="card-head">
              <MessageSquare size={15} className="faint" aria-hidden />
              <OutLink href={t.url} className="link">
                <span style={{ fontWeight: 500 }}>{t.title}</span>
              </OutLink>
              <span className="hint">
                {t.platform} · {dateShort(t.published_at)}
              </span>
              <div className="actions">
                <MarkPostedButton action={markPosted.bind(null, concept.id, test?.id ?? null, t.url, t.platform)} posted={posted.has(t.url)} />
              </div>
            </div>
            <div className="card-body stack-sm">
              <p className="small muted">{t.why_relevant}</p>
              <div className="draft">{reply}</div>
              <div className="row">
                <CopyButton text={reply} label="Copy reply" />
                {link ? <CopyButton text={link} label="Copy tracking link" /> : <span className="faint xs">The tracking link fills in once the page is live.</span>}
              </div>
            </div>
          </article>
        );
      })}
      <Card title="SEO article draft" hint={`/${kit.seo_article.slug}`} actions={<CopyButton text={kit.seo_article.markdown} label="Copy Markdown" />}>
        <div className="stack">
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>{kit.seo_article.title}</div>
            <div className="row" style={{ gap: 6, marginTop: 8 }}>
              {kit.seo_article.target_queries.map((q) => (
                <Pill key={q} tone="plain">
                  “{q}”
                </Pill>
              ))}
            </div>
          </div>
          <details>
            <summary className="link" style={{ cursor: "pointer", width: "fit-content" }}>
              Read the draft
            </summary>
            <div style={{ marginTop: 14 }}>
              <Markdown source={kit.seo_article.markdown} />
            </div>
          </details>
        </div>
      </Card>
    </section>
  );
}

export function AssetsTab({ database, opp }: { database: DB; opp: Opportunity }) {
  const s = getSettings(database);
  const concepts = conceptsFor(database, opp.id).filter((c) => c.status === "active");
  const approvals = approvalsFor(database, opp.id);
  const tests = testsFor(database, opp.id);
  const designBusy = new Set(
    listJobs(database, { statuses: ["queued", "running", "blocked_no_harness", "paused"] })
      .filter((j) => j.stage === "design" && j.opportunityId === opp.id)
      .map((j) => Number(j.payload?.conceptId)),
  );
  const missingOperator = operatorMissing(s.operator);
  const edgeOk = !!edgeFromEnv();
  if (concepts.length === 0) {
    return (
      <div className="card">
        <EmptyState icon={FileText} title="No landing pages yet">
          Landing pages are written for each concept. Run Concept first.
        </EmptyState>
      </div>
    );
  }
  // Pending reviews first, then live tests.
  const ordered = [...concepts].sort((a, b) => {
    const pa = approvals.some((x) => x.conceptId === a.id && x.status === "pending") ? 0 : 1;
    const pb = approvals.some((x) => x.conceptId === b.id && x.status === "pending") ? 0 : 1;
    return pa - pb || a.idx - b.idx;
  });
  return (
    <div className="stack-lg">
      {ordered.map((c) => {
        const bundle = bundlesForConcept(database, c.id)[0];
        if (!bundle) {
          return (
            <div key={c.id} className="card">
              <EmptyState compact icon={FileText} title={`${c.name}: no landing page yet`} action={<RunJobButton action={regenerateAssets.bind(null, c.id)}>Write landing page</RunJobButton>} />
            </div>
          );
        }
        const landing = bundle.landing as unknown as LandingCopy;
        const approval = approvals.find((a) => a.bundleId === bundle.id);
        const test = tests.find((t) => t.conceptId === c.id && t.status === "live") ?? tests.find((t) => t.conceptId === c.id);
        const posted = new Set(postsFor(database, c.id).map((p) => p.threadUrl));
        const projectName = String(approval?.details?.projectName ?? c.slug);
        const isPage = !!bundle.site;
        const checks = (bundle.checks ?? null) as { items?: Array<{ status: string; label: string }> } | null;
        const checksFailing = new Set((checks?.items ?? []).filter((i) => i.status === "fail").map((i) => i.label)).size;
        const audit = isPage ? auditFor(database, bundle) : undefined;
        const auditRunning = isPage ? activeAudit(database, bundle.id) : undefined;
        const failedAudit = isPage && !audit && !auditRunning ? (listJobs(database, { statuses: ["failed"] }).filter((j) => j.stage === "audit" && Number(j.payload?.bundleId) === bundle.id).at(-1)?.id ?? null) : null;
        const review = isPage ? { checksRan: !!checks?.items, checksFailing, gate: auditGate(database, bundle) } : undefined;
        const redesign = c.status === "active" && (
          <RunJobButton className="btn sm" action={redesignLanding.bind(null, c.id)} title="Ask an agent to design this page again from scratch, for the same product. The distribution kit stays the same; it becomes a new version to approve.">
            {designBusy.has(c.id) ? "Design running" : "New design"}
          </RunJobButton>
        );
        return (
          <section key={c.id} className="stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2 className="section-title" style={{ fontSize: 18 }}>
                {landing.product_name}
              </h2>
              <span className="hint">
                concept “{c.name}” · version {bundle.version} · written <RelTime iso={bundle.createdAt} />
              </span>
            </div>
            <div className="split">
              <div className="stack-lg" style={{ minWidth: 0 }}>
                <PreviewFrame
                  src={previewSrc("preview", bundle.id)}
                  displayUrl={test?.url ? test.url.replace(/^https?:\/\//, "") : s.publish.target === "cloudflare" ? `${projectName}.pages.dev` : "preview — forms and analytics are off"}
                  title={`Preview of ${landing.product_name}`}
                />
                <Kit concept={c} kit={bundle.kit as unknown as DistributionKit} test={test} posted={posted} />
              </div>
              <aside className="sticky-rail">
                <PublishCard approval={approval} bundle={bundle} problems={bundle.lint.errors} target={s.publish.target} missingOperator={missingOperator} edgeOk={edgeOk} review={review} />
                {isPage ? (
                  <>
                    <AuditCard bundleId={bundle.id} audit={audit} running={auditRunning} failedJobId={failedAudit} checksFailing={checksFailing > 0} />
                    <ChecksCard checks={checks as never} />
                    <DesignBriefCard landing={bundle.landing as unknown as PageLanding} action={redesign} />
                  </>
                ) : (
                  <ArtDirectionCard concept={c} landing={bundle.landing as unknown as LandingInput} busy={designBusy.has(c.id)} />
                )}
                {bundle.lint.warnings.length > 0 && (
                  <Card title="Worth a second look" hint={`${bundle.lint.warnings.length}`}>
                    <ul className="stack-sm" style={{ paddingLeft: 16, fontSize: 13 }}>
                      {bundle.lint.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </Card>
                )}
                {test && (
                  <Link href={`/opportunities/${opp.id}?tab=test`} className="btn block">
                    <FlaskConical aria-hidden />
                    Test results
                    <ArrowRight aria-hidden />
                  </Link>
                )}
              </aside>
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ─────────────────────────── Test ───────────────────────────

function verdict(st: { visitors: number; signupRate: number | null }, plan: TestPlan): { tone: "good" | "crit" | "info" | "muted"; title: string; body: string } {
  const r = st.signupRate ?? 0;
  if (st.visitors === 0) return { tone: "muted", title: "No visitors yet", body: "Post the replies from the distribution kit to start bringing people in." };
  if (st.visitors >= plan.kill.after_visitors && r < plan.kill.signup_rate_below)
    return { tone: "crit", title: "Below the kill line", body: `${pct(r)} after ${st.visitors} visitors — the plan says kill under ${pct(plan.kill.signup_rate_below)} after ${plan.kill.after_visitors}.` };
  if (st.visitors >= plan.min_visitors && r >= plan.success.signup_rate)
    return { tone: "good", title: "Promising", body: `${pct(r)} sign up, with the planned ${plan.min_visitors} visitors reached. Confidence intervals and the decision memo arrive in M3.` };
  if (r >= plan.success.signup_rate) return { tone: "info", title: "On track", body: `${pct(r)} is above the promising line, but only ${st.visitors} of ${plan.min_visitors} planned visitors so far. Small samples swing.` };
  if (st.visitors < plan.min_visitors) return { tone: "muted", title: "Too early to call", body: `${st.visitors} of ${plan.min_visitors} planned visitors. The rate moves a lot at this size.` };
  return { tone: "info", title: "In between", body: `${pct(r)}: above the kill line, below the promising line of ${pct(plan.success.signup_rate)}.` };
}

const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
const dayFull = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });

function TestSection({ database, t, concept }: { database: DB; t: TestRow; concept: Concept | undefined }) {
  const st = testStats(database, t.id);
  const plan = t.plan as unknown as TestPlan;
  const bundle = getBundle(database, t.bundleId);
  const landing = bundle?.landing as unknown as LandingCopy | undefined;
  const posts = concept ? postsFor(database, concept.id) : [];
  const people = signupsFor(database, t.id);
  const survey = surveyFor(database, t.id);
  const sources = sourceBreakdown(database, t.id);
  const variants = variantBreakdown(database, t.id);
  const days = t.startedAt ? dailyTestCounts(database, t.id, t.startedAt) : [];
  const dayN = t.startedAt ? Math.max(1, Math.ceil((Date.now() - Date.parse(t.startedAt)) / 86_400_000)) : 0;
  const v = verdict(st, plan);
  const maxSource = Math.max(1, ...sources.map((r) => r.visitors));
  const questions = landing?.survey ?? ["Question 1", "Question 2", "Question 3"];

  return (
    <section className="stack-lg">
      <div className="row" style={{ gap: 12 }}>
        <h2 className="section-title" style={{ fontSize: 18 }}>
          {concept?.name ?? t.projectName}
        </h2>
        {t.status === "live" ? (
          <span className="pill good">
            <span className="dot live" aria-hidden />
            Live · day {dayN} of {plan.duration_days}
          </span>
        ) : t.status === "ended" ? (
          <Pill tone="plain">Ended {t.endedAt ? dateShort(t.endedAt) : ""}</Pill>
        ) : (
          <Status tone={t.status === "failed" ? "crit" : "muted"}>{t.status}</Status>
        )}
        {t.url && <OutLink href={t.url}>{t.url.replace(/^https?:\/\//, "")}</OutLink>}
        <span className="spacer" />
        <span className="faint small">
          Synced <RelTime iso={t.lastSyncedAt} />
        </span>
        <ActionButton action={syncNow} className="btn sm" icon={<RefreshCw aria-hidden />}>
          Sync now
        </ActionButton>
      </div>

      <div className="kpis">
        <Kpi label="Visitors" icon={Users} value={st.visitors} sub={`of ${plan.min_visitors} planned`}>
          <Meter kind="goal" value={st.visitors} max={plan.min_visitors} label="Visitors against the planned sample" />
        </Kpi>
        <Kpi label="Signup rate" icon={UserCheck} value={pct(st.signupRate)} sub={`${plural(st.signups, "signup")}${st.unsubscribed ? ` · ${st.unsubscribed} unsubscribed` : ""}`} />
        <Kpi label="Clicked the price" icon={MousePointerClick} value={st.fakeDoorVisitors} sub={st.visitors ? `${pct(st.fakeDoorVisitors / st.visitors)} of visitors · fake door` : "fake door"} />
        <Kpi label="Survey answers" icon={MessageSquareText} value={st.surveyResponses} sub={`from ${plural(st.signups, "signup")}`} />
      </div>

      <div className="split-wide">
        <Card title="Against your plan" hint={concept?.planLockedAt ? "locked when the test started" : undefined}>
          <div className="stack">
            <Bullet rate={st.signupRate} kill={plan.kill.signup_rate_below} promising={plan.success.signup_rate} />
            <Callout tone={v.tone} title={v.title}>
              {v.body}
            </Callout>
          </div>
        </Card>
        <Card title="Funnel" hint="each step counted once per visitor">
          <Funnel steps={testFunnel(database, t.id)} />
        </Card>
      </div>

      {days.length > 0 && (
        <div className="grid-2">
          <Card title="Visitors per day">
            <ColumnChart title="Visitors" data={days.map((d) => ({ key: d.day, label: dayLabel(d.day), fullLabel: dayFull(d.day), value: d.visitors }))} />
          </Card>
          <Card title="Signups per day">
            <ColumnChart title="Signups" data={days.map((d) => ({ key: d.day, label: dayLabel(d.day), fullLabel: dayFull(d.day), value: d.signups }))} />
          </Card>
        </div>
      )}

      <div className="grid-2">
        <Card title="Where visitors came from" bodyClassName="">
          {sources.length === 0 ? (
            <EmptyState compact title="No visits yet" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th style={{ width: "34%" }} />
                    <th className="num">Visitors</th>
                    <th className="num">Signups</th>
                    <th className="num">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((r) => (
                    <tr key={r.source}>
                      <td style={{ fontWeight: 500 }}>{r.source}</td>
                      <td>
                        <InlineBar value={r.visitors} max={maxSource} />
                      </td>
                      <td className="num">{r.visitors}</td>
                      <td className="num">{r.signups}</td>
                      <td className="num">{r.visitors ? pct(r.signups / r.visitors) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Headline test" hint="picked at random per visit" bodyClassName="">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Headline</th>
                  <th className="num">Visitors</th>
                  <th className="num">Rate</th>
                </tr>
              </thead>
              <tbody>
                {variants.map((r) => (
                  <tr key={r.variant}>
                    <td>
                      <span className="pill plain" style={{ marginRight: 8 }}>
                        {r.variant.toUpperCase()}
                      </span>
                      <span className="small">{r.variant === "b" ? landing?.headline_b : landing?.headline}</span>
                    </td>
                    <td className="num">{r.visitors}</td>
                    <td className="num">
                      {r.visitors ? pct(r.signups / r.visitors) : "—"} <span className="faint">({r.signups})</span>
                    </td>
                  </tr>
                ))}
                {variants.length === 0 && (
                  <tr>
                    <td colSpan={3} className="faint">
                      No visits yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card title="Survey answers" hint={survey.length ? `${survey.length} · asked after signup` : "asked after signup"} bodyClassName="">
        {survey.length === 0 ? (
          <EmptyState compact icon={MessageSquareText} title="No answers yet" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {questions.map((q, i) => (
                    <th key={i} style={{ whiteSpace: "normal", minWidth: 200 }}>
                      {q}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {survey.map((a) => (
                  <tr key={a.id}>
                    {[0, 1, 2].map((i) => (
                      <td key={i} className="top small">
                        {a.answers[i] || <span className="faint">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Waitlist" hint={`${people.length} · personal information: stays on this machine and the edge, never shown to an agent`} bodyClassName="">
        {people.length === 0 ? (
          <EmptyState compact icon={Users} title="No signups yet" />
        ) : (
          <div className="table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
            <table className="table compact">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Joined</th>
                  <th>Source</th>
                  <th>Headline</th>
                  <th>Consent</th>
                </tr>
              </thead>
              <tbody>
                {people.map((x) => (
                  <tr key={x.id}>
                    <td className="mono small">{x.email}</td>
                    <td className="faint nowrap">
                      <RelTime iso={x.createdAt} />
                    </td>
                    <td>{x.utmSource ?? x.referrerHost ?? "direct"}</td>
                    <td>{(x.variant ?? "a").toUpperCase()}</td>
                    <td>{x.unsubscribedAt ? <Status tone="muted">Unsubscribed</Status> : <Status tone="good">Consented {dateShort(x.consentedAt)}</Status>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Posting log" hint="what you posted, and what people replied">
        {posts.length === 0 ? (
          <p className="faint small">Nothing logged yet. Use “Mark as posted” on the Landing pages tab after you post a reply.</p>
        ) : (
          <div className="stack">
            {posts.map((p) => (
              <div key={p.id} className="stack-sm">
                <div className="row small">
                  <MessageSquare size={14} className="faint" aria-hidden />
                  <OutLink href={p.threadUrl}>{p.threadUrl.replace(/^https?:\/\//, "").slice(0, 80)}</OutLink>
                  <span className="faint">
                    {p.platform} · posted <RelTime iso={p.postedAt} />
                  </span>
                </div>
                <ActionForm action={saveReplies.bind(null, p.id)} submitLabel="Save replies" submitClassName="btn sm" toastOnSuccess>
                  <textarea className="textarea" name="replies" defaultValue={p.replies ?? ""} rows={2} placeholder="Paste what people replied (it stays on this machine)" />
                </ActionForm>
              </div>
            ))}
          </div>
        )}
      </Card>
    </section>
  );
}

export function TestTab({ database, opp }: { database: DB; opp: Opportunity }) {
  const tests = testsFor(database, opp.id).sort((a, b) => Number(b.status === "live") - Number(a.status === "live"));
  if (tests.length === 0) {
    return (
      <div className="card">
        <EmptyState icon={Rocket} title="No test yet">
          A test starts when you approve a landing page on the Landing pages tab. Its numbers show up here.
        </EmptyState>
      </div>
    );
  }
  const concepts = new Map(conceptsFor(database, opp.id).map((c) => [c.id, c]));
  return (
    <div className="stack-lg">
      {tests.map((t) => (
        <TestSection key={t.id} database={database} t={t} concept={concepts.get(t.conceptId)} />
      ))}
      <p className="faint xs row">
        <CircleAlert size={13} aria-hidden /> Visitors are counted without cookies: one per device per day. Pre-orders are not enabled (M3+), so fake-door clicks stand in for price intent.
      </p>
    </div>
  );
}
