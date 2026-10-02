"use client";

import { useState, useTransition } from "react";
import { CirclePause, CircleX, LoaderCircle, Play, RotateCcw, Undo2 } from "lucide-react";
import type { ActionResult } from "../../actions";
import { Menu, ReasonButton, type MenuItem } from "../../components/client";

type FormAction = (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;

/** The ⋯ menu on an opportunity: re-run Concept, park, kill (each with a reason). */
export function OpportunityActions({
  title,
  canRerunConcept,
  rerunConcept,
  park,
  kill,
  unpark,
  unparkTo,
  revive,
  reviveTo,
}: {
  title: string;
  canRerunConcept: boolean;
  rerunConcept: () => Promise<void>;
  park: FormAction | null;
  kill: FormAction | null;
  unpark: FormAction | null;
  unparkTo?: string | null;
  revive?: FormAction | null;
  reviveTo?: string | null;
}) {
  const [dialog, setDialog] = useState<"park" | "kill" | "unpark" | "revive" | null>(null);
  const [pending, start] = useTransition();
  const items: MenuItem[] = [];
  if (canRerunConcept) items.push({ label: "Re-run Concept", icon: RotateCcw, onSelect: () => start(async () => rerunConcept()), hint: "new concepts" });
  if (unpark) items.push({ label: `Unpark (back to ${unparkTo?.toLowerCase().replace(/_/g, " ")})`, icon: Undo2, onSelect: () => setDialog("unpark") });
  if (revive) items.push({ label: `Revive (back to ${reviveTo?.toLowerCase().replace(/_/g, " ")})…`, icon: Undo2, onSelect: () => setDialog("revive") });
  if (park) items.push({ label: "Park…", icon: CirclePause, onSelect: () => setDialog("park"), separatorBefore: items.length > 0 });
  if (kill) items.push({ label: "Kill…", icon: CircleX, onSelect: () => setDialog("kill"), danger: true });
  if (items.length === 0) return null;
  return (
    <>
      {pending ? (
        <button type="button" className="btn icon" disabled aria-label="Working">
          <LoaderCircle className="spin" aria-hidden />
        </button>
      ) : (
        <Menu items={items} label="Opportunity actions" />
      )}
      {park && (
        <ReasonButton
          hideTrigger
          open={dialog === "park"}
          onOpenChange={(o) => setDialog(o ? "park" : null)}
          action={park}
          title={`Park “${title}”?`}
          description="It leaves the active pipeline and any live waitlist closes. You can unpark it later."
          placeholder="e.g. Promising, but waiting until the Rosetta deadline is announced"
          confirmLabel="Park it"
        />
      )}
      {kill && (
        <ReasonButton
          hideTrigger
          open={dialog === "kill"}
          onOpenChange={(o) => setDialog(o ? "kill" : null)}
          action={kill}
          title={`Kill “${title}”?`}
          description="It stops for good and any live waitlist closes right away. Collected signups are kept; people can still unsubscribe or delete their data."
          placeholder="e.g. Signups stayed under 3% after 150 visitors"
          confirmLabel="Kill it"
          danger
        />
      )}
      {revive && (
        <ReasonButton
          hideTrigger
          open={dialog === "revive"}
          onOpenChange={(o) => setDialog(o ? "revive" : null)}
          action={revive}
          title={`Revive “${title}”?`}
          description={`It goes back to ${reviveTo?.toLowerCase().replace(/_/g, " ") ?? "where it was killed"}. Use this when the kill was a judgment you disagree with.`}
          placeholder="e.g. The competitor it cited stopped working on Apple Silicon"
          confirmLabel="Revive"
        />
      )}
      {unpark && (
        <ReasonButton
          hideTrigger
          open={dialog === "unpark"}
          onOpenChange={(o) => setDialog(o ? "unpark" : null)}
          action={unpark}
          title={`Unpark “${title}”?`}
          description={`It goes back to ${unparkTo?.toLowerCase().replace(/_/g, " ") ?? "where it was"}.`}
          placeholder="Why now?"
          confirmLabel="Unpark"
        />
      )}
    </>
  );
}

/** A primary action that queues a job (and opens its live log). */
export function RunJobButton({ action, children, className = "btn primary", title }: { action: () => Promise<void>; children: React.ReactNode; className?: string; title?: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className={className} disabled={pending} title={title} onClick={() => start(async () => action())} aria-busy={pending}>
      {pending ? <LoaderCircle className="spin" aria-hidden /> : <Play aria-hidden />}
      {children}
    </button>
  );
}
