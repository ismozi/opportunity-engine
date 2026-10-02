import Link from "next/link";
import {
  approvalsFor,
  bundlesForConcept,
  conceptsFor,
  getSettings,
  postsFor,
  signupsFor,
  sourceBreakdown,
  surveyFor,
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
  type Opportunity,
  type TestPlan,
  type TestRow,
} from "@oe/core";
import { edgeFromEnv, operatorMissing, utmLink } from "@oe/stages";
import { approvePublishAction, markPosted, regenerateAssets, rejectPublishAction, savePlan, saveReplies, syncNow } from "../../actions";
import { ActionForm } from "../../components/client";
import { CopyButton, RunButton, SyncButton } from "./m2-client";
import { ago, dateTime } from "../../../lib/format";

type Json = Record<string, unknown>;
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const pct = (n: number | null | undefined) => (n == null ? "—" : `${(n * 100).toFixed(1)}%`);

function PlanTable({ plan }: { plan: TestPlan }) {
  return (
    <table>
      <tbody>
        <tr>
          <td>Channels</td>
          <td>{plan.channels.join(" · ")}</td>
        </tr>
        <tr>
          <td>Sample</td>
          <td>
            at least {plan.min_visitors} targeted visitors, {plan.duration_days} days (whichever comes first)
          </td>
        </tr>
        <tr>
          <td>Promising</td>
          <td>
            ≥ {pct(plan.success.signup_rate)} signups, or ≥ {plan.success.preorders} refundable pre-orders
          </td>
        </tr>
        <tr>
          <td>Kill</td>
          <td>
            &lt; {pct(plan.kill.signup_rate_below)} signups after {plan.kill.after_visitors} visitors
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function ConceptCard({ c, hasLiveTest, adBudget }: { c: Concept; hasLiveTest: boolean; adBudget: number }) {
  const d = c.data as Json;
  const where = (d.where_customers_are ?? {}) as Json;
  const pricing = (d.pricing ?? {}) as Json;
  const mvp = (d.mvp ?? {}) as Json;
  const risk = (d.riskiest_assumption ?? {}) as Json;
  const plan = c.testPlan as unknown as TestPlan;
  return (
    <div className="panel" style={{ opacity: c.status === "dropped" ? 0.6 : 1 }}>
      <div className="panel-head">
        <h2>
          {c.idx}. {c.name}
        </h2>
        {c.status === "dropped" && <span className="badge">dropped (replaced by a newer Concept run)</span>}
        <span className="spacer" />
        {c.status === "active" && (
          <RunButton action={regenerateAssets.bind(null, c.id)} className="small" title="Write a new landing page + distribution kit for this concept">
            {hasLiveTest ? "New assets version" : "Generate assets"}
          </RunButton>
        )}
      </div>
      <div className="panel-body stack">
        <p>
          <strong>{c.promise}</strong>
        </p>
        <dl className="kv">
          <dt>Customer</dt>
          <dd>{c.targetCustomer}</dd>
          <dt>Pricing</dt>
          <dd>
            ${String(pricing.price_usd ?? "?")} · {str(pricing.model).replace(/_/g, " ")} — <span className="muted">{str(pricing.rationale)}</span>
          </dd>
          <dt>MVP ({String(mvp.dev_days ?? "?")} dev-days)</dt>
          <dd>
            {arr<string>(mvp.features).join(" · ")}
            {arr<string>(mvp.out_of_scope).length > 0 && <div className="small muted">Out: {arr<string>(mvp.out_of_scope).join(" · ")}</div>}
          </dd>
          <dt>Riskiest assumption</dt>
          <dd>
            {str(risk.assumption)}
            <div className="small muted">De-risk in a day: {str(risk.derisk_in_one_day)}</div>
          </dd>
          <dt>Different because</dt>
          <dd>{str(d.differentiation)}</dd>
        </dl>
        <h3>Where the customers already are</h3>
        <ul>
          {arr<Json>(where.threads).map((t, i) => (
            <li key={i}>
              <a href={str(t.url)} target="_blank" rel="noreferrer">
                {str(t.title) || str(t.url)}
              </a>{" "}
              <span className="small muted">
                {str(t.platform)} · {str(t.published_at)} — {str(t.why)}
              </span>
            </li>
          ))}
        </ul>
        <p className="small">
          <strong>Searches:</strong> {arr<string>(where.search_queries).map((q) => `“${q}”`).join(", ")}
          {arr<Json>(where.marketplaces).length > 0 && (
            <>
              {" "}
              · <strong>Marketplaces:</strong> {arr<Json>(where.marketplaces).map((m) => str(m.name)).join(", ")}
            </>
          )}
        </p>
        <h3>
          Pre-registered test plan {c.planLockedAt ? <span className="badge warn">locked {dateTime(c.planLockedAt)}</span> : <span className="badge">editable until the test starts</span>}
          {(c.planAmendments?.length ?? 0) > 0 && <span className="badge bad">amended</span>}
        </h3>
        <PlanTable plan={plan} />
        {testPlanWarnings(plan.channels, adBudget).map((w) => (
          <p key={w} className="small" style={{ color: "var(--warn)" }}>
            ⚠ {w}
          </p>
        ))}
        {(c.planAmendments ?? []).map((a, i) => (
          <p key={i} className="small" style={{ color: "var(--bad)" }}>
            Amended {dateTime(str(a.at))}: {str(a.reason)}
          </p>
        ))}
        {c.status === "active" && (
          <details>
            <summary>{c.planLockedAt ? "Amend the plan (needs a reason)" : "Edit the plan"}</summary>
            <ActionForm action={savePlan.bind(null, c.id)} submitLabel={c.planLockedAt ? "Amend" : "Save"}>
              <textarea name="plan" defaultValue={JSON.stringify(plan, null, 2)} rows={12} spellCheck={false} />
              {c.planLockedAt && <input type="text" name="reason" placeholder="Why change the plan after the test started? (required)" required />}
            </ActionForm>
          </details>
        )}
      </div>
    </div>
  );
}

export function ConceptTab({ database, opp }: { database: DB; opp: Opportunity }) {
  const concepts = conceptsFor(database, opp.id);
  const live = new Set(testsFor(database, opp.id).map((t) => t.conceptId));
  const adBudget = getSettings(database).adBudgetMonthlyUsd;
  if (concepts.length === 0) {
    return (
      <div className="panel panel-body muted">
        No concepts yet.{" "}
        {["VERIFIED", "CONCEPTED", "ASSETS_READY", "TESTING"].includes(opp.state) ? "Use “Run Concept” above to design 1–3 product concepts." : "Concept runs once the opportunity is verified."}
      </div>
    );
  }
  return (
    <div className="stack">
      {concepts
        .sort((a, b) => Number(a.status !== "active") - Number(b.status !== "active") || a.id - b.id)
        .map((c) => (
          <ConceptCard key={c.id} c={c} hasLiveTest={live.has(c.id)} adBudget={adBudget} />
        ))}
    </div>
  );
}

function linkFor(test: TestRow | undefined, platform: string, concept: Concept, i: number): string | null {
  if (!test?.url) return null;
  return utmLink(test.url, { source: platform, medium: "reply", campaign: concept.slug, content: `thread-${i + 1}` });
}

function ApprovalBox({ approval, bundle, blocking, target }: { approval: Approval | undefined; bundle: AssetBundle; blocking: string[]; target: string }) {
  if (!approval) return null;
  if (approval.status === "pending") {
    const canApprove = blocking.length === 0;
    return (
      <div className="panel panel-body" style={{ borderColor: "var(--warn)" }}>
        <div className="row">
          <span className="badge warn">waiting for your approval</span>
          <strong>Publish gate</strong>
          <span className="small muted">bundle v{bundle.version} · {bundle.hash.slice(0, 12)}</span>
        </div>
        <p className="small muted">
          Approving publishes exactly this version{target === "cloudflare" ? " to Cloudflare Pages at https://<project>.pages.dev" : " locally (served by this dashboard)"} and starts the test with
          its plan locked. Read the preview first: you are the publisher.
        </p>
        {blocking.map((b) => (
          <p key={b} className="form-error">
            {b}
          </p>
        ))}
        <ActionForm action={approvePublishAction.bind(null, approval.id)} submitLabel={canApprove ? "Approve & publish" : "Approve & publish (fix the issues above first)"}>
          <label className="field">
            <span>Project name (becomes the subdomain; no third-party names)</span>
            <input type="text" name="projectName" defaultValue={String(approval.details?.projectName ?? "")} required pattern="[a-z0-9-]{1,58}" disabled={!canApprove} />
          </label>
        </ActionForm>
        <details style={{ marginTop: 8 }}>
          <summary>Reject</summary>
          <ActionForm action={rejectPublishAction.bind(null, approval.id)} submitLabel="Reject" submitClassName="danger small">
            <input type="text" name="note" placeholder="Why? (optional)" />
          </ActionForm>
        </details>
      </div>
    );
  }
  const url = str(approval.result?.url);
  return (
    <div className="panel panel-body">
      <div className="row">
        <span className={`badge ${approval.status === "executed" ? "ok" : approval.status === "failed" ? "bad" : approval.status === "approved" ? "accent" : ""}`}>{approval.status}</span>
        <strong>Publish gate</strong>
        <span className="small muted">
          {approval.decidedBy ? `decided by ${approval.decidedBy} ${ago(approval.decidedAt)}` : ""}
          {approval.note ? ` — ${approval.note}` : ""}
        </span>
        {approval.jobId && <Link href={`/jobs/${approval.jobId}`}>publish job →</Link>}
      </div>
      {url && (
        <p>
          Live at{" "}
          <a href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
        </p>
      )}
      {approval.status === "failed" && <p className="form-error">{str(approval.result?.error)}</p>}
    </div>
  );
}

function KitView({ concept, kit, test, posted }: { concept: Concept; kit: DistributionKit; test: TestRow | undefined; posted: Set<string> }) {
  return (
    <div className="stack">
      <h3>Target threads and reply drafts</h3>
      <p className="small muted">
        Post these yourself, from your own account, disclosing that you are building the tool. The system never posts.
        {!test?.url && " Links are filled in once the page is published."}
      </p>
      {kit.threads.map((t, i) => {
        const link = linkFor(test, t.platform, concept, i);
        const reply = t.reply_draft.replace("{link}", link ?? "{link}");
        return (
          <div key={t.url + i} className="panel">
            <div className="panel-head">
              <a href={t.url} target="_blank" rel="noreferrer">
                {t.title}
              </a>
              <span className="small muted">
                {t.platform} · {t.published_at}
              </span>
              <span className="spacer" />
              {posted.has(t.url) ? (
                <span className="badge ok">posted</span>
              ) : (
                <RunButton action={markPosted.bind(null, concept.id, test?.id ?? null, t.url, t.platform)} className="small" title="Log that you posted this reply now">
                  Mark as posted
                </RunButton>
              )}
            </div>
            <div className="panel-body">
              <p className="small muted">{t.why_relevant}</p>
              <pre className="small" style={{ background: "var(--panel-2)", padding: 10, borderRadius: 6 }}>
                {reply}
              </pre>
              <div className="row" style={{ marginTop: 6 }}>
                <CopyButton text={reply} label="Copy reply" />
                {link && <CopyButton text={link} label="Copy UTM link" />}
              </div>
            </div>
          </div>
        );
      })}
      <h3>SEO article draft</h3>
      <div className="panel">
        <div className="panel-head">
          <strong>{kit.seo_article.title}</strong>
          <span className="small muted">/{kit.seo_article.slug}</span>
          <span className="spacer" />
          <CopyButton text={kit.seo_article.markdown} label="Copy Markdown" />
        </div>
        <div className="panel-body">
          <p className="small muted">Targets: {kit.seo_article.target_queries.map((q) => `“${q}”`).join(", ")}</p>
          <pre className="small">{kit.seo_article.markdown}</pre>
        </div>
      </div>
    </div>
  );
}

export function AssetsTab({ database, opp }: { database: DB; opp: Opportunity }) {
  const s = getSettings(database);
  const concepts = conceptsFor(database, opp.id).filter((c) => c.status === "active");
  const approvals = approvalsFor(database, opp.id);
  const tests = testsFor(database, opp.id);
  const missingOperator = operatorMissing(s.operator);
  const edge = edgeFromEnv();
  if (concepts.length === 0) return <div className="panel panel-body muted">No concepts yet — run Concept first.</div>;
  return (
    <div className="stack">
      {concepts.map((c) => {
        const bundle = bundlesForConcept(database, c.id)[0];
        const test = tests.find((t) => t.conceptId === c.id && t.status === "live") ?? tests.find((t) => t.conceptId === c.id);
        if (!bundle) {
          return (
            <div key={c.id} className="panel panel-body">
              <strong>{c.name}</strong> — no assets yet.{" "}
              <RunButton action={regenerateAssets.bind(null, c.id)} className="small">
                Generate assets
              </RunButton>
            </div>
          );
        }
        const landing = bundle.landing as unknown as LandingCopy;
        const approval = approvals.find((a) => a.bundleId === bundle.id);
        const blocking = [
          ...bundle.lint.errors.map((e) => `Lint: ${e}`),
          ...(missingOperator.length ? [`Settings → operator is missing ${missingOperator.join(", ")} (CASL: shown on every consent request).`] : []),
          ...(!edge ? ["The edge is not configured: set OE_EDGE_URL and OE_EDGE_SECRET (pnpm edge:setup)."] : []),
        ];
        const posted = new Set(postsFor(database, c.id).map((p) => p.threadUrl));
        return (
          <section key={c.id} className="stack">
            <h2>
              {landing.product_name} <span className="small muted">concept “{c.name}” · bundle v{bundle.version} · {ago(bundle.createdAt)}</span>
            </h2>
            <ApprovalBox approval={approval} bundle={bundle} blocking={blocking} target={s.publish.target} />
            {bundle.lint.warnings.length > 0 && (
              <div className="panel panel-body small">
                <strong>Warnings</strong>
                <ul>
                  {bundle.lint.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="panel">
              <div className="panel-head">
                <strong>Landing page preview</strong>
                <span className="small muted">exactly what will be published (forms and analytics disabled in preview)</span>
                <span className="spacer" />
                <a href={`/preview/${bundle.id}/index.html`} target="_blank" rel="noreferrer">
                  Open in a new tab ↗
                </a>
              </div>
              <iframe title={`Preview of ${landing.product_name}`} src={`/preview/${bundle.id}/index.html`} style={{ width: "100%", height: 640, border: 0, background: "#fff" }} />
            </div>
            <KitView concept={c} kit={bundle.kit as unknown as DistributionKit} test={test} posted={posted} />
          </section>
        );
      })}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}

export function TestTab({ database, opp }: { database: DB; opp: Opportunity }) {
  const tests = testsFor(database, opp.id);
  if (tests.length === 0) return <div className="panel panel-body muted">No test yet. Approve a landing page on the Assets tab to start one.</div>;
  const concepts = new Map(conceptsFor(database, opp.id).map((c) => [c.id, c]));
  return (
    <div className="stack">
      {tests.map((t) => {
        const st = testStats(database, t.id);
        const plan = t.plan as unknown as TestPlan;
        const concept = concepts.get(t.conceptId);
        const posts = concept ? postsFor(database, concept.id) : [];
        const signups = signupsFor(database, t.id);
        const survey = surveyFor(database, t.id);
        return (
          <section key={t.id} className="stack">
            <div className="row">
              <h2 style={{ margin: 0 }}>{concept?.name ?? t.projectName}</h2>
              <span className={`badge ${t.status === "live" ? "ok" : t.status === "failed" ? "bad" : ""}`}>{t.status}</span>
              {t.url && (
                <a href={t.url} target="_blank" rel="noreferrer">
                  {t.url}
                </a>
              )}
              <span className="small muted">
                started {dateTime(t.startedAt)}
                {t.endedAt ? ` · waitlist closed ${dateTime(t.endedAt)}` : ""} · synced {ago(t.lastSyncedAt)} · test {t.id}
              </span>
              <span className="spacer" />
              <SyncButton sync={syncNow} />
            </div>
            <div className="stats">
              <Stat label="Visitors" value={st.visitors} sub={`goal ${plan.min_visitors}`} />
              <Stat label="Signups" value={st.signups} sub={`${pct(st.signupRate)} · promising ≥ ${pct(plan.success.signup_rate)}`} />
              <Stat label="Fake-door clicks" value={st.fakeDoorClicks} />
              <Stat label="CTA clicks" value={st.ctaClicks} />
              <Stat label="Read 75%+" value={st.scroll75} />
              <Stat label="Survey answers" value={st.surveyResponses} />
              <Stat label="Unsubscribed" value={st.unsubscribed} />
            </div>
            <p className="small muted">
              Small samples are noisy: the evaluation with confidence intervals arrives in M3. Kill line: &lt; {pct(plan.kill.signup_rate_below)} after {plan.kill.after_visitors} visitors.
            </p>
            <div className="grid-2">
              <div className="panel table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th className="num">Visitors</th>
                      <th className="num">Signups</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sourceBreakdown(database, t.id).map((r) => (
                      <tr key={r.source}>
                        <td>{r.source}</td>
                        <td className="num">{r.visitors}</td>
                        <td className="num">{r.signups}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="panel table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Headline variant</th>
                      <th className="num">Visitors</th>
                      <th className="num">Signups</th>
                    </tr>
                  </thead>
                  <tbody>
                    {variantBreakdown(database, t.id).map((r) => (
                      <tr key={r.variant}>
                        <td>{r.variant.toUpperCase()}</td>
                        <td className="num">{r.visitors}</td>
                        <td className="num">{r.signups}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="panel table-wrap">
              <div className="panel-head">
                <h2>Waitlist ({signups.length})</h2>
                <span className="small muted">personal information: stays on this machine and the edge; never shown to an agent</span>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Joined</th>
                    <th>Source</th>
                    <th>Variant</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {signups.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted">
                        No signups yet.
                      </td>
                    </tr>
                  )}
                  {signups.map((x) => (
                    <tr key={x.id}>
                      <td>{x.email}</td>
                      <td className="nowrap muted">{dateTime(x.createdAt)}</td>
                      <td>{x.utmSource ?? x.referrerHost ?? "direct"}</td>
                      <td>{(x.variant ?? "a").toUpperCase()}</td>
                      <td>{x.unsubscribedAt ? <span className="badge">unsubscribed</span> : <span className="badge ok">consented {dateTime(x.consentedAt)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {survey.length > 0 && (
              <div className="panel table-wrap">
                <div className="panel-head">
                  <h2>Survey answers ({survey.length})</h2>
                </div>
                <table>
                  <tbody>
                    {survey.map((a) => (
                      <tr key={a.id}>
                        {a.answers.map((ans, i) => (
                          <td key={i}>{ans || <span className="faint">—</span>}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="panel">
              <div className="panel-head">
                <h2>Posting log</h2>
                <span className="small muted">“I posted in thread X at time Y” — paste the replies people write back</span>
              </div>
              <div className="panel-body stack">
                {posts.length === 0 && <p className="muted">Nothing logged yet. Use “Mark as posted” on the Assets tab after you post a reply.</p>}
                {posts.map((p) => (
                  <div key={p.id}>
                    <div className="row small">
                      <a href={p.threadUrl} target="_blank" rel="noreferrer">
                        {p.threadUrl}
                      </a>
                      <span className="muted">
                        {p.platform} · posted {dateTime(p.postedAt)}
                      </span>
                    </div>
                    <ActionForm action={saveReplies.bind(null, p.id)} submitLabel="Save replies">
                      <textarea name="replies" defaultValue={p.replies ?? ""} rows={3} placeholder="Paste the qualitative replies here (they stay on this machine)" />
                    </ActionForm>
                  </div>
                ))}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
