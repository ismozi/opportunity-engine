import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CONTENT_TYPES, dashboardPageHeaders, pageBase, parseHeadersFile, sitesDir } from "@oe/stages";
import { stripPreviewKey } from "../../../../lib/lan";

/**
 * Serves landing pages published with the "local" target (development and demos), with the CSP from the site's own
 * `_headers` file (what Cloudflare Pages would send) plus a sandbox: on this origin the page must not reach the
 * dashboard.
 */
export async function GET(req: Request, { params }: { params: Promise<{ testId: string; path?: string[] }> }) {
  const { testId, path: rawParts = [] } = await params;
  if (!/^t_[a-z0-9]{8,32}$/.test(testId)) return new Response("not found", { status: 404 });
  const { key, parts } = stripPreviewKey(rawParts);
  const root = path.join(sitesDir(), testId);
  const file = path.resolve(root, parts.length ? parts.join("/") : "index.html");
  if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile() || path.basename(file) === "_headers") {
    return new Response("not found", { status: 404 });
  }
  const headersFile = path.join(root, "_headers");
  const csp = existsSync(headersFile) ? parseHeadersFile(readFileSync(headersFile, "utf8"))["content-security-policy"] : undefined;
  const ext = path.extname(file);
  return new Response(readFileSync(file), { headers: dashboardPageHeaders(file, CONTENT_TYPES[ext] ?? "application/octet-stream", { base: pageBase(req.headers.get("host") ?? "127.0.0.1", "sites", testId, key), csp }) });
}
