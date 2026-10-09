/**
 * Starts `next dev` / `next start`. Localhost only, unless OE_DASHBOARD_LAN=1 (shell or repo-root .env): then it
 * binds every interface, hands Next a pairing token (OE_DASHBOARD_TOKEN, else data/dashboard-token, created once)
 * and prints a QR code with the pairing link for your phone. See lib/lan.ts.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import QRCode from "qrcode";
import { isTailscale, lanAddresses, PAIR_PARAM } from "../lib/lan";

const mode = process.argv[2];
if (mode !== "dev" && mode !== "start") {
  console.error("usage: tsx scripts/serve.ts dev|start");
  process.exit(2);
}

const root = path.resolve(import.meta.dirname, "../../..");
// Like next.config: only the app's own OE_* settings, never other secrets from .env.
const rootEnv = path.join(root, ".env");
const fileEnv = existsSync(rootEnv) ? parseEnv(readFileSync(rootEnv, "utf8")) : {};
const setting = (k: string) => process.env[k] ?? (k.startsWith("OE_") ? fileEnv[k] : undefined);

const port = setting("OE_DASHBOARD_PORT") || "3000";
const lan = ["1", "true", "yes"].includes((setting("OE_DASHBOARD_LAN") ?? "").toLowerCase());
const env: NodeJS.ProcessEnv = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };

if (lan) {
  env.OE_DASHBOARD_TOKEN = setting("OE_DASHBOARD_TOKEN") || storedToken();
  await printPairing(env.OE_DASHBOARD_TOKEN);
} else {
  delete env.OE_DASHBOARD_TOKEN;
}

const child = spawn("next", [mode, "--hostname", lan ? "0.0.0.0" : "127.0.0.1", "--port", port], { stdio: "inherit", env });
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));

function storedToken(): string {
  const file = path.join(root, "data", "dashboard-token");
  if (existsSync(file)) {
    const t = readFileSync(file, "utf8").trim();
    if (t.length >= 32) return t;
  }
  const t = randomBytes(24).toString("base64url");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, t + "\n", { mode: 0o600 });
  return t;
}

async function printPairing(token: string) {
  // Wi-Fi addresses first (the QR code), Tailscale ones after.
  const ips = lanAddresses().sort((a, b) => Number(isTailscale(a)) - Number(isTailscale(b)));
  if (ips.length === 0) {
    console.log("\n[dashboard] LAN access is on, but this machine has no private network address. Is Wi-Fi connected?\n");
    return;
  }
  const links = ips.map((ip) => `http://${ip}:${port}/?${PAIR_PARAM}=${token}${isTailscale(ip) ? "   (Tailscale: from anywhere on your tailnet)" : ""}`);
  console.log("\n[dashboard] LAN access is on. Scan with your phone (same Wi-Fi) to pair it once:\n");
  console.log(await QRCode.toString(links[0]!.split(" ")[0]!, { type: "terminal", small: true }));
  console.log(`  ${links.join("\n  ")}`);
  console.log(`  Paired devices then use http://${ips[0]}:${port}. To unpair all, delete data/dashboard-token.`);
  // The Android app (apps/android) pairs from this link: Tailscale first, since it works off your Wi-Fi too.
  const appIp = ips.find(isTailscale) ?? ips[0]!;
  console.log(`  Android app: oeapp://connect?u=${encodeURIComponent(`http://${appIp}:${port}/?${PAIR_PARAM}=${token}`)}  (Settings → Phone app)\n`);
}
