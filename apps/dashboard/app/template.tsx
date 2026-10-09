import { ViewTransition } from "react";

/**
 * Every screen change animates (templates remount per navigation, so enter/exit fire here; the layout persists).
 * Tabs crossfade with a small rise; going into a detail slides forward, coming back slides back; next/previous pitch
 * slide sideways. Untyped transitions (refreshes, the browser's own back) don't move anything. CSS: globals.css,
 * "view transitions".
 */
export default function Template({ children }: { children: React.ReactNode }) {
  const types = { "nav-tab": "nav-tab", "nav-forward": "nav-forward", "nav-back": "nav-back", default: "none" };
  return (
    <ViewTransition enter={types} exit={types} default="none">
      <div className="screen">{children}</div>
    </ViewTransition>
  );
}
