import { createHmac, timingSafeEqual } from "node:crypto";
import os from "node:os";

/**
 * Phone access on your own network (opt-in with OE_DASHBOARD_LAN=1). The dashboard stays localhost-only by default.
 * With LAN access on, a request from another device needs a pairing cookie, set once by opening the pairing link
 * (`?pair=<token>`) that `pnpm start` / `pnpm dev` print as a QR code. Loopback requests never need it.
 * Plain functions with no Next imports: the proxy, the launcher and next.config all use them.
 */

export const PAIR_PARAM = "pair";
export const PAIR_COOKIE = "oe_pair";
/** Browsers cap cookie lifetimes at 400 days. Delete data/dashboard-token to unpair every device. */
export const PAIR_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const PRIVATE_V4 = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;
// Tailscale (100.64.0.0/10, shared address space): reachable only from devices on your own tailnet.
const TAILSCALE_V4 = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/;
// mDNS names such as my-mac.local: they only resolve on the local network.
const MDNS = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.local$/i;

export type HostKind = "loopback" | "lan" | "other";

/**
 * Classifies a Host header. Only IP literals in private ranges (Tailscale's included) and .local names count as LAN:
 * a DNS-rebinding page reaches the server under its own domain name, which lands in "other" and is refused. Tailscale
 * names (*.ts.net) are domain names too, so a tailnet device uses the 100.x address.
 */
export function hostKind(host: string): HostKind {
  if (LOOPBACK.test(host)) return "loopback";
  const name = host.replace(/:\d+$/, "");
  if (PRIVATE_V4.test(name) || TAILSCALE_V4.test(name) || MDNS.test(name)) return "lan";
  return "other";
}

/** A Tailscale address (for labelling the pairing links). */
export const isTailscale = (ip: string) => TAILSCALE_V4.test(ip);

export function tokenMatches(given: string | undefined, token: string): boolean {
  if (!given || !token) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type Access =
  | { kind: "allow" }
  | { kind: "pair" } // valid pairing link: set the cookie and redirect to the same URL without the token
  | { kind: "deny"; status: 401 | 403; message: string };

/**
 * Landing-page previews run sandboxed in an opaque origin, so the browser doesn't send the pairing cookie with the
 * requests the page itself makes (its stylesheet, script, fonts). With LAN access on, the preview's URL carries a key
 * instead: an HMAC of the pairing token scoped to that one preview (`/preview/12/k-<key>/index.html`), so relative
 * URLs inside the page keep it. A page can learn only its own key, which opens only its own files.
 */
export const PREVIEW_KINDS = ["preview", "pitch-preview", "sites"] as const;
export type PreviewKind = (typeof PREVIEW_KINDS)[number];
const PREVIEW_PATH = /^\/(preview|pitch-preview|sites)\/([^/]+)\/k-([0-9a-f]{32})(?:\/|$)/;
const KEY_SEGMENT = /^k-[0-9a-f]{32}$/;

export function previewKey(token: string, kind: PreviewKind, id: string | number): string {
  return createHmac("sha256", token).update(`preview:${kind}/${id}`).digest("hex").slice(0, 32);
}

/** Splits a preview's path segments into the LAN key segment (if any) and the file path. */
export function stripPreviewKey(parts: readonly string[]): { key?: string; parts: string[] } {
  return parts[0] && KEY_SEGMENT.test(parts[0]) ? { key: parts[0], parts: parts.slice(1) } : { parts: [...parts] };
}

/** Paths that serve agent-written pages (sandboxed, framed by the dashboard); every other page refuses to be framed. */
export function isPagePath(pathname: string): boolean {
  return /^\/(preview|pitch-preview|sites)\//.test(pathname);
}

/** `token` is undefined when LAN access is off. */
export function decideAccess(req: { host: string; path?: string; pairParam?: string | null; cookie?: string }, token: string | undefined): Access {
  const kind = hostKind(req.host);
  if (kind === "loopback") return { kind: "allow" };
  if (!token) return { kind: "deny", status: 403, message: "Forbidden: the dashboard only serves localhost. Set OE_DASHBOARD_LAN=1 in .env to open it from your phone." };
  if (kind !== "lan") return { kind: "deny", status: 403, message: "Forbidden: the dashboard only serves localhost and your local network." };
  const preview = req.path ? PREVIEW_PATH.exec(req.path) : null;
  if (preview && tokenMatches(preview[3], previewKey(token, preview[1] as PreviewKind, preview[2]!))) return { kind: "allow" };
  if (req.pairParam != null) {
    return tokenMatches(req.pairParam, token)
      ? { kind: "pair" }
      : { kind: "deny", status: 403, message: "This pairing link is not valid. Scan the QR code that `pnpm start` prints." };
  }
  if (tokenMatches(req.cookie, token)) return { kind: "allow" };
  return { kind: "deny", status: 401, message: "This device is not paired. Scan the QR code that `pnpm start` prints on your computer." };
}

/** This machine's private IPv4 addresses, for the pairing link and Next's allowedDevOrigins. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal && hostKind(a.address) === "lan") out.push(a.address);
    }
  }
  return out;
}

/**
 * Hosts Next's dev server accepts for its own scripts and HMR websocket (`allowedDevOrigins`). Next only allows
 * localhost and the hostname it was started on by default, so with LAN access on (bound to 0.0.0.0) a page opened at
 * 127.0.0.1 got no HMR connection and never hydrated: no button on the dashboard worked. Loopback is always listed.
 */
export function devOrigins(token: string | undefined): string[] {
  return ["127.0.0.1", "[::1]", ...(token ? [...lanAddresses(), "*.local"] : [])];
}
