import "server-only";
import { statSync } from "node:fs";
import { resolveFromRoot } from "@oe/core";

/** Where `apps/android/build.sh` writes the Android app (`pnpm android:build`). */
export const apkPath = () => resolveFromRoot(process.env.OE_ANDROID_APK || "data/android/opportunity-engine.apk");

export function apkInfo(): { size: number; builtAt: string } | null {
  try {
    const s = statSync(apkPath());
    return { size: s.size, builtAt: s.mtime.toISOString() };
  } catch {
    return null;
  }
}
