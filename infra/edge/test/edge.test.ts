import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLocalEdge, type LocalEdge } from "../src/local";

const SECRET = "test-secret-0123456789abcdef";
const TEST = "t_abc123def456";
const ORIGIN = "https://demo-test.pages.dev";
let edge: LocalEdge;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return edge.fetch(`https://edge.example${path}`, {
    method: "POST",
    headers: { "content-type": "text/plain;charset=UTF-8", origin: ORIGIN, "user-agent": "Mozilla/5.0 (Macintosh) Safari", "cf-connecting-ip": "203.0.113.7", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const admin = (body: unknown, secret = SECRET) => post("/admin/tests", body, { authorization: `Bearer ${secret}` });
const sync = (qs = "", secret = SECRET) => edge.fetch(`https://edge.example/sync${qs}`, { headers: { authorization: `Bearer ${secret}` } });
const rows = (sql: string) => edge.sqlite.prepare(sql).all() as Array<Record<string, unknown>>;

beforeEach(async () => {
  edge = createLocalEdge({ secret: SECRET });
  expect((await admin({ id: TEST, status: "live", project_name: "demo-test", url: ORIGIN })).status).toBe(200);
});
afterEach(() => edge.close());

describe("analytics events (cookieless)", () => {
  it("stores a pageview with UTM and referrer host, a daily visitor hash, and no IP or user agent", async () => {
    const res = await post("/e", { t: TEST, v: "b", e: "pageview", p: "/", r: "https://forums.example.com/thread/1?x=1", u: { utm_source: "garmin-forums", utm_medium: "reply", utm_campaign: "demo" } });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toBeNull();
    const [e] = rows("SELECT * FROM events");
    expect(e).toMatchObject({ test_id: TEST, variant: "b", type: "pageview", referrer_host: "forums.example.com", utm_source: "garmin-forums", utm_medium: "reply" });
    expect(String(e!.visitor_hash)).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(e)).not.toContain("203.0.113.7");
    expect(JSON.stringify(e)).not.toContain("Safari");
  });

  it("gives the same visitor the same hash within a day, and a different person another", async () => {
    await post("/e", { t: TEST, e: "pageview" });
    await post("/e", { t: TEST, e: "pageview" });
    await post("/e", { t: TEST, e: "pageview" }, { "cf-connecting-ip": "198.51.100.9" });
    const hashes = rows("SELECT visitor_hash FROM events").map((r) => r.visitor_hash);
    expect(hashes[0]).toBe(hashes[1]);
    expect(hashes[2]).not.toBe(hashes[0]);
  });

  it("ignores bots, unknown event types, unknown or ended tests", async () => {
    await post("/e", { t: TEST, e: "pageview" }, { "user-agent": "Googlebot/2.1" });
    await post("/e", { t: TEST, e: "purchase" });
    await post("/e", { t: "t_unknown12345", e: "pageview" });
    await admin({ id: TEST, status: "ended" });
    await post("/e", { t: TEST, e: "pageview" });
    expect(rows("SELECT * FROM events")).toHaveLength(0);
  });

  it("answers CORS preflight and rejects oversized bodies", async () => {
    const pre = await edge.fetch("https://edge.example/e", { method: "OPTIONS" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    expect((await post("/e", "x".repeat(10_000))).status).toBe(400);
  });
});

describe("waitlist (CASL express consent)", () => {
  it("stores a signup only with the consent text the test was published with", async () => {
    const HASH = "0123456789abcdef0123456789abcdef";
    const T2 = "t_consent0001";
    expect((await admin({ id: T2, status: "live", consent_hash: HASH })).status).toBe(200);
    for (const ch of [undefined, "", "fedcba9876543210fedcba9876543210"]) {
      expect((await post("/signup", { t: T2, email: "a@example.com", consent: true, ch })).status).toBe(409);
    }
    expect(rows(`SELECT * FROM signups WHERE test_id = '${T2}'`)).toHaveLength(0);
    expect((await post("/signup", { t: T2, email: "a@example.com", consent: true, ch: HASH })).status).toBe(200);
    expect(rows(`SELECT consent_text_hash FROM signups WHERE test_id = '${T2}'`)).toEqual([{ consent_text_hash: HASH }]);
    // Ending the test later keeps the hash; a malformed hash is refused.
    await admin({ id: T2, status: "ended" });
    expect(rows(`SELECT consent_hash FROM tests WHERE id = '${T2}'`)).toEqual([{ consent_hash: HASH }]);
    expect((await admin({ id: T2, status: "live", consent_hash: "not-a-hash" })).status).toBe(400);
  });

  it("refuses a signup without an explicitly ticked consent box", async () => {
    for (const consent of [undefined, false, "true", 1]) {
      const res = await post("/signup", { t: TEST, email: "a@example.com", consent });
      expect(res.status).toBe(400);
    }
    expect(rows("SELECT * FROM signups")).toHaveLength(0);
  });

  it("stores a consented signup with its consent time and returns survey + manage tokens", async () => {
    const res = await post("/signup", { t: TEST, v: "a", email: " Pilot@Example.com ", consent: true, hp: "", ch: "abc123", u: { utm_source: "ukgser" } });
    const body = (await res.json()) as { ok: boolean; survey_token: string; manage_token: string };
    expect(body).toMatchObject({ ok: true });
    expect(body.survey_token).toMatch(/^[\w-]{20,}$/);
    const [s] = rows("SELECT * FROM signups");
    expect(s).toMatchObject({ email: "pilot@example.com", consent_text_hash: "abc123", utm_source: "ukgser", unsubscribed_at: null });
    expect(String(s!.consented_at)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("drops honeypot submissions silently, validates email, and does not duplicate", async () => {
    expect(await (await post("/signup", { t: TEST, email: "bot@example.com", consent: true, hp: "http://spam" })).json()).toMatchObject({ ok: true, survey_token: null });
    expect((await post("/signup", { t: TEST, email: "not-an-email", consent: true })).status).toBe(400);
    await post("/signup", { t: TEST, email: "a@example.com", consent: true });
    expect(await (await post("/signup", { t: TEST, email: "a@example.com", consent: true })).json()).toMatchObject({ ok: true, duplicate: true });
    expect(rows("SELECT * FROM signups")).toHaveLength(1);
  });

  it("rate-limits one device to 5 signups a day", async () => {
    for (let i = 0; i < 5; i++) expect((await post("/signup", { t: TEST, email: `p${i}@example.com`, consent: true })).status).toBe(200);
    expect((await post("/signup", { t: TEST, email: "p6@example.com", consent: true })).status).toBe(429);
  });

  it("records 3 survey answers once per signup", async () => {
    const { survey_token } = (await (await post("/signup", { t: TEST, email: "s@example.com", consent: true })).json()) as { survey_token: string };
    expect((await post("/survey", { token: survey_token, answers: ["QMapShack", "Folder import", "$39"] })).status).toBe(200);
    await post("/survey", { token: survey_token, answers: ["again"] });
    const answers = rows("SELECT answers FROM survey_answers");
    expect(answers).toHaveLength(1);
    expect(JSON.parse(String(answers[0]!.answers))).toEqual(["QMapShack", "Folder import", "$39"]);
  });
});

describe("unsubscribe and delete-my-data", () => {
  it("unsubscribes by manage token and logs it for sync", async () => {
    const { manage_token } = (await (await post("/signup", { t: TEST, email: "u@example.com", consent: true })).json()) as { manage_token: string };
    await post("/unsubscribe", { token: manage_token });
    expect(rows("SELECT unsubscribed_at FROM signups")[0]!.unsubscribed_at).toBeTruthy();
    expect(rows("SELECT * FROM unsubscribes")).toHaveLength(1);
  });

  it("deletes a person's data by token or by email, leaving only an anonymous tombstone", async () => {
    const a = (await (await post("/signup", { t: TEST, email: "a@example.com", consent: true })).json()) as { manage_token: string; survey_token: string };
    await post("/survey", { token: a.survey_token, answers: ["x", "y", "z"] });
    await post("/signup", { t: TEST, email: "b@example.com", consent: true }, { "cf-connecting-ip": "198.51.100.1" });
    await post("/delete", { token: a.manage_token });
    await post("/delete", { t: TEST, email: "B@example.com" });
    expect(rows("SELECT * FROM signups")).toHaveLength(0);
    expect(rows("SELECT * FROM survey_answers")).toHaveLength(0);
    const tombstones = rows("SELECT * FROM deletions");
    expect(tombstones).toHaveLength(2);
    expect(JSON.stringify(tombstones)).not.toContain("@example.com");
  });

  it("answers ok for unknown addresses (no email enumeration)", async () => {
    expect(await (await post("/delete", { t: TEST, email: "nobody@example.com" })).json()).toEqual({ ok: true });
  });
});

describe("sync and admin endpoints", () => {
  it("require the shared secret", async () => {
    expect((await sync("", "wrong-secret-0123456789abcd")).status).toBe(401);
    expect((await edge.fetch("https://edge.example/sync")).status).toBe(401);
    expect((await admin({ id: TEST, status: "live" }, "wrong-secret-0123456789abcd")).status).toBe(401);
  });

  it("returns new rows after each cursor", async () => {
    await post("/e", { t: TEST, e: "pageview" });
    await post("/e", { t: TEST, e: "cta_click", x: "hero" });
    const { manage_token } = (await (await post("/signup", { t: TEST, email: "c@example.com", consent: true })).json()) as { manage_token: string };
    await post("/unsubscribe", { token: manage_token });
    const first = (await (await sync()).json()) as Record<string, Array<{ id: number }>> & { more: boolean };
    expect(first.events).toHaveLength(2);
    expect(first.signups).toHaveLength(1);
    expect(first.unsubscribes).toHaveLength(1);
    expect(first.more).toBe(false);
    expect(Object.keys(first.signups[0]!)).not.toContain("manage_token");
    const next = (await (await sync(`?events=${first.events.at(-1)!.id}&signups=1&unsubscribes=1`)).json()) as Record<string, unknown[]>;
    expect(next.events).toHaveLength(0);
    expect(next.signups).toHaveLength(0);
  });
});

describe("local edge migrations", () => {
  it("apply once and survive a restart on the same file", async () => {
    const { mkdtempSync } = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "oe-edge-")), "edge.sqlite");
    const first = createLocalEdge({ secret: SECRET, file });
    first.close();
    const second = createLocalEdge({ secret: SECRET, file });
    expect((second.sqlite.prepare("SELECT name FROM d1_migrations").all() as Array<{ name: string }>).map((r) => r.name)).toEqual(["0001_init.sql", "0002_consent_hash.sql"]);
    second.close();
  });
});
