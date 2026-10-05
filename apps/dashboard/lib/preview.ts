import "server-only";
import { previewKey, type PreviewKind } from "./lan";

/**
 * URL of a landing page served by the dashboard. With LAN access on it carries the preview's own key (see
 * `previewKey`), because the sandboxed page's own requests come without the pairing cookie.
 */
export function previewSrc(kind: PreviewKind, id: string | number, file = "index.html"): string {
  const token = process.env.OE_DASHBOARD_TOKEN;
  return `/${kind}/${id}/${token ? `k-${previewKey(token, kind, id)}/` : ""}${file}`;
}
