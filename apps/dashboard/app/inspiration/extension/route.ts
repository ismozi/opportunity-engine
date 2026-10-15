import { readFile } from "node:fs/promises";
import path from "node:path";
import { connection } from "next/server";
import { repoRoot } from "@oe/core";
import { zipFiles } from "../../../lib/zip";

export async function GET() {
  await connection();
  const files = ["manifest.json", "background.js", "bridge.js", "bookmarks.js", "README.md"];
  const entries = await Promise.all(files.map(async (name) => ({ name: `oe-x-bookmarks/${name}`, data: await readFile(path.join(repoRoot(), "apps/bookmark-extension", name)) })));
  return new Response(new Uint8Array(zipFiles(entries)), { headers: {
    "content-type": "application/zip", "content-disposition": 'attachment; filename="oe-x-bookmarks.zip"', "cache-control": "no-store",
  } });
}
