import "server-only";
import { connection } from "next/server";
import { dbPath, openDb, type DB } from "@oe/core";

const g = globalThis as unknown as { __oeDb?: DB; __oeDbPath?: string };

/** One SQLite connection per server process (kept across dev hot reloads). Shared with the worker via WAL. */
export function getDb(): DB {
  const file = dbPath();
  if (!g.__oeDb || g.__oeDbPath !== file) {
    g.__oeDb = openDb(file);
    g.__oeDbPath = file;
  }
  return g.__oeDb;
}

/**
 * For pages and route handlers: waits for the request first, so synchronous SQLite reads never run at build time.
 */
export async function db(): Promise<DB> {
  await connection();
  return getDb();
}

export const isDemo = () => process.env.OE_DEMO === "1";
