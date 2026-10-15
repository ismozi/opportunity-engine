import Link from "next/link";
import { ChevronRight, Clapperboard, FileText, Gauge, Globe, Images, Radar, Settings2, Shield, Smartphone, Wallet, Workflow } from "lucide-react";
import { PageHeader } from "../components/ui";
import { SETTINGS_SECTIONS } from "./sections";

export const metadata = { title: "Settings" };
const ICONS = { identity: Globe, pipeline: Workflow, films: Clapperboard, spending: Shield, worker: Settings2, phone: Smartphone, advanced: Gauge };

export default function SettingsPage() {
  return <div className="page settings-home">
    <PageHeader title="Settings" description="Make the engine work your way." />
    <div className="settings-hub">
      <section className="settings-hub-group">
        <h2>Insights & instructions</h2>
        <div className="card settings-links">
          {[
            { href: "/budget", label: "Budget & usage", description: "Agent time, tokens and spending", icon: Wallet },
            { href: "/coverage", label: "Research coverage", description: "Where Scout has looked and what it found", icon: Radar },
            { href: "/prompts", label: "Stage prompts", description: "Instructions, edits and version history", icon: FileText },
            { href: "/inspiration", label: "Inspiration library", description: "Your eye for pictures, motion and sound", icon: Images },
          ].map(({ href, label, description, icon: Icon }) => <Link className="settings-link" href={href} key={href} transitionTypes={["nav-forward"]}>
            <span className="settings-link-icon"><Icon aria-hidden /></span><span><strong>{label}</strong><small>{description}</small></span><ChevronRight aria-hidden />
          </Link>)}
        </div>
      </section>
      {[
        { title: "Pipeline & creation", ids: ["pipeline", "films"] },
        { title: "Publishing & limits", ids: ["identity", "spending"] },
        { title: "App & system", ids: ["worker", "phone", "advanced"] },
      ].map(({ title, ids }) => <section key={title} className="settings-hub-group">
        <h2>{title}</h2><div className="card settings-links">
          {SETTINGS_SECTIONS.filter((s) => ids.includes(s.id)).map(({ id, label, description }) => { const Icon = ICONS[id]; return <Link href={`/settings/${id}`} key={id} className="settings-link" transitionTypes={["nav-forward"]}>
            <span className="settings-link-icon"><Icon aria-hidden /></span><span><strong>{label}</strong><small>{description}</small></span><ChevronRight aria-hidden />
          </Link>; })}
        </div>
      </section>)}
    </div>
  </div>;
}
