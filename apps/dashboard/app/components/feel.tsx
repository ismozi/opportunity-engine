"use client";

import { useRouter, usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

/**
 * How the dashboard feels in the hand: haptics, bursts, pull-to-refresh, the native app bridge.
 * Everything here is decoration: it never decides anything, and it does nothing under prefers-reduced-motion
 * (haptics excepted: they aren't motion).
 */

// ─────────────────────────── the Android app's bridge ───────────────────────────

/**
 * The Android shell (`apps/android`) adds `window.OEApp` to its WebView: haptics through the system's own patterns
 * and the color of the system bars. In a browser it's absent and we fall back to navigator.vibrate.
 * The bridge is reachable from every frame (agent pages included), so it only exposes harmless calls.
 */
interface OEAppBridge {
  haptic?: (kind: string) => void;
  bars?: (color: string, dark: boolean) => void;
}
const bridge = (): OEAppBridge | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { OEApp?: OEAppBridge }).OEApp);

export const inApp = () => bridge() !== undefined;

export type HapticKind = "tick" | "tap" | "success" | "warn" | "heavy";
const VIBRATE: Record<HapticKind, number | number[]> = { tick: 6, tap: 10, success: [12, 60, 22], warn: [30, 40, 30], heavy: 28 };

export function haptic(kind: HapticKind = "tap"): void {
  const b = bridge();
  try {
    if (b?.haptic) return b.haptic(kind);
    if (typeof navigator !== "undefined" && "vibrate" in navigator && matchMedia("(pointer: coarse)").matches) navigator.vibrate(VIBRATE[kind]);
  } catch {
    // no haptics here
  }
}

const reducedMotion = () => typeof window !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ─────────────────────────── bursts ───────────────────────────

const BURST_COLORS = ["var(--series-1)", "var(--series-2)", "var(--good)", "var(--warn)", "var(--ord-1)"];

/**
 * Confetti from a point (or an element's center): a handful of DOM particles animated with the Web Animations API,
 * removed when they land. ~600 ms, nothing left behind.
 */
