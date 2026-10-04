import { eq } from "drizzle-orm";
import type { Tx } from "./db/client";
import { opportunities, type Opportunity } from "./db/schema";
import { normalizeFamily } from "./schemas/families";
import { addSources, createOpportunity } from "./opportunities";

/** SPEC section 10 — inserted in VERIFIED so M2/M3 can be exercised without depending on Scout quality. */
export const SEED_TITLE = "Native Apple Silicon replacement for Garmin BaseCamp on Mac";
const FAMILY_TEXT = "abandoned tools with active users, plus the vendor's incentive to let them die";

export function seedOpportunity(db: Tx): { opportunity: Opportunity; created: boolean } {
  const existing = db.select().from(opportunities).where(eq(opportunities.title, SEED_TITLE)).get();
  if (existing) return { opportunity: existing, created: false };
  return db.transaction((tx) => {
    const opp = createOpportunity(
      tx,
      {
        title: SEED_TITLE,
        oneLiner:
          "A native Mac app that imports a BaseCamp library (folders, lists, waypoints, routes, tracks) and sends GPX to Garmin devices, before macOS 28 removes Rosetta.",
        mechanismFamily: normalizeFamily(FAMILY_TEXT),
        state: "VERIFIED",
        seeded: true,
        candidate: {
          title: SEED_TITLE,
          mechanism_family_text: FAMILY_TEXT,
          product_shape: "web_tool",
          community: "Garmin BaseCamp users",
          competition: [
            { name: "QMapShack", pricing: "free", gap: "native, but does not import a BaseCamp library with its folder structure" },
            { name: "gpx.studio", pricing: "free (web)", gap: "does not import a BaseCamp library with its folder structure" },
            { name: "MyRoute-app", gap: "does not import a BaseCamp library with its folder structure" },
            { name: "Kurviger", gap: "does not import a BaseCamp library with its folder structure" },
            { name: "TwoNav Land", gap: "does not import a BaseCamp library with its folder structure" },
            { name: "Garmin Explore", gap: "does not import a BaseCamp library with its folder structure" },
          ],
          competition_note: "I found none that imports a BaseCamp library with its folder structure.",
          source: "SPEC.md section 10 (entered by hand)",
        },
      },
      { actor: { type: "human", name: "me (SPEC §10 seed)" }, reason: "Seed opportunity from SPEC section 10, inserted as VERIFIED" },
    );
    addSources(tx, opp.id, [
      {
        origin: "seed",
        url: "https://developer.apple.com/news/?id=w5ngl9k2",
        title: "Apple Developer News",
        kind: "trigger",
        claim: "macOS 27 is the final release to support Rosetta",
        claimedPublishedAt: "2026-09-01",
      },
      {
        origin: "seed",
        url: "https://forums.garmin.com/apps-software/mac-windows-software/f/basecamp-mac/444467/basecamp-upgrade-for-apple-silicon",
        title: "Garmin forums: BaseCamp upgrade for Apple Silicon",
        kind: "trigger",
        claim: 'Garmin rep: "no further updates or versions are planned" (late Sept 2026)',
        claimedPublishedAt: "2026-09-01",
        datePrecision: "month",
      },
      {
        origin: "seed",
        url: "https://forums.garmin.com/apps-software/mac-windows-software/f/basecamp-mac/434619/the-end-is-nigh-for-basecamp-mac-users/2045683",
        title: "Garmin forums: The end is nigh for BaseCamp Mac users",
        kind: "demand",
        claim: "Multi-page user thread (2026)",
        claimedPublishedAt: "2026-01-01",
        datePrecision: "year",
      },
      {
        origin: "seed",
        url: "https://www.ukgser.com/community/threads/garmin-basecamp-and-express-end-of-life-for-apple-silicon-macs.555149/",
        title: "UKGSER: Garmin BaseCamp and Express end of life for Apple Silicon Macs",
        kind: "demand",
        claim: "User thread about BaseCamp end of life on Apple Silicon",
        claimedPublishedAt: "2026-08-21",
      },
      {
        origin: "seed",
        url: "https://rosettacheck.com/apps/6myayvtn",
        title: "RosettaCheck: BaseCamp",
        kind: "demand",
        claim: "BaseCamp is Intel-only; 222 reporting Macs as of 2026-09-30",
        claimedPublishedAt: "2026-09-30",
      },
    ]);
    return { opportunity: opp, created: true };
  });
}
