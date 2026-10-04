import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  HUMAN,
  applySync,
  completeJob,
  countInState,
  eq,
  failJob,
  finishApproval,
  getApproval,
  getBundle,
  getPitch,
  getConcept,
  getCursors,
  getJob,
  getOpportunity,
  getSettings,
  insertTest,
  liveTests,
  lockPlan,
  newTestId,
  notify,
  redact,
  repoRoot,
  resolveFromRoot,
  schema,
  systemEvent,
  testForApproval,
  trademarkHits,
  trademarkTermsFor,
  transition,
  updateTest,
  type DB,
  type LandingInput,
  type PageLanding,
  type Settings,
  type SyncPayload,
  type SyncStream,
} from "@oe/core";
import { buildAgentEnv, spawnLines } from "@oe/runner";
import type { JobOutcome } from "./engine";
import { BrowserMissingError } from "./landing/browser";
import { checkPage, type PageCheckInput, type PageCheckReport } from "./landing/checks";
import { renderPageSite } from "./landing/page";
import { consentHash, consentText, operatorMissing, renderSite, type SiteFiles } from "./landing/render";

// ─────────────────────────── edge client ───────────────────────────

export interface EdgeClient {
  url: string;
  registerTest(input: { id: string; status: "live" | "ended"; projectName?: string; url?: string; consentHash?: string }): Promise<void>;
  sync(cursors: Record<SyncStream, number>): Promise<SyncPayload>;
}

export function edgeClient(url: string, secret: string, fetchImpl: typeof fetch = fetch): EdgeClient {
  const base = url.replace(/\/+$/, "");
  const auth = { authorization: `Bearer ${secret}` };
  return {
    url: base,
    async registerTest(input) {
      const res = await fetchImpl(`${base}/admin/tests`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ id: input.id, status: input.status, project_name: input.projectName, url: input.url, consent_hash: input.consentHash }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`edge refused the test registration (HTTP ${res.status})${res.status === 401 ? " — OE_EDGE_SECRET does not match the Worker's secret" : ""}`);
    },
    async sync(cursors) {
      const qs = new URLSearchParams(Object.fromEntries(Object.entries(cursors).map(([k, v]) => [k, String(v)])));
      const res = await fetchImpl(`${base}/sync?${qs}`, { headers: auth, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`edge sync failed (HTTP ${res.status})`);
      return (await res.json()) as SyncPayload;
    },
  };
}

/** OE_EDGE_URL + OE_EDGE_SECRET (written to .env by `pnpm edge:setup`; demo mode sets them for its embedded edge). */
export function edgeFromEnv(fetchImpl?: typeof fetch): EdgeClient | null {
  const url = process.env.OE_EDGE_URL;
  const secret = process.env.OE_EDGE_SECRET;
  return url && secret ? edgeClient(url, secret, fetchImpl) : null;
}

/** Pulls everything new from the edge into the local DB (idempotent). */
/**
 * Closes the waitlist of every live test whose opportunity you killed or parked: the edge stops accepting its events
 * and signups, the test is marked ended here, and you get a notification. Data collected so far stays, and people can
 * still unsubscribe or delete their data. Runs before every sync, so it retries until the edge answers.
 */
export async function closeStoppedTests(db: DB, edge: EdgeClient): Promise<string[]> {
  const closed: string[] = [];
  for (const t of liveTests(db)) {
    const opp = getOpportunity(db, t.opportunityId);
    if (!opp || (opp.state !== "KILLED" && opp.state !== "PARKED")) continue;
    await edge.registerTest({ id: t.id, status: "ended" });
    updateTest(db, t.id, { status: "ended", endedAt: new Date().toISOString() });
    notify(db, {
      kind: "info",
      title: `Waitlist closed: ${t.projectName}`,
      body: `Opportunity #${opp.id} is ${opp.state}, so test ${t.id} no longer accepts signups or events. What was collected is kept.`,
      link: `/opportunities/${opp.id}?tab=test`,
    });
    closed.push(t.id);
  }
  return closed;
}

export async function syncEdge(db: DB, edge: EdgeClient): Promise<Record<SyncStream, number>> {
  await closeStoppedTests(db, edge);
  const total = { events: 0, signups: 0, survey: 0, unsubscribes: 0, deletions: 0 } as Record<SyncStream, number>;
  for (let batch = 0; batch < 50; batch++) {
    const payload = await edge.sync(getCursors(db));
    const counts = applySync(db, payload);
    for (const k of Object.keys(total) as SyncStream[]) total[k] += counts[k];
    if (!payload.more) break;
  }
  return total;
}

