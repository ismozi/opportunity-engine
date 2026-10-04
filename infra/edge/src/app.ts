/**
 * Opportunity Engine edge Worker (Cloudflare Workers + D1). One deployment serves every landing page:
 *   POST /e            cookieless analytics events (pageview, scroll, cta_click, fake_door_click)
 *   POST /signup       waitlist signup with express consent (CASL), honeypot, per-visitor rate limit
 *   POST /survey       3 survey answers after signup
 *   POST /unsubscribe  by manage token
 *   POST /delete       delete-my-data, by manage token or by test + email (always answers ok)
 *   GET  /sync         new rows for the local worker            (Authorization: Bearer OE_EDGE_SECRET)
 *   POST /admin/tests  register / end a test, with the hash of its consent text (Authorization: Bearer OE_EDGE_SECRET)
 *   GET  /health
 * Bodies are sent as text/plain JSON so browsers make simple (preflight-free) CORS requests.
 * No cookies, no IP addresses and no user agents are stored.
 */

export interface D1Result {
  meta: { last_row_id?: number; changes?: number };
}
export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<D1Result>;
}
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(statements: D1Stmt[]): Promise<unknown[]>;
}

export interface Env {
  DB: D1Like;
  OE_EDGE_SECRET: string;
}

const EVENT_TYPES = new Set(["pageview", "scroll", "cta_click", "fake_door_click"]);
const TEST_ID = /^t_[a-z0-9]{8,32}$/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl\/|wget|python-requests|httpclient/i;
const MAX_BODY = 8_192;
const SYNC_LIMIT = 500;
const SIGNUPS_PER_VISITOR_PER_DAY = 5;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
  "access-control-max-age": "86400",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS } });
}

const noContent = () => new Response(null, { status: 204, headers: { "cache-control": "no-store", ...CORS } });
const nowIso = () => new Date().toISOString();

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function token(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().slice(0, max);
  return s || null;
}

/** utm values: short, printable, no markup. */
function utm(v: unknown): string | null {
  const s = str(v, 100);
  return s ? s.replace(/[^\w .:/@+-]/g, "").slice(0, 100) || null : null;
}

