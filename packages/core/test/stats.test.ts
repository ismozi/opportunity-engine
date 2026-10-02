import { beforeEach, describe, expect, it } from "vitest";
import { dailyTestCounts, openTestDb, schema, testFunnel, testStats, type DB } from "../src";

const TEST = "t_stats000000001";
let db: DB;
let edgeId = 1;

function event(type: string, visitor: string, at: string, value: string | null = null) {
  db.insert(schema.testEvents).values({ edgeId: edgeId++, testId: TEST, variant: "a", type, value, visitorHash: visitor, createdAt: at }).run();
}
function signup(at: string) {
  db.insert(schema.signups).values({ edgeId: edgeId++, testId: TEST, email: `p${edgeId}@example.com`, consentedAt: at, createdAt: at }).run();
}

beforeEach(() => {
  db = openTestDb();
  edgeId = 1;
});

describe("test stats count people, not events", () => {
  it("counts a visitor who scrolled to 100% once in 'read 75%', and repeated price clicks once", () => {
    const at = "2026-09-28T15:00:00.000Z";
    event("pageview", "v1", at);
    event("scroll", "v1", at, "75");
    event("scroll", "v1", at, "100");
    event("fake_door_click", "v1", at, "39");
    event("fake_door_click", "v1", at, "39");
    event("pageview", "v2", at);
    event("scroll", "v2", at, "50");
    signup(at);
    const st = testStats(db, TEST);
    expect(st).toMatchObject({ visitors: 2, scroll75: 1, fakeDoorClicks: 2, fakeDoorVisitors: 1, signups: 1, signupRate: 0.5 });
  });

  it("builds a funnel from those counts", () => {
    const at = "2026-09-28T15:00:00.000Z";
    for (const v of ["a", "b", "c", "d"]) event("pageview", v, at);
    event("scroll", "a", at, "75");
    event("scroll", "b", at, "100");
    event("fake_door_click", "a", at);
    signup(at);
    expect(testFunnel(db, TEST).map((s) => [s.key, s.count])).toEqual([
      ["visitors", 4],
      ["engaged", 2],
      ["price", 1],
      ["signups", 1],
      ["survey", 0],
    ]);
  });
});

describe("dailyTestCounts", () => {
  it("returns one row per local day from the start, with empty days filled in", () => {
    const local = (d: string, h: number) => new Date(`${d}T${String(h).padStart(2, "0")}:00:00`).toISOString();
    event("pageview", "v1", local("2026-09-26", 10));
    event("pageview", "v1", local("2026-09-26", 11)); // same visitor, same day: once
    event("pageview", "v2", local("2026-09-26", 12));
    event("pageview", "v3", local("2026-09-28", 9));
    signup(local("2026-09-28", 9));
    const rows = dailyTestCounts(db, TEST, local("2026-09-26", 8), new Date(local("2026-09-28", 23)));
    expect(rows).toEqual([
      { day: "2026-09-26", visitors: 2, signups: 0 },
      { day: "2026-09-27", visitors: 0, signups: 0 },
      { day: "2026-09-28", visitors: 1, signups: 1 },
    ]);
  });
});
