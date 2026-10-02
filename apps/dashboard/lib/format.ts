/** Formatting helpers shared by server and client components (no Node imports here). */

export function usd(n: number | null | undefined, digits = 2): string {
  if (n == null) return "—";
  if (n > 0 && n < 0.01) return "<$0.01";
  return `$${n.toFixed(digits)}`;
}

export function num(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(digits).replace(/\.0+$/, "")}%`;
}

export function minutes(m: number | null | undefined): string {
  if (m == null) return "—";
  if (m < 1) return `${Math.round(m * 60)}s`;
  if (m < 60) return `${m.toFixed(m < 10 ? 1 : 0).replace(/\.0$/, "")} min`;
  return `${(m / 60).toFixed(1).replace(/\.0$/, "")} h`;
}

export function duration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return minutes(ms / 60_000);
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function dateTimeFull(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-CA", { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso);
  return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

export function time(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function ago(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 0) return until(iso, now);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86_400);
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  return dateShort(iso);
}

/** "in 14 min" / "at 18:00" style for future times (cooldowns). */
export function until(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—";
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return "now";
  const at = new Date(iso).toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (ms < 3_600_000) return `in ${Math.ceil(ms / 60_000)} min`;
  if (ms < 86_400_000) return `at ${at}`;
  return new Date(iso).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function title(s: string): string {
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Cost shown on cards: real USD, else notional USD (subscription), else time. */
export function costLabel(c: { usdReal: number; usdNotional: number; minutes: number; runs: number }): { text: string; hint: string } {
  if (c.runs === 0) return { text: "—", hint: "No agent runs yet" };
  if (c.usdReal > 0) return { text: usd(c.usdReal), hint: `${usd(c.usdReal, 4)} real USD${c.usdNotional ? ` + ${usd(c.usdNotional)} notional` : ""}` };
  if (c.usdNotional > 0) return { text: `≈${usd(c.usdNotional)}`, hint: "Notional USD reported by a subscription harness (not money spent)" };
  return { text: minutes(c.minutes), hint: "No USD reported; agent time" };
}
