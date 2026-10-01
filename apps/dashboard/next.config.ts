import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

// The dashboard only needs the app's own OE_* settings from the repo-root .env — never secrets.
const rootEnv = path.resolve(process.cwd(), "../../.env");
if (existsSync(rootEnv)) {
  for (const [k, v] of Object.entries(parseEnv(readFileSync(rootEnv, "utf8")))) {
    if (k.startsWith("OE_") && process.env[k] === undefined) process.env[k] = v;
  }
}

const nextConfig: NextConfig = {
  transpilePackages: ["@oe/core", "@oe/runner", "@oe/stages"],
  serverExternalPackages: ["better-sqlite3"],
  poweredByHeader: false,
  devIndicators: false,
  // AGENTS.md at the repo root is the single source of agent instructions; don't generate a nested one.
  agentRules: false,
  // Landing pages are served under /preview/<bundle>/ and /sites/<test>/ with relative asset paths.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
