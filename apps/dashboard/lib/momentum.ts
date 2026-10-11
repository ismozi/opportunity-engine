import { isNotNull, schema, type DB } from "@oe/core";

/**
 * Your rhythm on first looks, from stored decisions only: how many pitches you decided today, and how many days in a
 * row you've decided at least one (today counts once you decide; until then the streak still stands from yesterday).
 * Local days, like every "per day" in the app.
 */
export interface Momentum {
  today: number;
  streak: number;
  /** True when today already counts toward the streak. */
  todayCounts: boolean;
  total: number;
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function momentumFrom(decidedAt: readonly string[], now: Date = new Date()): Momentum {
  const days = new Set<string>();
  let today = 0;
  const todayKey = localDay(now);
  for (const iso of decidedAt) {
    const key = localDay(new Date(iso));
    days.add(key);
    if (key === todayKey) today++;
  }
  const cursor = new Date(now);
  if (!days.has(todayKey)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (days.has(localDay(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { today, streak, todayCounts: days.has(todayKey), total: decidedAt.length };
}

export function momentum(db: DB): Momentum {
  const rows = db.select({ at: schema.ideaReviews.decidedAt }).from(schema.ideaReviews).where(isNotNull(schema.ideaReviews.decidedAt)).all();
  return momentumFrom(rows.map((r) => r.at!));
}
