import { readFileSync } from "node:fs";
import { apkInfo, apkPath } from "../../../lib/apk";
import { db } from "../../../lib/db";

/**
 * The Android app, built on this machine by `pnpm android:build`, for a paired phone to download and install.
 * Behind the same access rules as every dashboard route (proxy.ts): loopback, or a paired device on your network.
 */
export async function GET() {
  await db();
  if (!apkInfo()) {
    return new Response("The Android app isn't built yet: run `pnpm android:build` on the computer running the dashboard.", { status: 404 });
  }
  return new Response(readFileSync(apkPath()), {
    headers: {
      "content-type": "application/vnd.android.package-archive",
      "content-disposition": 'attachment; filename="opportunity-engine.apk"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
