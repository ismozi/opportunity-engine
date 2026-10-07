import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { VIDEO_FILE_NAME } from "@oe/core";
import { videosDir } from "@oe/stages";
import { db } from "../../../lib/db";

/**
 * A rendered pitch video (`job-<id>.mp4`) or its poster (`job-<id>.jpg`) from the videos dir, with byte ranges so the
 * player can seek. Only names the Video stage writes are served; nothing else in the folder is reachable.
 */
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  await db();
  const { file } = await params;
  if (!VIDEO_FILE_NAME.test(file)) return new Response("not found", { status: 404 });
  const full = path.join(videosDir(), file);
  let size: number;
  try {
    size = statSync(full).size;
  } catch {
    return new Response("not found", { status: 404 });
  }
  const type = file.endsWith(".mp4") ? "video/mp4" : "image/jpeg";
  const base = { "content-type": type, "accept-ranges": "bytes", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    const body = Readable.toWeb(createReadStream(full, { start, end })) as ReadableStream;
    return new Response(body, { status: 206, headers: { ...base, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) } });
  }
  const download: Record<string, string> = new URL(req.url).searchParams.has("download") ? { "content-disposition": `attachment; filename="${file}"` } : {};
  return new Response(Readable.toWeb(createReadStream(full)) as ReadableStream, { headers: { ...base, ...download, "content-length": String(size) } });
}
