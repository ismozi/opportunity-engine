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

export function applyEdgeMigrations(db: Database.Database): void {
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(path.join(MIGRATIONS, file), "utf8"));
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
