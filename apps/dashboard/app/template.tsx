import { ViewTransition } from "react";
import { TabScroll } from "./components/tab-link";

/**
 * Every screen change animates; recently visited screens are retained by Next's Activity cache.
 * Tabs crossfade with a small rise; going into a detail slides forward, coming back slides back; next/previous pitch
 * slide sideways. Untyped transitions (refreshes, the browser's own back) don't move anything. CSS: globals.css,
 * "view transitions".
 */
export default function Template({ children }: { children: React.ReactNode }) {
  const types = { "nav-tab": "nav-tab", "nav-forward": "nav-forward", "nav-back": "nav-back", default: "none" };
  return (
    <ViewTransition enter={types} exit={types} default="none">
      <div className="screen"><TabScroll />{children}</div>
    </ViewTransition>
  );
}
