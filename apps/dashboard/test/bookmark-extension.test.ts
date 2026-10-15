import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Browser } from "playwright-core";
import { launchBrowser } from "@oe/stages";
import { InspirationImportSchema, repoRoot } from "@oe/core";
import { zipFiles } from "../lib/zip";

const dir = path.join(repoRoot(), "apps/bookmark-extension");
const script = (name: string) => readFileSync(path.join(dir, name), "utf8");

describe("bookmark companion access", () => {
  it("has no cookies, storage, broad tab access, external connections or paid API access", () => {
    const manifest = JSON.parse(script("manifest.json"));
    expect(manifest.permissions).toEqual(["scripting"]);
    expect(manifest.host_permissions).toEqual(["https://x.com/*", "http://127.0.0.1/*", "http://localhost/*"]);
    expect(manifest.externally_connectable).toBeUndefined();
    expect(script("bookmarks.js")).not.toMatch(/document\.cookie|localStorage|sessionStorage|fetch\(|XMLHttpRequest|graphql/i);
  });
  it("rejects messages from X, non-loopback hosts and child frames before reading any tab", () => {
    const listeners: Array<(message: unknown, sender: unknown, reply: unknown) => unknown> = [];
    const chrome = { action: { onClicked: { addListener: vi.fn() } }, runtime: { onMessage: { addListener: (f: typeof listeners[number]) => listeners.push(f) } }, tabs: { query: vi.fn() } };
    vm.runInNewContext(script("background.js"), { chrome, URL, setTimeout });
    for (const url of ["https://x.com/i/bookmarks", "http://127.0.0.1.evil.test/inspiration", "https://example.com/inspiration", "http://localhost:3000/reels", "http://user:secret@localhost:3000/inspiration"]) {
      expect(listeners[0]!({ type: "import-bookmarks", mode: "recent" }, { tab: { url }, frameId: 0 }, vi.fn())).toBe(false);
    }
    expect(listeners[0]!({ type: "import-bookmarks", mode: "recent" }, { tab: { url: "http://localhost:3000/inspiration" }, frameId: 1 }, vi.fn())).toBe(false);
    expect(chrome.tabs.query).not.toHaveBeenCalled();
  });
  it("refreshes only the bookmark tab for recent imports and serializes overlapping requests", async () => {
    let listener: (message: unknown, sender: unknown, reply: (v: unknown) => void) => unknown = () => {};
    let finishRead!: (value: unknown) => void;
    const reading = new Promise((resolve) => { finishRead = resolve; });
    const chrome = { action: { onClicked: { addListener: vi.fn() } }, runtime: { onMessage: { addListener: (f: typeof listener) => { listener = f; } } },
      tabs: { query: vi.fn(async () => [{ id: 2, url: "https://x.com/i/bookmarks" }]), update: vi.fn(async () => {}), reload: vi.fn(async () => {}), get: vi.fn(async () => ({ url: "https://x.com/i/bookmarks", status: "complete" })) },
      scripting: { executeScript: vi.fn(async (input: { files?: string[] }) => input.files ? [] : reading) } };
    vm.runInNewContext(script("background.js"), { chrome, URL, setTimeout });
    const sender = { tab: { id: 1, url: "http://127.0.0.1:3000/inspiration" }, frameId: 0 };
    const reply = vi.fn();
    expect(listener({ type: "import-bookmarks", mode: "recent" }, sender, reply)).toBe(true);
    await vi.waitFor(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(2));
    const overlap = vi.fn();
    listener({ type: "import-bookmarks", mode: "continue" }, sender, overlap);
    expect(overlap).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
    finishRead([{ result: { ok: true, posts: [] } }]);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ ok: true, posts: [] }));
    expect(chrome.tabs.reload).toHaveBeenCalledExactlyOnceWith(2);
    expect(chrome.tabs.update).toHaveBeenLastCalledWith(1, { active: true });
    listener({ type: "import-bookmarks", mode: "continue" }, sender, vi.fn());
    await vi.waitFor(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(4));
    expect(chrome.tabs.reload).toHaveBeenCalledTimes(1);
  });
  it("builds a valid download with a central directory and a standard CRC", () => {
    const archive = zipFiles([{ name: "readme.txt", data: Buffer.from("123456789") }]);
    expect(archive.readUInt32LE(0)).toBe(0x04034b50);
    expect(archive.readUInt32LE(14)).toBe(0xcbf43926);
    expect(archive.readUInt32LE(archive.length - 22)).toBe(0x06054b50);
    const index = archive.readUInt32LE(archive.length - 6);
    expect(archive.readUInt32LE(index)).toBe(0x02014b50);
    expect(archive.subarray(30, 40).toString()).toBe("readme.txt");
  });
});

describe("reading rendered bookmarks", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await launchBrowser(); }, 60000);
  afterAll(async () => { await browser?.close(); });
  it("imports a photo gallery and a blob video with creator credit, text, date and safe previews", async () => {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<main data-testid="primaryColumn">
      <article data-testid="tweet"><div data-testid="User-Name">Artist One\n@artist</div><a href="/artist/status/1234567890"><time datetime="2026-10-14T12:00:00Z">Oct 14</time></a>
        <div data-testid="tweetText">Glass and sound &lt;script&gt;plain text&lt;/script&gt;</div>
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/a.jpg" alt="Glass sculpture"><img src="https://pbs.twimg.com/media/b.jpg" alt="Second view"></div>
      </article>
      <article data-testid="tweet"><div data-testid="User-Name">Motion Studio</div><a href="/motion/status/2234567890"><time datetime="2026-10-13T12:00:00Z">Oct 13</time></a>
        <div data-testid="tweetText">Listen to this transformation.</div><video src="blob:https://x.com/123" poster="https://pbs.twimg.com/ext_tw_video_thumb/cover.jpg"></video>
      </article>
      <article data-testid="tweet"><a href="/i/flow/login">Sign in</a></article>
    </main>`);
    await page.addScriptTag({ content: script("bookmarks.js") });
    const posts = await page.evaluate(() => [...document.querySelectorAll("article")].map((article) => (globalThis as any).OEBookmarks.extract(article)).filter(Boolean));
    expect(InspirationImportSchema.safeParse({ posts }).success).toBe(true);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ username: "artist", author: "Artist One", text: "Glass and sound <script>plain text</script>", postedAt: "2026-10-14T12:00:00.000Z" });
    expect(posts[0].media).toHaveLength(2);
    expect(posts[1].media).toEqual([{ type: "video", url: null, preview: "https://pbs.twimg.com/ext_tw_video_thumb/cover.jpg", alt: "" }]);
    const wrongPage = await page.evaluate(() => (globalThis as any).OEBookmarks.read("recent"));
    expect(wrongPage.ok).toBe(false);
    await page.close();
  });
});