async function body(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Same person on the same day and test → same hash; nothing reversible is kept. */
async function visitorHash(env: Env, req: Request, testId: string): Promise<string> {
  const day = nowIso().slice(0, 10);
  const salt = await sha256Hex(`${env.OE_EDGE_SECRET}:${day}`);
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "";
  const ua = req.headers.get("user-agent") ?? "";
  return (await sha256Hex(`${salt}|${testId}|${ip}|${ua}`)).slice(0, 16);
}

function referrerHost(raw: unknown, req: Request): string | null {
  const r = str(raw, 500);
  if (!r) return null;
  try {
    const host = new URL(r).host.toLowerCase();
    const own = req.headers.get("origin");
    return own && new URL(own).host === host ? null : host;
  } catch {
    return null;
  }
}

function country(req: Request): string | null {
  const cf = (req as unknown as { cf?: { country?: string } }).cf;
  return str(cf?.country ?? req.headers.get("cf-ipcountry"), 2);
}

async function liveTest(env: Env, id: unknown): Promise<string | null> {
  return (await liveTestRow(env, id))?.id ?? null;
}

async function liveTestRow(env: Env, id: unknown): Promise<{ id: string; consent_hash: string | null } | null> {
  if (typeof id !== "string" || !TEST_ID.test(id)) return null;
  return await env.DB.prepare("SELECT id, consent_hash FROM tests WHERE id = ? AND status = 'live'").bind(id).first<{ id: string; consent_hash: string | null }>();
}

function utmFields(u: unknown) {
  const o = u && typeof u === "object" ? (u as Record<string, unknown>) : {};
  return { source: utm(o.utm_source), medium: utm(o.utm_medium), campaign: utm(o.utm_campaign), content: utm(o.utm_content), term: utm(o.utm_term) };
}

async function event(req: Request, env: Env): Promise<Response> {
  if (BOT.test(req.headers.get("user-agent") ?? "")) return noContent();
  const b = await body(req);
  if (!b) return json({ error: "bad request" }, 400);
  const testId = await liveTest(env, b.t);
  const type = str(b.e, 32);
  if (!testId || !type || !EVENT_TYPES.has(type)) return noContent(); // unknown or ended tests are ignored silently
  const u = utmFields(b.u);
  await env.DB.prepare(
    `INSERT INTO events (test_id, variant, type, path, referrer_host, utm_source, utm_medium, utm_campaign, utm_content, utm_term, value, visitor_hash, country, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(testId, str(b.v, 8), type, str(b.p, 200), referrerHost(b.r, req), u.source, u.medium, u.campaign, u.content, u.term, str(b.x, 40), await visitorHash(env, req, testId), country(req), nowIso())
    .run();
  return noContent();
}

async function signup(req: Request, env: Env): Promise<Response> {
  const b = await body(req);
  if (!b) return json({ ok: false, error: "bad request" }, 400);
  const test = await liveTestRow(env, b.t);
  if (!test) return json({ ok: false, error: "This waitlist is closed." }, 404);
  const testId = test.id;
  if (typeof b.hp === "string" && b.hp.trim() !== "") return json({ ok: true, survey_token: null, manage_token: null }); // honeypot: pretend success
  if (b.consent !== true) return json({ ok: false, error: "Please tick the consent box: we only email you if you agree." }, 400);
  // The page must have shown exactly the consent text this test was published with.
  if (test.consent_hash && b.ch !== test.consent_hash) return json({ ok: false, error: "This page's consent text is out of date, so no signup was stored. Please reload the page." }, 409);
  const email = str(b.email, 254)?.toLowerCase();
  if (!email || !EMAIL.test(email)) return json({ ok: false, error: "Please enter a valid email address." }, 400);

  const vh = await visitorHash(env, req, testId);
  const since = `${nowIso().slice(0, 10)}T00:00:00.000Z`;
  const recent = await env.DB.prepare("SELECT count(*) AS n FROM signups WHERE test_id = ? AND visitor_hash = ? AND created_at >= ?").bind(testId, vh, since).first<{ n: number }>();
  if ((recent?.n ?? 0) >= SIGNUPS_PER_VISITOR_PER_DAY) return json({ ok: false, error: "Too many signups from this device today." }, 429);

  const existing = await env.DB.prepare("SELECT id FROM signups WHERE test_id = ? AND email = ?").bind(testId, email).first<{ id: number }>();
  if (existing) return json({ ok: true, duplicate: true, survey_token: null, manage_token: null });

  const surveyToken = token();
  const manageToken = token();
  const u = utmFields(b.u);
  await env.DB.prepare(
    `INSERT INTO signups (test_id, variant, email, consented_at, consent_text_hash, survey_token, manage_token, visitor_hash, utm_source, utm_medium, utm_campaign, referrer_host, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(testId, str(b.v, 8), email, nowIso(), str(b.ch, 64), surveyToken, manageToken, vh, u.source, u.medium, u.campaign, referrerHost(b.r, req), nowIso())
    .run();
  return json({ ok: true, survey_token: surveyToken, manage_token: manageToken });
}

async function survey(req: Request, env: Env): Promise<Response> {
  const b = await body(req);
  const tok = b ? str(b.token, 64) : null;
  const answers = b && Array.isArray(b.answers) ? b.answers.slice(0, 3).map((a) => (typeof a === "string" ? a.trim().slice(0, 1000) : "")) : null;
  if (!tok || !answers) return json({ ok: false, error: "bad request" }, 400);
  const s = await env.DB.prepare("SELECT id, test_id FROM signups WHERE survey_token = ?").bind(tok).first<{ id: number; test_id: string }>();
  if (!s) return json({ ok: false, error: "unknown token" }, 404);
  const done = await env.DB.prepare("SELECT id FROM survey_answers WHERE signup_id = ?").bind(s.id).first();
  if (!done) {
    await env.DB.prepare("INSERT INTO survey_answers (signup_id, test_id, answers, created_at) VALUES (?, ?, ?, ?)").bind(s.id, s.test_id, JSON.stringify(answers), nowIso()).run();
  }
  return json({ ok: true });
}

async function unsubscribe(req: Request, env: Env): Promise<Response> {
  const b = await body(req);
  const tok = b ? str(b.token, 64) : null;
  if (!tok) return json({ ok: false, error: "bad request" }, 400);
  const s = await env.DB.prepare("SELECT id, unsubscribed_at FROM signups WHERE manage_token = ?").bind(tok).first<{ id: number; unsubscribed_at: string | null }>();
  if (s && !s.unsubscribed_at) {
    const at = nowIso();
    await env.DB.batch([
      env.DB.prepare("UPDATE signups SET unsubscribed_at = ? WHERE id = ?").bind(at, s.id),
      env.DB.prepare("INSERT INTO unsubscribes (signup_id, at) VALUES (?, ?)").bind(s.id, at),
    ]);
  }
  return json({ ok: true });
}

async function deleteData(req: Request, env: Env): Promise<Response> {
  const b = await body(req);
  if (!b) return json({ ok: false, error: "bad request" }, 400);
  const tok = str(b.token, 64);
  let rows: Array<{ id: number; test_id: string }> = [];
  if (tok) {
    rows = (await env.DB.prepare("SELECT id, test_id FROM signups WHERE manage_token = ?").bind(tok).all<{ id: number; test_id: string }>()).results;
  } else {
    const email = str(b.email, 254)?.toLowerCase();
    const testId = typeof b.t === "string" && TEST_ID.test(b.t) ? b.t : null;
    if (email && testId) rows = (await env.DB.prepare("SELECT id, test_id FROM signups WHERE test_id = ? AND email = ?").bind(testId, email).all<{ id: number; test_id: string }>()).results;
  }
  const at = nowIso();
  for (const r of rows) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM survey_answers WHERE signup_id = ?").bind(r.id),
      env.DB.prepare("DELETE FROM signups WHERE id = ?").bind(r.id),
      env.DB.prepare("DELETE FROM unsubscribes WHERE signup_id = ?").bind(r.id),
      env.DB.prepare("INSERT INTO deletions (signup_id, test_id, at) VALUES (?, ?, ?)").bind(r.id, r.test_id, at),
    ]);
  }
  // Same answer whether or not the address was on the list (no email enumeration).
  return json({ ok: true });
}

