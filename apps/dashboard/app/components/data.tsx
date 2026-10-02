/** Static data figures (server-safe): funnel, bullet chart, heat cell. Values are printed, so no hover is required. */
import { pct } from "../../lib/format";

const ORD = ["var(--ord-1)", "var(--ord-2)", "var(--ord-3)", "var(--ord-4)", "var(--ord-5)"];

/** Ordered steps share one hue, darker as people go deeper (validated ordinal ramp). */
export function Funnel({ steps }: { steps: Array<{ key: string; label: string; count: number }> }) {
  const top = steps[0]?.count ?? 0;
  return (
    <div className="funnel" role="list">
      {steps.map((s, i) => {
        const share = top > 0 ? s.count / top : 0;
        return (
          <div key={s.key} className="funnel-row" role="listitem">
            <span className="muted">{s.label}</span>
            <div>
              <div className="funnel-bar" style={{ width: `${Math.max(share * 100, s.count > 0 ? 1.5 : 0)}%`, background: ORD[Math.min(i, ORD.length - 1)] }} title={`${s.count} (${pct(share)} of visitors)`} />
            </div>
            <span className="funnel-value">
              <strong>{s.count}</strong>
              {i > 0 && <span className="faint">{top > 0 ? pct(share, 0) : "—"}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The signup rate against the pre-registered lines: red zone below the kill line, green zone above the promising
 * line. Zones carry labels, so color is never the only cue.
 */
export function Bullet({ rate, kill, promising }: { rate: number | null; kill: number; promising: number }) {
  const max = Math.max(promising * 1.6, kill * 3, (rate ?? 0) * 1.25, 0.05);
  const x = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div className="bullet" role="img" aria-label={`Signup rate ${pct(rate)}; kill line ${pct(kill)}; promising line ${pct(promising)}`}>
      <div className="bullet-track">
        <div className="bullet-zone kill" style={{ width: x(kill) }} />
        <div className="bullet-zone mid" style={{ width: `calc(${x(promising)} - ${x(kill)})` }} />
        <div className="bullet-zone good" style={{ flex: 1 }} />
      </div>
      {rate != null && <div className="bullet-marker" style={{ left: x(rate) }} />}
      <span className="bullet-tick" style={{ left: x(kill) }}>
        kill {pct(kill, 0)}
      </span>
      <span className="bullet-tick" style={{ left: x(promising) }}>
        promising {pct(promising, 0)}
      </span>
    </div>
  );
}

/** A count tinted on the sequential ramp (heatmap cell; the number is always printed). */
export function Heat({ value, max }: { value: number; max: number }) {
  const level = value <= 0 || max <= 0 ? 0 : Math.max(1, Math.min(6, Math.ceil((value / max) * 6)));
  return <span className={`heat l${level}`}>{value}</span>;
}
