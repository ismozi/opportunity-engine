import Link from "next/link";
import type { HarnessStatus } from "@oe/core";
import { until } from "../../lib/format";

const TONE: Record<string, string> = {
  available: "ok",
  cooling_down: "warn",
  capped: "warn",
  not_detected: "",
  disabled: "",
  not_installed: "bad",
  not_authenticated: "bad",
  no_adapter: "",
};

export function statusText(h: Pick<HarnessStatus, "status" | "until">): string {
  switch (h.status) {
    case "cooling_down":
      return `cooling down ${until(h.until)}`;
    case "capped":
      return `capped ${until(h.until)}`;
    default:
      return h.status.replace(/_/g, " ");
  }
}

export function HarnessStatusBadge({ status }: { status: Pick<HarnessStatus, "status" | "until" | "reason"> }) {
  return (
    <span className={`badge ${TONE[status.status] ?? ""}`} title={status.reason}>
      <span className={`dot ${TONE[status.status] ?? ""}`} />
      {statusText(status)}
    </span>
  );
}

export function HarnessPill({ status }: { status: HarnessStatus }) {
  return (
    <Link href="/harnesses" className="badge" title={status.reason} style={{ gap: 6 }}>
      <span className={`dot ${TONE[status.status] ?? ""}`} />
      {status.label}
      <span className="faint">{status.status === "available" ? (status.busy ? "busy" : "ready") : statusText(status)}</span>
    </Link>
  );
}

export function StateBadge({ state }: { state: string }) {
  const tone = state === "KILLED" ? "bad" : state === "PARKED" ? "" : state === "DISCOVERED" ? "accent" : "ok";
  return <span className={`badge ${tone}`}>{state.replace(/_/g, " ")}</span>;
}

export function JobStatusBadge({ status }: { status: string }) {
  const tone = { running: "ok", done: "ok", queued: "accent", blocked_no_harness: "warn", paused: "warn", failed: "bad", cancelled: "" }[status] ?? "";
  return <span className={`badge ${tone}`}>{status.replace(/_/g, " ")}</span>;
}

export function YesNo({ value, yes = "yes", no = "no" }: { value: boolean | null | undefined; yes?: string; no?: string }) {
  if (value == null) return <span className="faint">—</span>;
  return value ? <span className="check">✓ {yes}</span> : <span className="cross">✗ {no}</span>;
}
