import { ICON_SVG } from "./icons";

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** An inline icon. The name is only a lookup key (never written out); unknown names draw `fallback`. */
export function icon(name: string | null | undefined, fallback = "sparkles", cls = "ic"): string {
  const body = (name && ICON_SVG[name]) || ICON_SVG[fallback] || "";
  return `<svg class="${cls}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** Keeps only values from a known list, for anything that ends up in a class name. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}
