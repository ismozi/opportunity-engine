import { CONTENT_TYPES, renderPitch } from "@oe/stages";
import { db } from "../../../../lib/db";

/** A pitch's landing page for your first look (same template as a test page; never published, nothing sent anywhere). */
export async function GET(_req: Request, { params }: { params: Promise<{ pitchId: string; path?: string[] }> }) {
  const { pitchId, path = [] } = await params;
  const files = renderPitch(await db(), Number(pitchId));
  if (!files) return new Response("not found", { status: 404 });
  const name = path.length ? path.join("/") : "index.html";
  const body = files[name];
  if (body === undefined || name === "_headers") return new Response("not found", { status: 404 });
  const ext = name.slice(name.lastIndexOf("."));
  return new Response(typeof body === "string" ? body : new Uint8Array(body), { headers: { "content-type": CONTENT_TYPES[ext] ?? "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
