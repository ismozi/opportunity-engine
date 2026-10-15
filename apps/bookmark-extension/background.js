const isLibrary = (raw) => {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname) && u.pathname === "/inspiration" && !u.username && !u.password;
  } catch { return false; }
};
const isBookmarks = (raw) => {
  try { const u = new URL(raw); return u.origin === "https://x.com" && /^\/i\/bookmarks\/?$/.test(u.pathname); }
  catch { return false; }
};
let importing = false;
async function refreshTab(tabId) {
  await chrome.tabs.reload(tabId);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    if (!isBookmarks(tab.url)) throw new Error("X needs sign-in");
    if (tab.status === "complete") return;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error("X did not finish loading");
}
chrome.action.onClicked.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: ["http://127.0.0.1/*", "http://localhost/*"] });
  const library = tabs.find((t) => isLibrary(t.url));
  if (library) await chrome.tabs.update(library.id, { active: true });
  else await chrome.tabs.create({ url: "http://127.0.0.1:3000/inspiration" });
});
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "import-bookmarks" || !isLibrary(sender.tab?.url) || sender.frameId !== 0) return false;
  if (!["recent", "continue"].includes(message.mode)) { reply({ ok: false, error: "Unknown import mode." }); return false; }
  if (importing) { reply({ ok: false, error: "An import is already running. Let it finish first." }); return false; }
  importing = true;
  (async () => {
    const tabs = await chrome.tabs.query({ url: "https://x.com/*" });
    const tab = tabs.find((t) => isBookmarks(t.url));
    if (!tab) {
      await chrome.tabs.create({ url: "https://x.com/i/bookmarks" });
      return { ok: false, error: "X Bookmarks is open in a new tab. Sign in if needed, then come back and import again." };
    }
    // X virtualizes its timeline. Keep it active while reading and scrolling; restore the library afterwards.
    await chrome.tabs.update(tab.id, { active: true });
    if (message.mode === "recent") await refreshTab(tab.id);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bookmarks.js"] });
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async (mode) => globalThis.OEBookmarks.read(mode), args: [message.mode] });
    return results[0]?.result ?? { ok: false, error: "The bookmarks page could not be read. Reload X and try again." };
  })().then(reply, () => reply({ ok: false, error: "Couldn't read X Bookmarks. Keep the tab open, sign in, and try again." }))
    .finally(async () => {
      importing = false;
      try { await chrome.tabs.update(sender.tab.id, { active: true }); } catch { /* the library tab was closed */ }
    });
  return true;
});
