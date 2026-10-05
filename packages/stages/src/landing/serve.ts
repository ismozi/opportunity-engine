import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { CONTENT_TYPES, type SiteFiles } from "./render";
import { parseHeadersFile } from "./csp";

/**
 * Serves a rendered site on 127.0.0.1 the way Cloudflare Pages would: its own origin, the headers from its `_headers`
 * file (the CSP included), `_headers` itself never served. For the page checks; never reachable from outside.
 */
export async function serveSite(files: SiteFiles): Promise<{ url: string; requests: string[]; close(): Promise<void> }> {
  const headers = files._headers ? parseHeadersFile(String(files._headers)) : {};
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    requests.push(`${req.method} ${pathname}`);
    const name = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const body = name.startsWith("_") ? undefined : files[name];
    if (req.method !== "GET" || body === undefined) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { ...headers, "content-type": CONTENT_TYPES[path.extname(name)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    requests,
    close: () => new Promise((ok) => server.close(() => ok())),
  };
}
