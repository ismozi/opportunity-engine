import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CONTENT_TYPES, sitesDir } from "@oe/stages";

/** Serves landing pages published with the "local" target (development and demos). */
export async function GET(_req: Request, { params }: { params: Promise<{ testId: string; path?: string[] }> }) {
  const { testId, path: parts = [] } = await params;
  if (!/^t_[a-z0-9]{8,32}$/.test(testId)) return new Response("not found", { status: 404 });
  const root = path.join(sitesDir(), testId);
  const file = path.resolve(root, parts.length ? parts.join("/") : "index.html");
  if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile() || path.basename(file) === "_headers") {
    return new Response("not found", { status: 404 });
  }
  const ext = path.extname(file);
  return new Response(readFileSync(file), { headers: { "content-type": CONTENT_TYPES[ext] ?? "application/octet-stream", "cache-control": "no-store" } });
}
