/// <reference lib="dom" />
/**
 * pnpm android:check — drives the Android app on an emulator (or a phone over adb) and checks what a person would hit:
 * every screen fits the phone's width with no script errors, the tab bar and the back key move through history, the
 * first look's page preview fills the width, reels play and a swipe moves to the next one, and the offline screen
 * goes away once the dashboard answers again. Real touches (adb input), measured in the app's own WebView (Playwright's
 * Android support over the debug build's DevTools socket). Prints PASS/FAIL per check plus frame times; screenshots go
 * to data/android-check/. Light and dark.
 *
 *   pnpm android:check [--url http://10.0.2.2:3100] [--pair <token>] [--no-install] [--only light|dark]
 *
 * --url is the dashboard as the device sees it (an emulator reaches the Mac at 10.0.2.2); run it with LAN access on
 * (OE_DASHBOARD_LAN=1), ideally the production build (pnpm start / start:demo) on demo data. --pair pairs the app first.
 * Frame times on an emulator only show big regressions (its GPU is emulated); smoothness needs a real phone.
 * Never decides a pitch or changes data: swipes stay under the decision threshold.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { _android as android, type AndroidDevice, type Page } from "playwright-core";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const url = (opt("url") ?? "http://10.0.2.2:3100").replace(/\/$/, "");
const pair = opt("pair");
const themes = (opt("only") ? [opt("only")] : ["light", "dark"]) as ("light" | "dark")[];
const PKG = "dev.oe.app";
const out = path.join(root, "data", "android-check");

const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? "/opt/homebrew/share/android-commandlinetools";
const ADB = path.join(sdk, "platform-tools", "adb");
if (!existsSync(ADB)) fail(`adb not found at ${ADB}: install the SDK (apps/android/README.md) or set ANDROID_HOME`);
const adb = (...a: string[]) => execFileSync(ADB, a, { encoding: "buffer", maxBuffer: 1 << 26 });
const sh = (...a: string[]) => adb("shell", ...a).toString().trim();

const tty = process.stdout.isTTY;
const c = (code: string, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? c("32", "PASS") : c("31", "FAIL")}  ${name}${detail ? c("2", `  ${detail}`) : ""}`);
}
function fail(msg: string): never {
  console.error(c("31", msg));
  process.exit(2);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Screens: one route each (ids from the demo data; a missing one just shows the dashboard's not-found).
const SCREENS: [string, string][] = [
  ["pipeline", "/"],
  ["pitches", "/pitches"],
  ["pitch", "/pitches/1"],
  ["opportunity", "/opportunities/1"],
  ["jobs", "/jobs"],
  ["job", "/jobs/1"],
  ["budget", "/budget"],
  ["coverage", "/coverage"],
  ["harnesses", "/harnesses"],
  ["prompts", "/prompts"],
  ["settings", "/settings"],
  ["reels", "/reels"],
];

// ─────────────────────────── device ───────────────────────────

if (!adb("devices").toString().split("\n").slice(1).some((l) => /\tdevice$/.test(l.trim()) || /\sdevice$/.test(l))) {
  fail(`No device. Boot the emulator (${path.join(sdk, "emulator", "emulator")} -avd oe-test) or connect a phone with wireless debugging.`);
}
if (!args.includes("--no-install")) {
  console.log(c("2", "› building and installing the debug app"));
  execFileSync("bash", [path.join(root, "apps/android/build.sh"), "--debug"], { stdio: ["ignore", "ignore", "inherit"] });
  adb("install", "-r", path.join(root, "data/android/opportunity-engine-debug.apk"));
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const startedNight = sh("cmd", "uimode", "night").includes("yes");
sh("settings", "put", "secure", "stylus_handwriting_enabled", "0"); // its tutorial sheet pops over the app otherwise
sh("am", "force-stop", PKG);
if (pair) {
  const link = `${url}/?pair=${encodeURIComponent(pair)}`;
  sh("am", "start", "-a", "android.intent.action.VIEW", "-d", `'oeapp://connect?u=${encodeURIComponent(link)}'`);
} else sh("am", "start", "-n", `${PKG}/.MainActivity`);

const [device] = await android.devices();
if (!device) fail("Playwright sees no device (is another adb server running?)");
let page: Page;
try {
  page = await (await device.webView({ pkg: PKG }, { timeout: 20_000 })).page();
} catch {
  fail("The app's WebView isn't inspectable: install the debug build (drop --no-install), and pair it (--pair).");
}
// Playwright emulates a light color scheme on any page it attaches to: let the phone's own setting through.
await page.emulateMedia({ colorScheme: null });
await page.waitForLoadState("load").catch(() => {});
if (!page.url().startsWith(url)) fail(`The app is on ${page.url()}, not ${url}: pair it with --pair <token>, or pass the right --url.`);

const problems: string[] = [];
page.on("console", (m) => {
  if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 200)}`);
});
page.on("pageerror", (e) => problems.push(`script error: ${e.message.slice(0, 200)}`));
page.on("requestfailed", (r) => {
  const why = r.failure()?.errorText ?? "";
  if (!why.includes("ERR_ABORTED")) problems.push(`request failed: ${r.url()} ${why}`); // aborted = prefetch or media range, normal
});
page.on("response", (r) => {
  if (r.status() >= 500) problems.push(`HTTP ${r.status()}: ${r.url()}`);
});

// The WebView's position on screen (from its DevTools target), to turn CSS pixels into touch coordinates.
const top = await webViewTop();
async function webViewTop(): Promise<number> {
  const sock = sh("cat", "/proc/net/unix").match(/webview_devtools_remote_\d+/)?.[0];
  if (!sock) return 0;
  adb("forward", "tcp:9339", `localabstract:${sock}`);
  try {
    const targets = (await fetch("http://127.0.0.1:9339/json").then((r) => r.json())) as { description?: string }[];
    return Number((JSON.parse(targets[0]?.description ?? "{}") as { screenY?: number }).screenY ?? 0);
  } catch {
    return 0;
  } finally {
    adb("forward", "--remove", "tcp:9339");
  }
}
async function tap(sel: string) {
  const r = await page.locator(sel).first().boundingBox();
  if (!r) throw new Error(`nothing to tap: ${sel}`);
  const dpr = await page.evaluate(() => devicePixelRatio);
  sh("input", "tap", String(Math.round((r.x + r.width / 2) * dpr)), String(Math.round((r.y + r.height / 2) * dpr + top)));
}
const [W, H] = sh("wm", "size").match(/(\d+)x(\d+)/)!.slice(1).map(Number) as [number, number];
const swipe = (x1: number, y1: number, x2: number, y2: number, ms: number) =>
  sh("input", "swipe", ...[x1 * W, y1 * H, x2 * W, y2 * H].map((v) => String(Math.round(v))), String(ms));
const shot = (name: string) => writeFileSync(path.join(out, `${name}.png`), adb("exec-out", "screencap", "-p"));
async function settle(ms = 900) {
  await page.waitForLoadState("load").catch(() => {});
  await sleep(ms);
}
function frames(): string {
  const s = sh("dumpsys", "gfxinfo", PKG);
  const n = (re: RegExp) => s.match(re)?.[1] ?? "?";
  return `${n(/Total frames rendered: (\d+)/)} frames, p50 ${n(/^50th percentile: (\d+ms)/m)}, p90 ${n(/^90th percentile: (\d+ms)/m)}, p99 ${n(/^99th percentile: (\d+ms)/m)}, janky ${n(/^Janky frames: \d+ \(([\d.]+%)\)/m)}`;
}
const timings: string[] = [];

// ─────────────────────────── checks ───────────────────────────

for (const theme of themes) {
  console.log(c("1", `\n${theme}`));
  sh("cmd", "uimode", "night", theme === "dark" ? "yes" : "no");
  await sleep(800);

  for (const [name, route] of SCREENS) {
    problems.length = 0;
    await page.goto(url + route).catch((e) => problems.push(`navigation: ${(e as Error).message.split("\n")[0]}`));
    await settle(name === "reels" ? 1500 : 900);
    const fit = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      // what sticks out of the screen, outside any scroll container of its own
      const outside = [...document.querySelectorAll("body *")].filter((e) => {
        const r = e.getBoundingClientRect();
        if (r.width === 0 || r.right <= w + 1) return false;
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return false;
        return true;
      });
      const dark = matchMedia("(prefers-color-scheme: dark)").matches;
      return { w: innerWidth, sw: document.documentElement.scrollWidth, dark, culprit: outside.slice(0, 2).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}`) };
    });
    shot(`${theme}-${name}`);
    const wide = fit.sw > fit.w + 1 || fit.culprit.length > 0;
    check(`${theme} ${route}: fits ${fit.w}px, no errors`, !wide && problems.length === 0 && fit.dark === (theme === "dark"), [wide ? `${fit.sw}px wide (${fit.culprit.join(", ")})` : "", fit.dark !== (theme === "dark") ? "wrong color scheme" : "", ...problems].filter(Boolean).join(" · "));
  }

  if (theme !== themes[0]) continue; // the flows once are enough

  // Tab bar: real taps, and the back key walks the same way back.
  await page.goto(url + "/pitches");
  await settle();
  const visited: string[] = [];
  for (const href of ["/", "/reels", "/jobs"]) {
    const t0 = Date.now();
    await tap(`.tabbar a[href="${href}"]`);
    const ok = await page.waitForURL((u) => u.pathname === href, { timeout: 10_000 }).then(() => true, () => false);
    timings.push(`tab ${href}: ${Date.now() - t0} ms`);
    visited.push(ok ? href : `(${new URL(page.url()).pathname})`);
    await settle(700);
  }
  check("tab bar moves between screens", visited.join(" ") === "/ /reels /jobs", visited.join(" "));
  const active = await page.evaluate(() => document.querySelector(".tab.active")?.getAttribute("href"));
  check("the active tab follows the screen", active === "/jobs", `active: ${active}`);
  const back: string[] = [];
  for (let i = 0; i < 3; i++) {
    sh("input", "keyevent", "4");
    await settle(900);
    back.push(new URL(page.url()).pathname);
  }
  check("back key walks the history", back.join(" ") === "/reels / /pitches", back.join(" "));

  // First look: the page preview fills the width; a short swipe tilts and springs back without deciding.
  await page.goto(url + "/pitches/1");
  await settle(1500);
  const preview = await page.evaluate(() => {
    const f = document.querySelector(".first-look .frame");
    const g = document.querySelector(".first-look .fl-grid");
    return f && g ? [Math.round(f.getBoundingClientRect().width), Math.round(g.getBoundingClientRect().width)] : null;
  });
  if (preview) {
    check("first look: the page preview fills the width", Math.abs(preview[0]! - preview[1]!) <= 2, `${preview[0]} of ${preview[1]}px`);
    const before = page.url();
    swipe(0.2, 0.18, 0.4, 0.18, 300); // under the threshold, on the header (swipes on the preview scroll the page)
    await settle(800);
    const after = await page.evaluate(() => [location.href, document.querySelector<HTMLElement>(".first-look")?.style.transform ?? "", !!document.querySelector("dialog[open]")]);
    check("first look: a short swipe springs back", after[0] === before && !after[1] && !after[2], `transform "${after[1]}"${after[2] ? ", a dialog opened" : ""}`);
  } else check("first look: the page preview fills the width", true, "no pitch page in this data, skipped");

  // Reels: the one on screen plays (time moves), a swipe up lands on the next one.
  await page.goto(url + "/reels");
  await settle(1500);
  const playing = async () =>
    page.evaluate(() => [...document.querySelectorAll("video")].filter((v) => !v.paused).map((v) => [v.src.split("/").pop(), v.currentTime]) as [string, number][]);
  const p1 = await playing();
  await sleep(1500);
  const p2 = await playing();
  const count = await page.locator(".reel").count();
  check("reels: the one on screen plays", p1.length === 1 && p2.length === 1 && p2[0]![1] > p1[0]![1], JSON.stringify(p2));
  if (count > 1) {
    sh("dumpsys", "gfxinfo", PKG, "reset");
    const at0 = new URL(page.url()).search;
    swipe(0.5, 0.75, 0.5, 0.25, 180);
    await settle(1400);
    const at1 = new URL(page.url()).search;
    const p3 = await playing();
    timings.push(`reel swipe: ${frames()}`);
    check("reels: swiping up moves to the next one", at1 !== at0 && p3.length === 1 && p3[0]![0] !== p2[0]![0], `${at0} → ${at1}`);
    swipe(0.5, 0.25, 0.5, 0.75, 180);
    await settle(1200);
  }

  // Scrolling the longest lists: frame times (informational).
  for (const route of ["/pitches", "/"]) {
    await page.goto(url + route);
    await settle(1500);
    sh("dumpsys", "gfxinfo", PKG, "reset");
    for (let i = 0; i < 3; i++) {
      swipe(0.5, 0.75, 0.5, 0.25, 250);
      await sleep(500);
      swipe(0.5, 0.25, 0.5, 0.75, 250);
      await sleep(500);
    }
    timings.push(`scroll ${route}: ${frames()}`);
  }

  // Offline: the network drops, the offline screen shows; it comes back, the app recovers by itself.
  await page.goto(url + "/pitches");
  await settle();
  sh("svc", "wifi", "disable");
  sh("svc", "data", "disable");
  await sleep(1500);
  await page.reload().catch(() => {}); // a full load fails for sure (client navigations may be served from cache)
  await sleep(2500);
  shot("offline");
  sh("svc", "wifi", "enable");
  sh("svc", "data", "enable");
  let back2 = false;
  for (let i = 0; i < 20 && !back2; i++) {
    await sleep(1000);
    back2 = await page.evaluate(() => document.readyState === "complete" && !!document.querySelector(".tabbar")).catch(() => false);
  }
  await sleep(1500);
  const overlay = /Can(&apos;|')t reach your Mac/.test(sh("uiautomator", "dump", "/dev/tty")); // the native screen, not the page
  shot("back-online");
  check("offline screen goes away when the dashboard answers again", back2 && !overlay, back2 ? (overlay ? "the page loaded but the offline screen stayed up" : "") : "the page never came back");
}

sh("cmd", "uimode", "night", startedNight ? "yes" : "no");
await device.close();

console.log(c("1", "\ntimings") + c("2", "  (an emulator's GPU is emulated: only big changes mean something)"));
for (const t of timings) console.log(`  ${t}`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length ? c("31", `${failed.length} of ${results.length} checks failed`) : c("32", `all ${results.length} checks passed`)} · screenshots in ${path.relative(root, out)}/`);
process.exit(failed.length ? 1 : 0);
