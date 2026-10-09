import type { Job } from "@oe/core";
import type { PreludeRecord } from "./types";

/** The prelude this job already ran (kept in its payload by the engine), if any. */
export function preludeOf(job: Job): PreludeRecord | undefined {
  const p = job.payload?.prelude as PreludeRecord | undefined;
  return p && typeof p === "object" && "output" in p ? p : undefined;
}
