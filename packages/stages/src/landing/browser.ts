import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright-core";

/**
 * Headless Chromium for the landing-page checks (playwright-core 1.56.1: Chromium 141, browser revision 1194).
 * playwright-core never downloads a browser by itself: `pnpm browser:install` does, once, or `OE_CHROMIUM_PATH` points
 * at an existing Chromium.
 */
export const BROWSER_INSTALL_HINT = "Headless Chromium is not installed: run `pnpm browser:install` once (about 150 MB), or set OE_CHROMIUM_PATH to a Chromium binary.";

export class BrowserMissingError extends Error {}

/**
 * WebGL on the machine's GPU for film renders (Metal on macOS: about twice as fast as the software renderer, which
 * stays the default elsewhere and when OE_RENDER_GPU=0). Page checks never ask for it.
 */
const gpuArgs = (): string[] => (process.platform === "darwin" && process.env.OE_RENDER_GPU !== "0" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : []);

export async function launchBrowser({ gpu = false }: { gpu?: boolean } = {}): Promise<Browser> {
  const executablePath = process.env.OE_CHROMIUM_PATH || undefined;
  if (executablePath && !existsSync(executablePath)) throw new BrowserMissingError(`OE_CHROMIUM_PATH does not exist: ${executablePath}`);
  try {
    return await chromium.launch({ executablePath, headless: true, args: gpu ? gpuArgs() : [] });
  } catch (err) {
    const message = (err as Error).message;
    if (/Executable doesn't exist|browserType\.launch: .*not found|ENOENT/i.test(message)) throw new BrowserMissingError(BROWSER_INSTALL_HINT);
    throw err;
  }
}
