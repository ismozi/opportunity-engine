import { describe, expect, it } from "vitest";
import { decideAccess, devOrigins, hostKind } from "../lib/lan";

const TOKEN = "t".repeat(32);

describe("hostKind", () => {
  it("tells loopback, private LAN and everything else apart", () => {
    for (const h of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "LOCALHOST"]) expect(hostKind(h)).toBe("loopback");
    for (const h of ["192.168.1.20:3000", "10.0.0.5", "172.16.4.2:3000", "172.31.255.1", "my-mac.local:3000"]) expect(hostKind(h)).toBe("lan");
    for (const h of ["evil.example.com:3000", "8.8.8.8:3000", "172.32.0.1", "192.168.1.20.nip.io", "", "a.b.local"]) expect(hostKind(h)).toBe("other");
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

describe("devOrigins", () => {
  it("always accepts loopback, so pages opened at 127.0.0.1 hydrate when the server binds 0.0.0.0", () => {
    expect(devOrigins(undefined)).toEqual(["127.0.0.1", "[::1]"]);
    const lan = devOrigins(TOKEN);
    expect(lan.slice(0, 2)).toEqual(["127.0.0.1", "[::1]"]);
    expect(lan).toContain("*.local");
  });
});
