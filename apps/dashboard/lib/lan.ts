import { timingSafeEqual } from "node:crypto";
import os from "node:os";

/**
 * Phone access on your own network (opt-in with OE_DASHBOARD_LAN=1). The dashboard stays localhost-only by default.
 * With LAN access on, a request from another device needs a pairing cookie, set once by opening the pairing link
 * (`?pair=<token>`) that `pnpm dev` prints as a QR code. Loopback requests never need it.
 * Plain functions with no Next imports: the proxy, the launcher and next.config all use them.
 */

export const PAIR_PARAM = "pair";
export const PAIR_COOKIE = "oe_pair";
/** Browsers cap cookie lifetimes at 400 days. Delete data/dashboard-token to unpair every device. */
export const PAIR_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const PRIVATE_V4 = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;
// mDNS names such as my-mac.local: they only resolve on the local network.
const MDNS = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.local$/i;

export type HostKind = "loopback" | "lan" | "other";

/**
 * Classifies a Host header. Only IP literals in private ranges and .local names count as LAN: a DNS-rebinding page
 * reaches the server under its own domain name, which lands in "other" and is refused.
 */
export function hostKind(host: string): HostKind {
  if (LOOPBACK.test(host)) return "loopback";
  const name = host.replace(/:\d+$/, "");
  if (PRIVATE_V4.test(name) || MDNS.test(name)) return "lan";
  return "other";
}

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

/** `token` is undefined when LAN access is off. */
export function decideAccess(req: { host: string; pairParam?: string | null; cookie?: string }, token: string | undefined): Access {
  const kind = hostKind(req.host);
  if (kind === "loopback") return { kind: "allow" };
  if (!token) return { kind: "deny", status: 403, message: "Forbidden: the dashboard only serves localhost. Set OE_DASHBOARD_LAN=1 in .env to open it from your phone." };
  if (kind !== "lan") return { kind: "deny", status: 403, message: "Forbidden: the dashboard only serves localhost and your local network." };
  if (req.pairParam != null) {
    return tokenMatches(req.pairParam, token)
      ? { kind: "pair" }
      : { kind: "deny", status: 403, message: "This pairing link is not valid. Scan the QR code that `pnpm dev` prints." };
  }
  if (tokenMatches(req.cookie, token)) return { kind: "allow" };
  return { kind: "deny", status: 401, message: "This device is not paired. Scan the QR code that `pnpm dev` prints on your computer." };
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