// ─────────────────────────── deployers ───────────────────────────

export interface Deployer {
  target: "cloudflare" | "local";
  /** Uploads `dir` and returns the public URL of the production deployment. */
  deploy(dir: string, projectName: string, log: (line: string) => void, signal?: AbortSignal): Promise<{ url: string }>;
}

export const sitesDir = () => resolveFromRoot(process.env.OE_SITES_DIR || "data/sites");

export const PROJECT_NAME = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/;

/** Cloudflare Pages via the pinned wrangler (flags verified against wrangler 4.144.0). */
export function cloudflareDeployer(parentEnv: NodeJS.ProcessEnv = process.env): Deployer {
  const bin = path.join(repoRoot(), "infra", "edge", "node_modules", ".bin", "wrangler");
  const env = {
    ...buildAgentEnv({ parentEnv, credentials: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"] }),
    WRANGLER_SEND_METRICS: "false",
    CI: "1",
  };
  async function run(args: string[], log: (l: string) => void, signal?: AbortSignal): Promise<{ code: number | null; out: string }> {
    const lines: string[] = [];
    let code: number | null = null;
    for await (const ev of spawnLines({ command: bin, args, cwd: path.join(repoRoot(), "infra", "edge"), env, timeoutMs: 5 * 60_000, signal })) {
      if (ev.type === "exit") code = ev.code;
      else {
        lines.push(ev.line);
        if (ev.line.trim()) log(redact(ev.line));
      }
    }
    return { code, out: lines.join("\n") };
  }
  return {
    target: "cloudflare",
    async deploy(dir, projectName, log, signal) {
      if (!parentEnv.CLOUDFLARE_API_TOKEN || !parentEnv.CLOUDFLARE_ACCOUNT_ID) {
        throw new Error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set in .env (see README: Cloudflare setup)");
      }
      const create = await run(["pages", "project", "create", projectName, "--production-branch", "main"], log, signal);
      if (create.code !== 0 && !/already exists|already been taken|8000002/i.test(create.out)) {
        throw new Error(`could not create the Pages project: ${redact(create.out.split("\n").slice(-3).join(" "))}`);
      }
      const dep = await run(["pages", "deploy", dir, "--project-name", projectName, "--branch", "main", "--commit-dirty=true"], log, signal);
      if (dep.code !== 0) throw new Error(`wrangler pages deploy failed: ${redact(dep.out.split("\n").slice(-3).join(" "))}`);
      // Output shows the deployment URL https://<hash>.<subdomain>.pages.dev; production is https://<subdomain>.pages.dev.
      const m = /https:\/\/(?:[a-z0-9]+\.)?([a-z0-9-]+)\.pages\.dev/i.exec(dep.out);
      return { url: m ? `https://${m[1]}.pages.dev/` : `https://${projectName}.pages.dev/` };
    },
  };
}

/** Serves the site from this machine through the dashboard (/sites/<testId>/): for development and demos. */
export function localDeployer(baseUrl = `http://127.0.0.1:${process.env.OE_DASHBOARD_PORT ?? "3000"}`): Deployer {
  return {
    target: "local",
    async deploy(dir, _projectName, log) {
      const testId = path.basename(dir);
      log(`local target: the dashboard serves ${dir}`);
      return { url: `${baseUrl.replace(/\/+$/, "")}/sites/${testId}/` };
    },
  };
}

// ─────────────────────────── sites ───────────────────────────

/** A stored bundle or pitch: an agent-written page (`site`), or copy for the old template (no `site`). */
export interface StoredPage {
  landing: Record<string, unknown>;
  site?: Record<string, string> | null;
}

/** All files of a page's site. Agent-written pages keep their files; bundles from before render with the template. */
export function renderStoredPage(page: StoredPage, opts: { testId: string; edgeUrl: string | null; operator: Settings["operator"]; preview?: boolean }, now?: Date): SiteFiles {
  if (page.site) return renderPageSite({ ...opts, landing: page.landing as unknown as PageLanding, files: page.site }, now);
  return renderSite({ ...opts, landing: page.landing as unknown as LandingInput }, now);
}

/** The consent text's hash a page's signups must carry (registered at the edge with the test). */
export function pageConsentHash(page: StoredPage, operator: Settings["operator"]): string {
  return consentHash(consentText(String(page.landing.product_name ?? ""), operator));
}

// ─────────────────────────── publish task ───────────────────────────

export interface PublishDeps {
  db: DB;
  deployer?: Deployer;
  edge?: EdgeClient | null;
  now?: () => Date;
  /** The code checks (tests may pass a stub); defaults to the real checks in headless Chromium. */
  checkPage?: (input: PageCheckInput) => Promise<PageCheckReport>;
}

function writeSite(dir: string, files: SiteFiles): void {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

export function validateProjectName(name: string, terms: readonly string[]): string | undefined {
  if (!PROJECT_NAME.test(name)) return "project name: lowercase letters, digits and hyphens, 1–58 characters";
  const hits = trademarkHits(name.replace(/-/g, " "), terms);
  return hits.length ? `project name contains third-party name(s) ${hits.join(", ")} (it becomes the public subdomain)` : undefined;
}

/**
 * Runs after you approve a "publish" gate. Deploys exactly the approved bundle and moves the opportunity to TESTING
 * on your behalf (the gate's human actor). Every failure leaves the approval "failed" with the reason.
 */
export async function executePublish(deps: PublishDeps, jobId: number, signal?: AbortSignal): Promise<JobOutcome> {
  const { db } = deps;
  const job = getJob(db, jobId);
  if (!job) return { status: "failed", error: `job ${jobId} not found` };
  const approvalId = Number(job.payload?.approvalId);
  const log = (text: string, level: "info" | "warn" | "error" = "info") => systemEvent(db, jobId, text, level);
  const fail = (error: string): JobOutcome => {
    const test = testForApproval(db, approvalId);
    if (test && test.status === "deploying") updateTest(db, test.id, { status: "failed" });
    finishApproval(db, approvalId, "failed", { error }, jobId);
    failJob(db, jobId, error);
    log(error, "error");
    return { status: "failed", error };
  };

  try {
    const approval = getApproval(db, approvalId);
    if (!approval || approval.gate !== "publish") return fail(`approval #${approvalId} not found`);
    if (approval.status === "executed") {
      completeJob(db, jobId, { skipped: "already published", ...(approval.result ?? {}) });
      return { status: "done", result: approval.result ?? {} };
    }
    if (approval.status !== "approved" && approval.status !== "failed") return fail(`approval #${approvalId} is ${approval.status}; publishing needs your approval`);
    const bundle = approval.bundleId ? getBundle(db, approval.bundleId) : undefined;
    if (!bundle || bundle.hash !== approval.bundleHash) return fail("the assets changed after you approved them; review and approve the new version");
    if (bundle.lint.errors.length) return fail(`the bundle has lint errors: ${bundle.lint.errors.join("; ")}`);
    const concept = getConcept(db, bundle.conceptId);
    const opp = concept ? getOpportunity(db, concept.opportunityId) : undefined;
    if (!concept || !opp) return fail("concept or opportunity not found");
    const s = getSettings(db);
    const missing = operatorMissing(s.operator);
    if (missing.length) return fail(`Settings → operator is missing ${missing.join(", ")} (required on every consent request by CASL)`);
    const projectName = String(approval.details?.projectName ?? "");
    const badName = validateProjectName(projectName, trademarkTermsFor(s, opp));
    if (badName) return fail(badName);
    if (opp.state !== "TESTING" && countInState(db, "TESTING") >= s.maxConcurrentTests) {
      return fail(`at most ${s.maxConcurrentTests} opportunities can be TESTING at once (Settings → maxConcurrentTests)`);
    }
    // An agent-written page passes the code checks again, as approved, right before it goes out: the checker or
    // oe.js may have changed since the review, and nothing reaches the public that fails them now.
    if (bundle.site) {
      log("Running the code checks on the approved page (headless Chromium, local edge)…");
      let report: PageCheckReport;
      try {
        report = await (deps.checkPage ?? checkPage)({
          landing: bundle.landing as unknown as PageLanding,
          files: bundle.site,
          operator: s.operator,
          trademarks: trademarkTermsFor(s, opp),
        });
      } catch (err) {
        return fail(err instanceof BrowserMissingError ? `the code checks can't run: ${err.message}` : `the code checks failed to run: ${redact((err as Error).message)}`);
      }
      db.update(schema.assetBundles).set({ checks: report as unknown as Record<string, unknown> }).where(eq(schema.assetBundles.id, bundle.id)).run();
      if (report.errors.length) return fail(`the page fails the code checks, so it was not published: ${report.errors.slice(0, 6).join("; ")}`);
      log(`Code checks passed (${report.items.filter((i) => i.status === "pass").length} checks${report.warnings.length ? `, ${report.warnings.length} warning(s)` : ""}).`);
    }
    if (signal?.aborted) return fail("publishing was stopped");

    const edge = deps.edge === undefined ? edgeFromEnv() : deps.edge;
    if (!edge) return fail("the edge is not configured: set OE_EDGE_URL and OE_EDGE_SECRET (run `pnpm edge:setup`, or `pnpm edge:dev` for local testing)");
    const deployer = deps.deployer ?? (s.publish.target === "local" ? localDeployer() : cloudflareDeployer());

    let test = testForApproval(db, approvalId);
    if (!test) {
      test = insertTest(db, {
        id: newTestId(),
        opportunityId: opp.id,
        conceptId: concept.id,
        bundleId: bundle.id,
        approvalId,
        projectName,
        url: null,
        target: deployer.target,
        status: "deploying",
        plan: concept.testPlan,
        startedAt: null,
      });
    } else updateTest(db, test.id, { status: "deploying" });
    log(`Publishing bundle v${bundle.version} (${bundle.hash.slice(0, 12)}) as test ${test.id} → ${deployer.target}${deployer.target === "cloudflare" ? ` project "${projectName}"` : ""}`);

    const page = bundle as StoredPage;
    await edge.registerTest({ id: test.id, status: "live", projectName, consentHash: pageConsentHash(page, s.operator) });
    log(`Registered ${test.id} at the edge (${edge.url})`);
    if (signal?.aborted) return fail("publishing was stopped");

    const dir = path.join(sitesDir(), test.id);
    writeSite(dir, renderStoredPage(page, { testId: test.id, edgeUrl: edge.url, operator: s.operator }, deps.now?.()));
    log(`Rendered the site into ${dir}`);
    const { url } = await deployer.deploy(dir, projectName, (line) => log(line), signal);
    await edge.registerTest({ id: test.id, status: "live", projectName, url, consentHash: pageConsentHash(page, s.operator) });

    const result = db.transaction((tx) => {
      const at = new Date().toISOString();
      updateTest(tx, test!.id, { status: "live", url, startedAt: at });
      lockPlan(tx, concept.id);
      tx.update(schema.assetBundles).set({ status: "published" }).where(eq(schema.assetBundles.id, bundle.id)).run();
      finishApproval(tx, approvalId, "executed", { url, testId: test!.id }, jobId);
      const current = getOpportunity(tx, opp.id)!;
      if (current.state === "ASSETS_READY") {
        transition(tx, {
          opportunityId: opp.id,
          to: "TESTING",
          actor: { ...HUMAN, name: `me (approval #${approvalId})` },
          reason: `Published ${url} — test plan locked`,
          jobId,
        });
      }
      const res = { url, testId: test!.id, bundleVersion: bundle.version };
      completeJob(tx, jobId, res);
      return res;
    });
    log(`Live at ${url}. The test plan is locked; changes now need a reason and show as amended.`);
    notify(db, { kind: "info", title: "Landing page is live", body: url, link: `/opportunities/${opp.id}?tab=test` });
    return { status: "done", result };
  } catch (err) {
    return fail(`publish failed: ${redact((err as Error).message)}`);
  }
}

/** UI preview of a bundle: the same files as publishing, nothing is sent anywhere. */
export function renderPreview(db: DB, bundleId: number): SiteFiles | undefined {
  const bundle = getBundle(db, bundleId);
  if (!bundle) return undefined;
  return renderStoredPage(bundle, { testId: "preview", edgeUrl: null, operator: getSettings(db).operator, preview: true });
}

/** A pitch's page, for your first look: rendered like a test page, never published, nothing sent anywhere. */
export function renderPitch(db: DB, pitchId: number): SiteFiles | undefined {
  const pitch = getPitch(db, pitchId);
  if (!pitch) return undefined;
  return renderStoredPage(pitch, { testId: "preview", edgeUrl: null, operator: getSettings(db).operator, preview: true });
}
