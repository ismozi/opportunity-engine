import { describe, expect, it } from "vitest";
import { momentumFrom } from "../lib/momentum";

/** Local-time ISO for a day offset from `base` at the given hour. */
const at = (base: Date, dayOffset: number, hour = 12) => {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

describe("momentumFrom", () => {
  const now = new Date(2026, 9, 8, 15, 0, 0); // Oct 8, 3 pm local

  it("counts today's decisions and the run of days ending today", () => {
    const m = momentumFrom([at(now, 0, 9), at(now, 0, 10), at(now, -1), at(now, -2), at(now, -4)], now);
    expect(m).toEqual({ today: 2, streak: 3, todayCounts: true, total: 5 });
  });

  it("keeps yesterday's streak standing until today is over", () => {
    const m = momentumFrom([at(now, -1), at(now, -2)], now);
    expect(m.streak).toBe(2);
    expect(m.todayCounts).toBe(false);
    expect(m.today).toBe(0);
  });

  it("breaks after a day without a decision", () => {
    expect(momentumFrom([at(now, -2), at(now, -3)], now).streak).toBe(0);
    expect(momentumFrom([], now)).toEqual({ today: 0, streak: 0, todayCounts: false, total: 0 });
  });

  it("uses local days (late evening and early morning are different days)", () => {
    const m = momentumFrom([at(now, 0, 0), at(now, -1, 23)], now);
    expect(m).toMatchObject({ today: 1, streak: 2 });
  });
});