function authorized(req: Request, env: Env): boolean {
  const header = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${env.OE_EDGE_SECRET}`;
  if (!env.OE_EDGE_SECRET || env.OE_EDGE_SECRET.length < 16 || header.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < header.length; i++) diff |= header.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function sync(req: Request, env: Env, url: URL): Promise<Response> {
  if (!authorized(req, env)) return json({ error: "unauthorized" }, 401);
  const after = (k: string) => Math.max(0, Number.parseInt(url.searchParams.get(k) ?? "0", 10) || 0);
  const q = async (sql: string, cursor: number) => (await env.DB.prepare(sql).bind(cursor, SYNC_LIMIT).all()).results;
  const events = await q("SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?", after("events"));
  const signups = await q(
    "SELECT id, test_id, variant, email, consented_at, consent_text_hash, utm_source, utm_medium, utm_campaign, referrer_host, created_at FROM signups WHERE id > ? ORDER BY id LIMIT ?",
    after("signups"),
  );
  const survey = await q("SELECT * FROM survey_answers WHERE id > ? ORDER BY id LIMIT ?", after("survey"));
  const unsubscribes = await q("SELECT * FROM unsubscribes WHERE id > ? ORDER BY id LIMIT ?", after("unsubscribes"));
  const deletions = await q("SELECT * FROM deletions WHERE id > ? ORDER BY id LIMIT ?", after("deletions"));
  const more = [events, signups, survey, unsubscribes, deletions].some((r) => r.length === SYNC_LIMIT);
  return json({ events, signups, survey, unsubscribes, deletions, more });
}

async function adminTests(req: Request, env: Env): Promise<Response> {
  if (!authorized(req, env)) return json({ error: "unauthorized" }, 401);
  const b = await body(req);
  if (!b || typeof b.id !== "string" || !TEST_ID.test(b.id) || (b.status !== "live" && b.status !== "ended")) return json({ error: "bad request" }, 400);
  if (b.consent_hash !== undefined && (typeof b.consent_hash !== "string" || !/^[0-9a-f]{32}$/.test(b.consent_hash))) return json({ error: "bad request" }, 400);
  const at = nowIso();
  await env.DB.prepare(
    `INSERT INTO tests (id, status, project_name, url, consent_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET status = excluded.status, project_name = coalesce(excluded.project_name, tests.project_name), url = coalesce(excluded.url, tests.url), consent_hash = coalesce(excluded.consent_hash, tests.consent_hash), updated_at = excluded.updated_at`,
  )
    .bind(b.id, b.status, str(b.project_name, 64), str(b.url, 300), (b.consent_hash as string | undefined) ?? null, at, at)
    .run();
  return json({ ok: true });
}

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    switch (`${req.method} ${url.pathname}`) {
      case "GET /health":
        return json({ ok: true, service: "oe-edge" });
      case "POST /e":
        return await event(req, env);
      case "POST /signup":
        return await signup(req, env);
      case "POST /survey":
        return await survey(req, env);
      case "POST /unsubscribe":
        return await unsubscribe(req, env);
      case "POST /delete":
        return await deleteData(req, env);
      case "GET /sync":
        return await sync(req, env, url);
      case "POST /admin/tests":
        return await adminTests(req, env);
      default:
        return json({ error: "not found" }, 404);
    }
  } catch {
    return json({ error: "server error" }, 500);
  }
}
