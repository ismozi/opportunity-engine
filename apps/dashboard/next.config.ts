import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";
import { devOrigins } from "./lib/lan";

// The dashboard only needs the app's own OE_* settings from the repo-root .env — never secrets.
const rootEnv = path.resolve(process.cwd(), "../../.env");
if (existsSync(rootEnv)) {
  for (const [k, v] of Object.entries(parseEnv(readFileSync(rootEnv, "utf8")))) {
    if (k.startsWith("OE_") && process.env[k] === undefined) process.env[k] = v;
  }
}

const nextConfig: NextConfig = {
  transpilePackages: ["@oe/core", "@oe/runner", "@oe/stages"],
  serverExternalPackages: ["better-sqlite3", "playwright-core"],
  poweredByHeader: false,
  devIndicators: false,
  // Keep recently visited screens (DOM, drafts and video state) alive between tab switches.
  cacheComponents: true,
  experimental: { staleTimes: { dynamic: 60, static: 60 } },
  // AGENTS.md at the repo root is the single source of agent instructions; don't generate a nested one.
  agentRules: false,
  // Landing pages are served under /preview/<bundle>/ and /sites/<test>/ with relative asset paths.
  skipTrailingSlashRedirect: true,
  // Dev scripts and HMR: loopback always (127.0.0.1 too, or pages there never hydrate when the server binds 0.0.0.0),
  // plus your network when LAN access is on (scripts/serve.ts sets the token only then).
  allowedDevOrigins: devOrigins(process.env.OE_DASHBOARD_TOKEN || undefined),
};

export default nextConfig;
