import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { dbPath, migrationsDir } from "../paths";
import * as schema from "./schema";

export type DB = BetterSQLite3Database<typeof schema> & { $client: Database.Database };
/** A DB handle or a transaction handle (same query API with better-sqlite3). */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0] | DB;

export function openDb(file: string = dbPath(), opts: { migrate?: boolean } = {}): DB {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL"); // worker + dashboard share the file
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("synchronous = NORMAL");
  const db = drizzle(sqlite, { schema }) as DB;
  if (opts.migrate !== false) {
    try {
      migrate(db, { migrationsFolder: migrationsDir() });
    } catch (err) {
      // Worker and dashboard may start together on a fresh DB; the loser of that race sees the tables already
      // created. A second pass finds the migration recorded and is a no-op.
      if (!/already exists/i.test(String((err as Error).message))) throw err;
      migrate(db, { migrationsFolder: migrationsDir() });
    }
  }
  return db;
}

/** In-memory DB with migrations applied (tests). */
export function openTestDb(): DB {
  return openDb(":memory:");
}

export const nowIso = () => new Date().toISOString();