export function burst(from: { x: number; y: number } | Element | null, opts: { count?: number; spread?: number; colors?: string[] } = {}): void {
  if (typeof document === "undefined" || reducedMotion() || !from) return;
  const p =
    from instanceof Element
      ? (() => {
          const r = from.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()
      : from;
  const count = opts.count ?? 26;
  const spread = opts.spread ?? 140;
  const colors = opts.colors ?? BURST_COLORS;
  const layer = document.createElement("div");
  layer.className = "burst-layer";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  let left = count;
  for (let i = 0; i < count; i++) {
    const s = document.createElement("i");
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = spread * (0.45 + Math.random() * 0.75);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - spread * 0.35;
    const size = 5 + Math.random() * 6;
    s.style.cssText = `left:${p.x}px;top:${p.y}px;width:${size}px;height:${size * (Math.random() < 0.5 ? 1 : 0.45)}px;background:${colors[i % colors.length]};border-radius:${Math.random() < 0.4 ? "999px" : "2px"}`;
    layer.appendChild(s);
    s.animate(
      [
        { transform: "translate(-50%,-50%) scale(0.4) rotate(0deg)", opacity: 1 },
        { transform: `translate(calc(-50% + ${dx * 0.8}px), calc(-50% + ${dy * 0.8}px)) scale(1) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: 0.55 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 70}px)) scale(0.9) rotate(${Math.random() * 720}deg)`, opacity: 0 },
      ],
      { duration: 650 + Math.random() * 350, easing: "cubic-bezier(0.15, 0.7, 0.3, 1)", fill: "forwards" },
    ).onfinish = () => {
      if (--left === 0) layer.remove();
    };
  }
}

/** A quick ring that grows out of an element: the "it worked" pulse for smaller wins. */
export function ripple(el: Element | null, color = "var(--good)"): void {
  if (!el || reducedMotion()) return;
  const r = el.getBoundingClientRect();
  const ring = document.createElement("i");
  ring.className = "ripple-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;width:${Math.max(r.width, r.height)}px;height:${Math.max(r.width, r.height)}px;border-color:${color}`;
  document.body.appendChild(ring);
  ring.animate([{ transform: "translate(-50%,-50%) scale(0.6)", opacity: 0.9 }, { transform: "translate(-50%,-50%) scale(1.9)", opacity: 0 }], {
    duration: 520,
    easing: "cubic-bezier(0.2, 0.7, 0.2, 1)",
  }).onfinish = () => ring.remove();
}

// ─────────────────────────── counting up ───────────────────────────

/** A number that rolls to its new value (badges, tiles). Renders the final value on the server. */
export function CountUp({ value, ms = 600 }: { value: number; ms?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (start === value || reducedMotion()) {
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(start + (value - start) * eased));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <span className="tabular">{shown}</span>;
}

// ─────────────────────────── pull to refresh ───────────────────────────

const PULL_MAX = 96;
const PULL_TRIGGER = 64;
/** Screens that scroll on their own or own the vertical gesture. */
const NO_PULL = /^\/reels(\/|$)|^\/opportunities\/\d+\/chat$/;

/**
 * Pull down at the top of a screen to re-read it (router.refresh: server components only, no agent run). Touch only;
 * it stays out of the way of dialogs, inner scrollers and horizontal swipes.
 */
export function PullToRefresh() {
  const router = useRouter();
  const path = usePathname();
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const state = useRef<{ y0: number; x0: number; active: boolean; armed: boolean } | null>(null);

  useEffect(() => {
    if (NO_PULL.test(path)) return;
    const onStart = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || window.scrollY > 0 || document.querySelector("dialog[open]")) return;
      const t = e.target as Element | null;
      if (t?.closest("[data-no-pull], iframe, video, input, textarea, select")) return;
      state.current = { y0: e.touches[0]!.clientY, x0: e.touches[0]!.clientX, active: false, armed: false };
    };
    const onMove = (e: TouchEvent) => {
      const s = state.current;
      if (!s) return;
      const dy = e.touches[0]!.clientY - s.y0;
      const dx = e.touches[0]!.clientX - s.x0;
      if (!s.active) {
        if (dy < 8 || Math.abs(dx) > dy || window.scrollY > 0) {
          if (dy < -4 || Math.abs(dx) > 10) state.current = null;
          return;
        }
        s.active = true;
      }
      const d = Math.min(PULL_MAX, dy * 0.5);
      if (d >= PULL_TRIGGER && !s.armed) {
        s.armed = true;
        haptic("tick");
      } else if (d < PULL_TRIGGER && s.armed) s.armed = false;
      setPull(d);
      if (e.cancelable) e.preventDefault();
    };
    const onEnd = () => {
      const s = state.current;
      state.current = null;
      if (!s?.active) return;
      if (s.armed) {
        setBusy(true);
        setPull(PULL_TRIGGER * 0.75);
        haptic("tap");
        router.refresh();
        setTimeout(() => {
          setBusy(false);
          setPull(0);
        }, 700);
      } else setPull(0);
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [path, busy, router]);

  if (pull === 0 && !busy) return null;
  const k = Math.min(1, pull / PULL_TRIGGER);
  return (
    <div className={`ptr ${busy ? "busy" : ""} ${k >= 1 ? "armed" : ""}`} style={{ transform: `translate(-50%, ${pull - 44}px)` }} aria-hidden>
      <span className="ptr-dot" style={{ transform: `rotate(${k * 270}deg) scale(${0.6 + k * 0.4})` }}>
        <RefreshCw />
      </span>
    </div>
  );
}

// ─────────────────────────── the system bars ───────────────────────────

/**
 * Keeps the Android app's status and navigation bars in the dashboard's colors (light, dark, or the dark reel
 * surface), and the browser's theme-color in step on the web.
 */
export function SystemBars() {
  const path = usePathname();
  useEffect(() => {
    const apply = () => {
      const reel = /^\/reels(\/|$)/.test(path);
      const root = getComputedStyle(document.documentElement);
      const color = (reel ? root.getPropertyValue("--reel-bg") : root.getPropertyValue("--bg")).trim() || "#0f0f0e";
      const dark = reel || root.getPropertyValue("color-scheme").trim() === "dark";
      let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-live]');
      if (!meta) {
        meta = document.createElement("meta");
        meta.name = "theme-color";
        meta.dataset.live = "";
        document.head.appendChild(meta);
      }
      meta.content = color;
      try {
        bridge()?.bars?.(color, dark);
      } catch {
        // older app build
      }
    };
    apply();
    const mq = matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    const mo = new MutationObserver(apply);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      mq.removeEventListener("change", apply);
      mo.disconnect();
    };
  }, [path]);
  return null;
}

/** Marks <html> when running inside the Android app, so CSS can drop browser-only affordances. */
export function AppMarker() {
  useEffect(() => {
    if (inApp()) document.documentElement.dataset.app = "android";
  }, []);
  return null;
}

/** Coming back to the app (or tab) after a while re-reads the screen, so what you see is never stale. */
export function FreshOnReturn({ afterMs = 20_000 }: { afterMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    let hiddenAt = 0;
    const on = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt >= afterMs) router.refresh();
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [router, afterMs]);
  return null;
}
