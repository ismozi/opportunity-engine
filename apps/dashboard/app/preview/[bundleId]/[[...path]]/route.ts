import { CONTENT_TYPES, renderPreview } from "@oe/stages";
import { db } from "../../../../lib/db";

/** Live preview of a bundle's landing page (same template as publishing; nothing is sent anywhere). */
export async function GET(_req: Request, { params }: { params: Promise<{ bundleId: string; path?: string[] }> }) {
  const { bundleId, path = [] } = await params;
  const files = renderPreview(await db(), Number(bundleId));
  if (!files) return new Response("not found", { status: 404 });
  const name = path.length ? path.join("/") : "index.html";
  const body = files[name];
  if (body === undefined || name === "_headers") return new Response("not found", { status: 404 });
  const ext = name.slice(name.lastIndexOf("."));
  // Fonts are bytes; everything else is text.
  return new Response(typeof body === "string" ? body : new Uint8Array(body), { headers: { "content-type": CONTENT_TYPES[ext] ?? "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
