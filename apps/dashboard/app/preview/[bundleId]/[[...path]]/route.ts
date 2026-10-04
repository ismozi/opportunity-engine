import { CONTENT_TYPES, dashboardPageHeaders, pageBase, renderPreview } from "@oe/stages";
import { db } from "../../../../lib/db";
import { stripPreviewKey } from "../../../../lib/lan";

/**
 * Live preview of a bundle's landing page (same files as publishing; nothing is sent anywhere). Served sandboxed with
 * the production CSP: the page's scripts run in an opaque origin and can't reach the dashboard.
 */
export async function GET(req: Request, { params }: { params: Promise<{ bundleId: string; path?: string[] }> }) {
  const { bundleId, path = [] } = await params;
  const files = renderPreview(await db(), Number(bundleId));
  if (!files) return new Response("not found", { status: 404 });
  const { key, parts } = stripPreviewKey(path);
  const name = parts.length ? parts.join("/") : "index.html";
  const body = files[name];
  if (body === undefined || name === "_headers") return new Response("not found", { status: 404 });
  const ext = name.slice(name.lastIndexOf("."));
  // Fonts are bytes; everything else is text.
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: dashboardPageHeaders(name, CONTENT_TYPES[ext] ?? "text/plain; charset=utf-8", { base: pageBase(req.headers.get("host") ?? "127.0.0.1", "preview", bundleId, key) }),
  });
}
