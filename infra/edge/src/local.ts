/**
 * Runs the edge app in-process on SQLite (better-sqlite3) behind a D1-compatible shim — for tests and
 * `pnpm demo:m2`. Never bundled into the deployed Worker (src/index.ts does not import this file).
 * For a byte-for-byte Workers runtime locally, use `pnpm edge:dev` (wrangler dev + local D1) instead.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { handle, type D1Like, type D1Result, type D1Stmt, type Env } from "./app";

const MIGRATIONS = path.join(import.meta.dirname, "..", "migrations");

type Row = Record<string, unknown>;

class SqliteStmt implements D1Stmt {
  constructor(
    private readonly db: Database.Database,
    private readonly sql: string,
    private readonly values: unknown[] = [],
  ) {}
  bind(...values: unknown[]): D1Stmt {
    return new SqliteStmt(this.db, this.sql, values.map((v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v)));
  }
  async first<T = Row>(): Promise<T | null> {
    return ((this.db.prepare(this.sql).get(...this.values) as T | undefined) ?? null) as T | null;
  }
  async all<T = Row>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...this.values) as T[] };
  }
  async run(): Promise<D1Result> {
    const r = this.db.prepare(this.sql).run(...this.values);
    return { meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } };
  }
  /** Used by batch(): synchronous so the whole batch fits in one SQLite transaction. */
  runSync(): void {
    this.db.prepare(this.sql).run(...this.values);
  }
}

export function d1FromSqlite(db: Database.Database): D1Like {
  return {
    prepare: (sql: string) => new SqliteStmt(db, sql),
    batch: async (statements: D1Stmt[]) => {
      db.transaction(() => {
        for (const s of statements) (s as SqliteStmt).runSync();
      })();
      return statements.map(() => ({ success: true }));
    },
  };
}

/** Applies each migration once, recorded in d1_migrations (the same table `wrangler d1 migrations apply` uses). */
export function applyEdgeMigrations(db: Database.Database): void {
  db.exec("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  const applied = new Set((db.prepare("SELECT name FROM d1_migrations").all() as Array<{ name: string }>).map((r) => r.name));
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    if (applied.has(file)) continue;
    db.transaction(() => {
      db.exec(readFileSync(path.join(MIGRATIONS, file), "utf8"));
      db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(file);
    })();
  }
}

export interface LocalEdge {
  env: Env;
  sqlite: Database.Database;
  /** A fetch that routes to the edge app (pass it wherever a real fetch to the Worker would go). */
  fetch: typeof fetch;
  close(): void;
}

export function createLocalEdge(opts: { secret: string; file?: string }): LocalEdge {
  const sqlite = new Database(opts.file ?? ":memory:");
  applyEdgeMigrations(sqlite);
  const env: Env = { DB: d1FromSqlite(sqlite), OE_EDGE_SECRET: opts.secret };
  const f = (async (input: string | URL | Request, init?: RequestInit) => handle(input instanceof Request ? input : new Request(input, init), env)) as typeof fetch;
  return { env, sqlite, fetch: f, close: () => sqlite.close() };
}

/**
 * Serves the edge app over HTTP on 127.0.0.1 (demo mode): landing pages in the browser post to it like they would
 * to the deployed Worker. The client address is passed as cf-connecting-ip so visitor hashing behaves the same.
 */
export async function serveLocalEdge(opts: { port: number; secret: string; file?: string }): Promise<{ url: string; close(): Promise<void>; edge: LocalEdge }> {
  const http = await import("node:http");
  const edge = createLocalEdge({ secret: opts.secret, file: opts.file });
  let port = opts.port; // 0 picks a free port (tests, page checks)
  const server = http.createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      headers.set("cf-connecting-ip", req.socket.remoteAddress ?? "");
      const method = req.method ?? "GET";
      const request = new Request(`http://127.0.0.1:${port}${req.url ?? "/"}`, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks),
      });
      const response = await handle(request, edge.env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, "127.0.0.1", resolve);
  });
  port = (server.address() as import("node:net").AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    edge,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          edge.close();
          resolve();
        });
      }),
  };
}
