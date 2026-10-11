import { describe, expect, it } from "vitest";
import { makeCandidate } from "../src/testing";
import { TASTE_PROMPT_LIMIT, TASTE_THRESHOLDS, createOpportunity, openTestDb, setTaste, tasteByOpportunity, tasteFor, tasteProfile, tasteSection, tasteStrength, type DB } from "../src";

const actor = { actor: { type: "system" as const, name: "t" }, reason: "t" };

function idea(db: DB, title: string, overrides: Parameters<typeof makeCandidate>[1] = {}) {
  const c = makeCandidate(title, overrides);
  return createOpportunity(db, { title: c.title, oneLiner: c.one_liner, mechanismFamily: c.mechanism_family, state: "VERIFIED", candidate: c as unknown as Record<string, unknown> }, actor).id;
}

describe("your taste", () => {
  it("keeps one verdict per idea: set, change, clear", () => {
    const db = openTestDb();
    const id = idea(db, "Voice tutor");
    expect(tasteFor(db, id)).toBeNull();
    expect(setTaste(db, id, "like", "reel")?.verdict).toBe("like");
    expect(setTaste(db, id, "dislike", "pitch")).toMatchObject({ verdict: "dislike", source: "pitch" });
    expect(tasteByOpportunity(db).get(id)).toBe("dislike");
    expect(setTaste(db, id, null, "video")).toBeNull();
    expect(tasteFor(db, id)).toBeNull();
    expect(() => setTaste(db, 999, "like", "pitch")).toThrow(/not found/);
    expect(() => setTaste(db, id, "love" as never, "pitch")).toThrow(/Unknown verdict/);
  });

  it("steers harder as feedback grows", () => {
    expect(tasteStrength(0)).toBe("none");
    expect(tasteStrength(1)).toBe("early");
    expect(tasteStrength(TASTE_THRESHOLDS.clear)).toBe("clear");
    expect(tasteStrength(TASTE_THRESHOLDS.strong)).toBe("strong");
    const db = openTestDb();
    expect(tasteSection(tasteProfile(db))).toMatch(/no likes or dislikes yet/);
    const ids = Array.from({ length: TASTE_THRESHOLDS.strong }, (_, i) => idea(db, `Idea ${i}`));
    setTaste(db, ids[0]!, "like", "pitch");
    expect(tasteSection(tasteProfile(db))).toMatch(/early signal/);
    for (const id of ids.slice(1, TASTE_THRESHOLDS.clear)) setTaste(db, id, "like", "pitch");
    expect(tasteSection(tasteProfile(db))).toMatch(/clear signal.*at least half of your candidates/);
    for (const id of ids.slice(TASTE_THRESHOLDS.clear)) setTaste(db, id, "dislike", "reel");
    expect(tasteSection(tasteProfile(db))).toMatch(/strong signal.*at most one deliberate exploration/);
  });

  it("shows Scout the liked and disliked ideas with their shape, lens, community and wedge, and where they lean", () => {
    const db = openTestDb();
    const a = idea(db, "Camera plant doctor", { product_shape: "consumer_app", lens: "capability", community: "r/houseplants", wedge: "Diagnoses a sick plant from a photo and follows it week by week" });
    const b = idea(db, "Spoken Italian partner", { product_shape: "consumer_app", lens: "capability", community: "Duolingo users" });
    const c = idea(db, "Appeal letter drafter", { product_shape: "recurring_service", lens: "need", community: "r/legaladvice" });
    setTaste(db, a, "like", "reel");
    setTaste(db, b, "like", "pitch");
    setTaste(db, c, "dislike", "video");
    const profile = tasteProfile(db);
    expect(profile.liked.map((i) => i.id).sort()).toEqual([a, b].sort());
    expect(profile.disliked.map((i) => i.id)).toEqual([c]);
    const text = tasteSection(profile);
    expect(text).toContain("3 so far: 2 liked, 1 disliked");
    expect(text).toContain("Camera plant doctor — ");
    expect(text).toContain("lens: capability; community: r/houseplants] Wedge: Diagnoses a sick plant");
    expect(text).toMatch(/Disliked \(not my kind\):\n {4}- Appeal letter drafter/);
    expect(text).toContain("shape consumer_app: 2 liked, 0 disliked");
    expect(text).toContain("lens capability: 2 liked, 0 disliked");
    expect(text).toContain("never the same ideas again");
  });

  it("caps each list to the most recent ones", () => {
    const db = openTestDb();
    for (let i = 0; i < TASTE_PROMPT_LIMIT + 3; i++) setTaste(db, idea(db, `Liked ${i}`), "like", "pitch");
    const text = tasteSection(tasteProfile(db));
    expect(text.match(/^ {4}- Liked \d+/gm)).toHaveLength(TASTE_PROMPT_LIMIT);
    expect(text).toContain("(and 3 older ones)");
  });

  it("goes when its idea is deleted", () => {
    const db = openTestDb();
    const id = idea(db, "Gone");
    setTaste(db, id, "like", "pitch");
    db.$client.prepare("DELETE FROM opportunities WHERE id = ?").run(id);
    expect(tasteProfile(db).total).toBe(0);
  });
});
