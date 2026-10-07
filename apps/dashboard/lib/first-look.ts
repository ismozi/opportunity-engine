import "server-only";
import {
  SHAPE_SHORT,
  constraintRows,
  getSettings,
  latestPitch,
  overallScore,
  shapeLabel,
  shapeOf,
  sourcesFor,
  transitionsFor,
  type DB,
  type LandingInput,
  type Opportunity,
  type Pitch,
  type PitchDigest,
  type ScoreBarAssessment,
  type Source,
} from "@oe/core";
import { CONSTRAINT_LABELS, firstLookStatus, type FirstLookStatus } from "@oe/stages";
import type { Tone } from "./meta";
import { prizeOf, usdShort } from "./prize";

/**
 * The brief beside a pitch: what Verify made of it in one chip, eight tiles, and the words of the people asking.
 * Everything here is derived from stored research (no agent runs).
 */

type Json = Record<string, unknown>;
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export interface Chip {
  tone: Tone;
  label: string;
  title: string;
}

const CRITERION: Record<string, string> = { already_served: "already served", no_live_demand: "no live demand", constraint: "fails a constraint" };

/** What has been decided about the idea so far, in a few words (the full story is in Verify's review). */
export function verdictChip(db: DB, opp: Opportunity): Chip {
  const v = (opp.verification ?? null) as (Json & { scoreBar?: ScoreBarAssessment }) | null;
  const bar = v?.scoreBar;
  const last = transitionsFor(db, opp.id).at(-1);
  const reason = last?.reason ?? "";
  if (opp.state === "KILLED") {
    if (last?.actorType === "system") {
      return last.actor === "system:evidence-rule"
        ? { tone: "crit", label: "Evidence rule · final", title: opp.killReason ?? reason }
        : { tone: "crit", label: "Rule kill · final", title: opp.killReason ?? reason };
    }
    if (/^Below the bar/.test(reason) && bar) return { tone: "crit", label: `Below the bar · ${bar.score.toFixed(1)}`, title: reason };
    if (/^No wedge/.test(reason)) return { tone: "crit", label: "No wedge", title: reason };
    if (/^Crowded/.test(reason)) return { tone: "crit", label: "Crowded", title: reason };
    if (/^Duplicate of/.test(reason)) return { tone: "crit", label: `Repeats #${opp.duplicateOf ?? "?"}`, title: reason };
    if (last?.actorType === "human") return { tone: "muted", label: /^Not for me/.test(reason) ? "You passed" : "Killed by you", title: reason };
    const first = arr<{ criterion?: string }>(v?.kill_reasons)[0];
    return { tone: "crit", label: `Verify killed it${first?.criterion ? ` · ${CRITERION[first.criterion] ?? first.criterion}` : ""}`, title: reason };
  }
  if (opp.state === "DISCOVERED") return v ? { tone: "warn", label: "Verify: your call", title: reason } : { tone: "muted", label: "Waiting for Verify", title: "" };
  if (opp.state === "VERIFIED") {
    if (last?.actorType === "human") return { tone: "good", label: "Verified by you", title: reason };
    if (opp.seeded) return { tone: "info", label: "Seeded by hand", title: "Entered from the spec, not scouted" };
    return { tone: "good", label: `Verify passed${bar ? ` · ${bar.score.toFixed(1)}` : ""}`, title: reason };
  }
  if (opp.state === "PARKED") return { tone: "muted", label: "Parked", title: reason };
  return { tone: "info", label: "In progress", title: reason };
}

export interface Tile {
  label: string;
  value: string;
  unit?: string;
  sub: string;
  tone?: Tone;
  title?: string;
}

export interface Quote {
  text: string;
  url: string;
  host: string;
  date: string | null;
  verified: boolean;
}

