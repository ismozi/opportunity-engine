// The only bridge is a same-window message on the local library page. No remote server, cookies or API keys.
(() => {
  const onLibrary = () => location.pathname === "/inspiration";
  const send = (payload) => window.postMessage({ source: "oe-bookmark-extension", ...payload }, location.origin);
  window.addEventListener("message", async (event) => {
    if (!onLibrary() || event.source !== window || event.origin !== location.origin || event.data?.source !== "oe-inspiration") return;
    const { type, requestId, mode } = event.data;
    if (type === "ping") { send({ type: "ready", requestId, version: "1.0.0" }); return; }
    if (type !== "import" || typeof requestId !== "string" || !["recent", "continue"].includes(mode)) return;
    try {
      const result = await chrome.runtime.sendMessage({ type: "import-bookmarks", mode });
      send({ type: "result", requestId, ...result });
    } catch {
      send({ type: "result", requestId, ok: false, error: "The extension was reloaded. Refresh this page and try again." });
    }
  });
})();
