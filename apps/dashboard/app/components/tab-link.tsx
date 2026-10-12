"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLayoutEffect, useState } from "react";
import type { ComponentProps } from "react";
import { TAB_ROUTES, tabMemory } from "../../lib/tab-memory";

/** Full prefetch for the small navigation, with the last view/filter/idea of each tab as its destination. */
export function TabLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const path = usePathname();
  const search = useSearchParams().toString();
  const [destination, setDestination] = useState(href);
  useLayoutEffect(() => {
    setDestination(path === href ? (search ? `${path}?${search}` : path) : tabMemory.href(href));
  }, [path, search, href]);
  return <Link {...props} href={destination} prefetch={true} scroll={false} />;
}

/** Window scroll belongs to a tab too; inner scroll containers are retained by React Activity. */
export function TabScroll() {
  const path = usePathname();
  const search = useSearchParams().toString();
  useLayoutEffect(() => {
    if (!TAB_ROUTES.includes(path)) return; // Let Next restore detail/back navigation itself.
    window.scrollTo({ top: tabMemory.scroll(path, search), behavior: "instant" });
    const save = () => tabMemory.remember(path, search, window.scrollY);
    save();
    window.addEventListener("scroll", save, { passive: true });
    // Activity can collapse the old document before cleanup; its resulting zero isn't the user's position.
    return () => window.removeEventListener("scroll", save);
  }, [path, search]);
  return null;
}
