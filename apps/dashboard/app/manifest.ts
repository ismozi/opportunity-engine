import type { MetadataRoute } from "next";

/**
 * Installable as an app: from localhost on the laptop (Chrome/Edge "Install"), and the Android shell in apps/android
 * wraps the same screens. Standalone, no browser chrome; opens on the pitches waiting for you.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Opportunity Engine",
    short_name: "Opportunities",
    description: "Your ideas as landing pages and films: look, decide, go deeper.",
    start_url: "/pitches",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0f0f0e",
    theme_color: "#0f0f0e",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "First looks", url: "/pitches", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Reels", url: "/reels", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Jobs", url: "/jobs", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
