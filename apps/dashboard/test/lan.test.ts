import { describe, expect, it } from "vitest";
import { decideAccess, devOrigins, hostKind, isPagePath, previewKey, stripPreviewKey } from "../lib/lan";

const TOKEN = "t".repeat(32);

describe("hostKind", () => {
  it("tells loopback, private LAN and everything else apart", () => {
    for (const h of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "LOCALHOST"]) expect(hostKind(h)).toBe("loopback");
    for (const h of ["192.168.1.20:3000", "10.0.0.5", "172.16.4.2:3000", "172.31.255.1", "my-mac.local:3000"]) expect(hostKind(h)).toBe("lan");
    for (const h of ["evil.example.com:3000", "8.8.8.8:3000", "172.32.0.1", "192.168.1.20.nip.io", "", "a.b.local"]) expect(hostKind(h)).toBe("other");
  });

  it("counts Tailscale addresses (100.64.0.0/10) as LAN, but not the rest of 100.x or tailnet names", () => {
    for (const h of ["100.64.0.1", "100.125.202.46:3000", "100.127.255.254:3000"]) expect(hostKind(h)).toBe("lan");
    for (const h of ["100.63.255.255", "100.128.0.1:3000", "100.1.2.3", "my-mac.tail1234.ts.net:3000", "100.125.202.46.nip.io"]) expect(hostKind(h)).toBe("other");
    expect(decideAccess({ host: "100.125.202.46:3000" }, TOKEN)).toMatchObject({ kind: "deny", status: 401 });
    expect(decideAccess({ host: "100.125.202.46:3000", cookie: TOKEN }, TOKEN)).toEqual({ kind: "allow" });
    expect(decideAccess({ host: "100.125.202.46:3000", cookie: TOKEN }, undefined)).toMatchObject({ kind: "deny", status: 403 });
  });
});

describe("decideAccess", () => {
  it("always lets loopback in, with or without LAN access", () => {
    expect(decideAccess({ host: "127.0.0.1:3000" }, undefined)).toEqual({ kind: "allow" });
    expect(decideAccess({ host: "localhost:3000" }, TOKEN)).toEqual({ kind: "allow" });
  });

  it("refuses LAN hosts while LAN access is off, even with the right cookie", () => {
    expect(decideAccess({ host: "192.168.1.20:3000", cookie: TOKEN }, undefined)).toMatchObject({ kind: "deny", status: 403 });
  });

  it("refuses non-LAN hosts (DNS rebinding) even with a valid token", () => {
    expect(decideAccess({ host: "rebind.example.com:3000", cookie: TOKEN }, TOKEN)).toMatchObject({ kind: "deny", status: 403 });
    expect(decideAccess({ host: "rebind.example.com:3000", pairParam: TOKEN }, TOKEN)).toMatchObject({ kind: "deny", status: 403 });
  });

  it("pairs with the right link, then needs the cookie", () => {
    const host = "192.168.1.20:3000";
    expect(decideAccess({ host, pairParam: TOKEN }, TOKEN)).toEqual({ kind: "pair" });
    expect(decideAccess({ host, pairParam: "wrong" }, TOKEN)).toMatchObject({ kind: "deny", status: 403 });
    expect(decideAccess({ host, pairParam: "" }, TOKEN)).toMatchObject({ kind: "deny", status: 403 });
    expect(decideAccess({ host }, TOKEN)).toMatchObject({ kind: "deny", status: 401 });
    expect(decideAccess({ host, cookie: "t".repeat(31) + "x" }, TOKEN)).toMatchObject({ kind: "deny", status: 401 });
    expect(decideAccess({ host, cookie: TOKEN }, TOKEN)).toEqual({ kind: "allow" });
  });
});

describe("preview keys (sandboxed pages get no pairing cookie)", () => {
  const host = "192.168.1.20:3000";
  it("open exactly one preview's files, nothing else", () => {
    const key = previewKey(TOKEN, "preview", 12);
    expect(decideAccess({ host, path: `/preview/12/k-${key}/index.html` }, TOKEN)).toEqual({ kind: "allow" });
    expect(decideAccess({ host, path: `/preview/12/k-${key}/assets/fonts/a.woff2` }, TOKEN)).toEqual({ kind: "allow" });
    expect(decideAccess({ host, path: `/preview/13/k-${key}/index.html` }, TOKEN)).toMatchObject({ kind: "deny", status: 401 });
    expect(decideAccess({ host, path: `/pitch-preview/12/k-${key}/index.html` }, TOKEN)).toMatchObject({ kind: "deny", status: 401 });
    expect(decideAccess({ host, path: `/jobs/k-${key}/` }, TOKEN)).toMatchObject({ kind: "deny", status: 401 });
    expect(decideAccess({ host, path: `/preview/12/k-${"0".repeat(32)}/index.html` }, TOKEN)).toMatchObject({ kind: "deny", status: 401 });
    // A different pairing token makes different keys; DNS rebinding is still refused.
    expect(previewKey("u".repeat(32), "preview", 12)).not.toBe(key);
    expect(decideAccess({ host: "rebind.example.com", path: `/preview/12/k-${key}/index.html` }, TOKEN)).toMatchObject({ kind: "deny", status: 403 });
  });

  it("strips the key segment and tells page paths apart", () => {
    expect(stripPreviewKey([`k-${"a".repeat(32)}`, "privacy.html"])).toEqual({ key: `k-${"a".repeat(32)}`, parts: ["privacy.html"] });
    expect(stripPreviewKey(["assets", "app.js"])).toEqual({ parts: ["assets", "app.js"] });
    expect(isPagePath("/preview/1/index.html")).toBe(true);
    expect(isPagePath("/sites/t_abcdefgh/")).toBe(true);
    expect(isPagePath("/pitches/1")).toBe(false);
    expect(isPagePath("/previewer")).toBe(false);
  });
});

describe("devOrigins", () => {
  it("always accepts loopback, so pages opened at 127.0.0.1 hydrate when the server binds 0.0.0.0", () => {
    expect(devOrigins(undefined)).toEqual(["127.0.0.1", "[::1]"]);
    const lan = devOrigins(TOKEN);
    expect(lan.slice(0, 2)).toEqual(["127.0.0.1", "[::1]"]);
    expect(lan).toContain("*.local");
  });
});
