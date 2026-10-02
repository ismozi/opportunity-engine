"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCcw, TriangleAlert } from "lucide-react";

/** Shown when a page throws. The worker keeps running; only this view failed. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="page">
      <div className="card" style={{ marginTop: 40 }}>
        <div className="empty">
          <div className="empty-icon" style={{ background: "var(--crit-soft)", color: "var(--crit-text)" }}>
            <TriangleAlert aria-hidden />
          </div>
          <div className="empty-title">This page hit an error</div>
          <div className="empty-desc">
            Nothing else is affected: the worker and your jobs keep running. {error.message && <span className="mono xs" style={{ display: "block", marginTop: 8 }}>{error.message}</span>}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn primary" onClick={reset}>
              <RotateCcw aria-hidden />
              Try again
            </button>
            <Link href="/" className="btn">
              Pipeline
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
