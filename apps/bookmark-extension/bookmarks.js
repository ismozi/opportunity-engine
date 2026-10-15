// Runs only in Chrome's isolated content-script world on X's visible bookmarks page.
// Read rendered DOM; never read cookies, storage, internal state or private/paid endpoints.
globalThis.OEBookmarks = (() => {
  const mediaUrl = (raw) => {
    try {
      const u = new URL(raw);
      return u.protocol === "https:" && !u.username && !u.password && !u.port && ["pbs.twimg.com", "video.twimg.com"].includes(u.hostname) ? u.href : null;
    } catch { return null; }
  };
  function extract(article) {
    // The timestamp belongs to the outer post, even when its text contains a quoted post.
    const time = article.querySelector("time");
    const permalink = time?.closest("a")?.getAttribute("href");
    const match = /^\/(\w+)\/status\/(\d{1,25})(?:\/|$)/.exec(permalink ?? "");
    if (!match) return null;
    const videos = [...article.querySelectorAll("video")];
    const media = videos.map((v) => ({ type: "video", url: mediaUrl(v.currentSrc || v.getAttribute("src")), preview: mediaUrl(v.getAttribute("poster")), alt: v.getAttribute("aria-label") || "" }));
    const pictures = [...article.querySelectorAll('[data-testid="tweetPhoto"] img')];
    for (const img of pictures) {
      const src = mediaUrl(img.getAttribute("src"));
      if (src && !media.some((m) => m.preview === src)) media.push({ type: "photo", url: src, preview: src, alt: img.getAttribute("alt") || "" });
    }
    // Some videos are not mounted until played. Keep their thumbnail and an honest link to watch on X.
    if (!media.length) {
      for (const img of article.querySelectorAll('img[src*="/ext_tw_video_thumb/"], img[src*="/amplify_video_thumb/"]')) {
        const preview = mediaUrl(img.getAttribute("src"));
        if (preview) media.push({ type: "video", url: null, preview, alt: img.getAttribute("alt") || "" });
      }
    }
    const date = time.getAttribute("datetime");
    return {
      postId: match[2], username: match[1],
      author: article.querySelector('[data-testid="User-Name"]')?.innerText?.split(/\n|\s+@/)[0]?.trim().slice(0, 200) || match[1],
      text: [...article.querySelectorAll('[data-testid="tweetText"]')].map((e) => e.innerText).join("\n\n").slice(0, 100000),
      postedAt: date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : null,
      media: media.slice(0, 16),
    };
  }
  async function read(mode) {
    if (location.origin !== "https://x.com" || !/^\/i\/bookmarks\/?$/.test(location.pathname)) return { ok: false, error: "Open your X Bookmarks page first." };
    if (!document.querySelector('[data-testid="primaryColumn"]')) return { ok: false, error: "X is still loading or needs you to sign in. Finish in the X tab, then try again." };
    if (mode === "recent") window.scrollTo({ top: 0, behavior: "instant" });
    const posts = new Map();
    let stale = 0;
    let previous = "";
    // Bounded UI pass: about 15 seconds, at most 100 posts. Repeated imports resume from the visible position.
    for (let i = 0; i < 18 && posts.size < 100; i++) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      const articles = [...document.querySelectorAll('[data-testid="primaryColumn"] article[data-testid="tweet"]')];
      for (const article of articles) {
        const post = extract(article);
        if (post && posts.size < 100) posts.set(post.postId, post);
      }
      const signature = articles.map((a) => a.querySelector("time")?.closest("a")?.getAttribute("href") ?? "").join("|");
      stale = signature === previous ? stale + 1 : 0;
      previous = signature;
      if (stale >= 5) break;
      // Do not scroll beyond the last captured viewport on the final pass (virtualized posts could be skipped).
      if (i < 17 && posts.size < 100) window.scrollBy({ top: Math.max(300, innerHeight * 0.65), behavior: "instant" });
    }
    if (!posts.size) return { ok: false, error: "No bookmarks were visible. Sign in, wait for X to load, or check that you've saved some posts." };
    return { ok: true, posts: [...posts.values()] };
  }
  return { read, extract, mediaUrl };
})();
