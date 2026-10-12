/** Small, session-only navigation memory. No dashboard data is written to browser storage. */
export const TAB_ROUTES = ["/reels", "/pipeline", "/pitches", "/jobs", "/budget", "/coverage", "/harnesses", "/prompts", "/settings"];

export class TabMemory {
  private visits = new Map<string, { href: string; y: number }>();

  remember(path: string, search: string, y: number): void {
    if (!TAB_ROUTES.includes(path)) return; // Details never replace their parent tab.
    this.visits.set(path, { href: search ? `${path}?${search}` : path, y: Math.max(0, y) });
  }

  href(path: string): string { return this.visits.get(path)?.href ?? path; }
  scroll(path: string, search: string): number {
    const visit = this.visits.get(path);
    return visit?.href === (search ? `${path}?${search}` : path) ? visit.y : 0;
  }
}

export const tabMemory = new TabMemory();
