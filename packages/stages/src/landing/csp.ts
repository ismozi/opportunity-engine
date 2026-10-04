/**
 * The Content-Security-Policy every landing page is served with. The server sets it (Cloudflare Pages `_headers`, the
 * dashboard's preview routes), never the page: a CSP meta tag a page adds can only tighten it. Pages may load only
 * their own files and talk only to the edge; no third-party scripts, styles, fonts, images, frames or workers.
 */

export interface CspOptions {
  /** Edge Worker base URL, the only place a page may send data. null = nothing (previews). */
  edgeUrl: string | null;
  /** Who may frame the page: production allows nobody, the dashboard frames its previews. */
  frameAncestors: "'none'" | "'self'";
}

export function pageCsp({ edgeUrl, frameAncestors }: CspOptions): string {
  const connect = edgeUrl ? new URL(edgeUrl).origin : "'none'";
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "manifest-src 'none'",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");
}

/**
 * Sandbox flags for anything the dashboard shows of an agent's page: scripts and forms run, but in an opaque origin
 * (never `allow-same-origin`), so a page's script can't read the dashboard, its cookies or call its server actions.
 * No popups and no top-level navigation either.
 */
export const PREVIEW_SANDBOX = "allow-scripts allow-forms";

/**
 * Headers for a landing-page file served by the dashboard (previews and the "local" publish target).
 * - The CSP's `'self'` becomes the page's own directory (`base`, e.g. `http://127.0.0.1:3000/preview/12/`): on the
 *   dashboard's origin a page may load its own files and nothing else, so an image or script tag can't call the
 *   dashboard's routes either.
 * - The CSP carries the `sandbox` directive, so a preview opened in its own tab is as isolated as one in a sandboxed
 *   iframe: an opaque origin, no cookies, no server actions, no popups, no top-level navigation.
 * `csp` defaults to the preview policy (nothing may be sent anywhere).
 */
export function dashboardPageHeaders(fileName: string, contentType: string, opts: { base: string; csp?: string }): Record<string, string> {
  const csp = scopeCsp(opts.csp ?? pageCsp({ edgeUrl: null, frameAncestors: "'self'" }), opts.base);
  const headers: Record<string, string> = {
    "content-type": contentType,
    "cache-control": "no-store",
    "content-security-policy": `${csp}; sandbox ${PREVIEW_SANDBOX}`,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  };
  // A sandboxed page has an opaque origin, so the loads browsers make in CORS mode (fonts, CSS mask images, anything
  // with a `crossorigin` attribute) count as cross-origin. A page's assets are meant to be public anyway; its HTML
  // pages (which carry your identity in the consent text) are never readable cross-origin.
  if (!/\.html?$/i.test(fileName)) headers["access-control-allow-origin"] = "*";
  return headers;
}

/** Narrows `'self'` to one directory. frame-ancestors keeps `'self'` (the dashboard frames its previews). */
export function scopeCsp(csp: string, base: string): string {
  const dir = base.endsWith("/") ? base : `${base}/`;
  return csp
    .split(";")
    .map((d) => (d.trim().startsWith("frame-ancestors") ? d : d.replace(/'self'/g, dir)))
    .join(";");
}

/**
 * The directory a dashboard-served page lives in: `/<kind>/<id>/` plus the LAN key segment when the URL has one, on
 * the host the browser used (the Host header, which proxy.ts has already checked). Not `request.url`: Next reports
 * its own hostname there ("localhost" for a page opened at 127.0.0.1), and the scoped CSP would block the page.
 */
export function pageBase(host: string, kind: string, id: string, keySegment?: string): string {
  return `http://${host}/${kind}/${encodeURIComponent(id)}/${keySegment ? `${keySegment}/` : ""}`;
}

/** Reads the `/*` block of a Cloudflare Pages `_headers` file (what a locally published site is served with). */
export function parseHeadersFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inAll = false;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      inAll = line.trim() === "/*";
      continue;
    }
    if (!inAll) continue;
    const at = line.indexOf(":");
    if (at > 0) out[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}
