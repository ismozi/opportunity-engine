"use client";

import { useState } from "react";
import { Cpu, Layers, Route, ShieldCheck } from "lucide-react";

const PANELS = [
  { id: "connections", label: "Connections", icon: Cpu },
  { id: "routing", label: "Stages", icon: Route },
  { id: "parallel", label: "Parallel", icon: Layers },
  { id: "permissions", label: "Permissions", icon: ShieldCheck },
] as const;

/** Keep each form mounted when switching views so an unfinished edit stays intact. */
export function HarnessPanels({ connections, routing, parallel, permissions }: Record<typeof PANELS[number]["id"], React.ReactNode>) {
  const [active, setActive] = useState<typeof PANELS[number]["id"]>("connections");
  const panels = { connections, routing, parallel, permissions };
  return <>
    <div className="harness-tabs" role="tablist" aria-label="Harness settings">
      {PANELS.map(({ id, label, icon: Icon }) => <button key={id} id={`harness-tab-${id}`} type="button" role="tab" aria-selected={active === id} aria-controls={`harness-panel-${id}`} tabIndex={active === id ? 0 : -1}
        onClick={() => setActive(id)} onKeyDown={(e) => {
          const i = PANELS.findIndex((p) => p.id === active);
          const next = e.key === "ArrowRight" ? (i + 1) % PANELS.length : e.key === "ArrowLeft" ? (i + PANELS.length - 1) % PANELS.length : e.key === "Home" ? 0 : e.key === "End" ? PANELS.length - 1 : -1;
          if (next < 0) return;
          e.preventDefault(); setActive(PANELS[next]!.id); document.getElementById(`harness-tab-${PANELS[next]!.id}`)?.focus();
        }}><Icon aria-hidden /><span>{label}</span></button>)}
    </div>
    {PANELS.map(({ id }) => <div key={id} role="tabpanel" id={`harness-panel-${id}`} aria-labelledby={`harness-tab-${id}`} hidden={active !== id}>{panels[id]}</div>)}
  </>;
}
