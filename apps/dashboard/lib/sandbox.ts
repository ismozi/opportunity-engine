/**
 * The `sandbox` attribute of every iframe that shows an agent-written page. Never add `allow-same-origin`: with it the
 * page's scripts would run as the dashboard (its cookies, its server actions). Kept equal to `PREVIEW_SANDBOX` in
 * @oe/stages (the CSP sandbox directive) by a test; client components can't import that package.
 */
export const PREVIEW_SANDBOX = "allow-scripts allow-forms";