export interface Brief {
  status: FirstLookStatus;
  chip: Chip;
  tiles: Tile[];
  quotes: Quote[];
  signals: Array<{ text: string; url: string; host: string; date: string | null }>;
  digest: PitchDigest | null;
  landing: LandingInput | null;
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const dateOf = (s: Source) => s.agentPublishedAt ?? s.claimedPublishedAt ?? null;
const daysAgo = (ymd: string | null, now: number) => (ymd ? Math.max(0, Math.round((now - Date.parse(`${ymd}T12:00:00Z`)) / 86_400_000)) : null);
const age = (d: number | null) => (d == null ? "date unknown" : d === 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`);

export function briefFor(db: DB, opp: Opportunity, pitch: Pitch | undefined = latestPitch(db, opp.id), now = Date.now()): Brief {
  const s = getSettings(db);
  const c = (opp.candidate ?? {}) as Json;
  const v = (opp.verification ?? null) as (Json & { scoreBar?: ScoreBarAssessment }) | null;
  const sources = sourcesFor(db, opp.id);
  const usable = sources.filter((x) => x.agentExists !== false);
  const byUrl = new Map(sources.map((x) => [x.url, x]));

  const verified = sources.filter((x) => x.verified);
  const newestVerified = Math.min(...verified.map((x) => daysAgo(dateOf(x), now) ?? Infinity));
  const demand = usable.filter((x) => x.kind === "demand");
  const newestDemand = Math.min(...demand.map((x) => daysAgo(dateOf(x), now) ?? Infinity));

  const score = opp.overallScore;
  const bar = v?.scoreBar;
  const scoutScore = opp.scoutScores ? overallScore(opp.scoutScores as Parameters<typeof overallScore>[0]) : null;
  const competitors = new Set([...arr<Json>(c.competition), ...arr<Json>(v?.competition)].map((x) => String(x.name ?? "").toLowerCase()).filter(Boolean));
  const checks = { ...((c.constraint_check ?? {}) as Record<string, { pass: boolean }>), ...((v?.constraint_check ?? {}) as Record<string, { pass: boolean }>) };
  const checked = constraintRows(checks).filter((r) => r.check);
  const failing = checked.filter((r) => !r.check!.pass).map((r) => r.key);
  const prize = prizeOf(c);
  const { shape, guessed: shapeGuessed } = shapeOf(opp);
  const community = typeof c.community === "string" ? c.community : "";
  const landing = (pitch?.landing ?? null) as LandingInput | null;
  const wedge = (v?.wedge_check ?? null) as { holds: boolean; note: string } | null;

  const tiles: Tile[] = [
    {
      label: "Score",
      value: score != null ? score.toFixed(1) : "—",
      unit: score != null ? "/ 5" : undefined,
      sub: score == null ? "not scored" : bar ? `bar ${bar.bar.toFixed(1)}${scoutScore != null && Math.abs(scoutScore - score) >= 0.05 ? ` · Scout ${scoutScore.toFixed(1)}` : ""}` : `bar ${s.verifyBar.toFixed(1)}`,
      tone: score == null ? undefined : (bar ? bar.pass : score >= s.verifyBar) ? "good" : "crit",
      title: "Overall of the six scores after Verify's corrections (1–5)",
    },
    {
      label: "Ceiling",
      value: prize ? usdShort(prize.monthlyUsd) : "—",
      unit: prize ? "/ mo" : undefined,
      sub: prize ? (prize.price || "if it wins its buyers") : "not estimated",
      title: prize ? `Scout's estimate if it wins the buyers it can reach: ${prize.buyers}` : "Scouted before revenue ceilings were estimated",
    },
    {
      label: "Evidence",
      value: String(verified.length),
      sub: verified.length ? `verified · newest ${age(Number.isFinite(newestVerified) ? newestVerified : null)}` : `verified (needs ${s.evidence.minSources})`,
      tone: verified.length >= s.evidence.minSources ? undefined : "warn",
      title: `Sources Verify re-fetched and dated within ${s.evidence.maxAgeDays} days`,
    },
    {
      label: "Demand",
      value: String(demand.length),
      sub: demand.length ? `${demand.length === 1 ? "source" : "sources"} of people asking · newest ${age(Number.isFinite(newestDemand) ? newestDemand : null)}` : "no demand sources",
      title: "Threads, reviews and questions where people ask for this",
    },
    {
      label: "Competition",
      value: String(competitors.size),
      sub: `${competitors.size === 1 ? "product found" : "products found"}${wedge ? (wedge.holds ? " · the wedge holds" : " · no wedge") : ""}`,
      tone: bar?.gap && !bar.gap.pass ? "crit" : undefined,
      title: [str(c.wedge) && `The wedge: ${str(c.wedge)}`, wedge?.note && `Verify: ${wedge.note}`].filter(Boolean).join("\n") || "What Scout and Verify found already exists",
    },
    {
      label: "Constraints",
      value: checked.length ? `${checked.length - failing.length}/${checked.length}` : "—",
      sub: failing.length ? `fails: ${failing.map((k) => CONSTRAINT_LABELS[k] ?? k).join(", ")}` : checked.length ? "all pass" : "not checked",
      tone: failing.length ? "crit" : undefined,
      title: "Your constraints, as checked by Verify (or Scout)",
    },
    {
      label: "Shape",
      value: shape ? (SHAPE_SHORT[shape as keyof typeof SHAPE_SHORT] ?? shape.replace(/^other:/, "").replace(/_/g, " ")) : "—",
      sub: community ? `for ${community}` : shape ? shapeLabel(shape) : "not recorded",
      title: shape ? `What the customer gets: ${shapeLabel(shape)}${shapeGuessed ? " (guessed from the title)" : ""}` : "Scouted before product shapes were recorded",
    },
    {
      label: "Price",
      value: landing ? `$${landing.price.amount_usd % 1 ? landing.price.amount_usd.toFixed(2) : landing.price.amount_usd}` : "—",
      sub: landing ? `${landing.price.label.replace(/^\$[\d.,]+\s*/, "") || "planned"} · a guess to test` : "no pitch yet",
      title: "The pitch's planned launch price: what the test would check",
    },
  ];

  // The words of people asking: demand sources with a quote, verified first, newest first.
  const quotes: Quote[] = demand
    .map((x) => ({ x, text: (x.agentQuote ?? x.quote ?? "").trim() }))
    .filter((q) => q.text.length >= 12)
    .sort((a, b) => Number(!!b.x.verified) - Number(!!a.x.verified) || (dateOf(b.x) ?? "").localeCompare(dateOf(a.x) ?? ""))
    .slice(0, 3)
    .map(({ x, text }) => ({ text: text.length > 240 ? `${text.slice(0, 237).trimEnd()}…` : text, url: x.url, host: host(x.url), date: dateOf(x), verified: !!x.verified }));

  const digest = (pitch?.digest ?? null) as PitchDigest | null;
  const signals = (digest?.signals ?? []).map((sig) => {
    const src = byUrl.get(sig.source_url) ?? usable.find((x) => x.url.replace(/\/+$/, "") === sig.source_url.replace(/\/+$/, ""));
    return { text: sig.text, url: sig.source_url, host: host(sig.source_url), date: src ? dateOf(src) : null };
  });

  return { status: firstLookStatus(db, opp), chip: verdictChip(db, opp), tiles, quotes, signals, digest, landing };
}
