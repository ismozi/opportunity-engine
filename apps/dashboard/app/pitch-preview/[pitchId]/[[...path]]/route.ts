import { CONTENT_TYPES, dashboardPageHeaders, pageBase, renderPitch } from "@oe/stages";
import { db } from "../../../../lib/db";
import { stripPreviewKey } from "../../../../lib/lan";

/** A pitch's landing page for your first look (never published, nothing sent anywhere), served sandboxed like a preview. */
export async function GET(req: Request, { params }: { params: Promise<{ pitchId: string; path?: string[] }> }) {
  const { pitchId, path = [] } = await params;
  const files = renderPitch(await db(), Number(pitchId));
  if (!files) return new Response("not found", { status: 404 });
  const { key, parts } = stripPreviewKey(path);
  const name = parts.length ? parts.join("/") : "index.html";
  const body = files[name];
  if (body === undefined || name === "_headers") return new Response("not found", { status: 404 });
  const ext = name.slice(name.lastIndexOf("."));
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: dashboardPageHeaders(name, CONTENT_TYPES[ext] ?? "text/plain; charset=utf-8", { base: pageBase(req.headers.get("host") ?? "127.0.0.1", "pitch-preview", pitchId, key) }),
  });
}
