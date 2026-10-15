import { describe, expect, it } from "vitest";
import { chooseInspiration, importInspirationPage, inspirationCollection, InspirationImportSchema, noteInspiration, openTestDb, type InspirationPost } from "../src";

const post: InspirationPost = { postId: "1234567890123456789", author: "Studio", username: "studio", text: "A study in motion", postedAt: "2026-10-14T12:00:00.000Z",
  media: [{ type: "video", url: "https://video.twimg.com/test.mp4", preview: "https://pbs.twimg.com/post.jpg", alt: "Fluid sculpture" }] };
const page = (posts = [post]) => ({ posts });

describe("private inspiration library", () => {
  it("imports bookmarks without selecting them and preserves choices/notes across refreshes", () => {
    const db = openTestDb();
    importInspirationPage(db, page());
    expect(inspirationCollection(db, "library")).toEqual([]);
    expect(inspirationCollection(db, "bookmarks")).toHaveLength(1);
    chooseInspiration(db, { postId: post.postId, saved: true });
    noteInspiration(db, { postId: post.postId, notes: "Texture and the moment the bass arrives" });
    const savedAt = inspirationCollection(db, "library")[0]!.savedAt;
    importInspirationPage(db, page([{ ...post, text: "Updated caption" }]));
    expect(inspirationCollection(db, "library")).toMatchObject([{ text: "Updated caption", savedAt, notes: "Texture and the moment the bass arrives" }]);
    chooseInspiration(db, { postId: post.postId, saved: true });
    expect(inspirationCollection(db, "library")[0]!.savedAt).toBe(savedAt);
    chooseInspiration(db, { postId: post.postId, saved: false });
    expect(inspirationCollection(db, "library")).toHaveLength(0);
    expect(inspirationCollection(db, "bookmarks")[0]!.notes).not.toBe("");
  });
  it("deduplicates imports, keeps curated references when source access disappears, never mutates pipeline tables", () => {
    const db = openTestDb();
    importInspirationPage(db, page([post, post]));
    chooseInspiration(db, { postId: post.postId, saved: true });
    importInspirationPage(db, page([{ ...post, postId: "987654321" }]));
    expect(inspirationCollection(db, "library")).toHaveLength(1);
    expect(db.$client.prepare("SELECT count(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    expect(db.$client.prepare("SELECT count(*) AS n FROM opportunities").get()).toEqual({ n: 0 });
  });
  it("rejects untrusted media, malformed ids, oversized imports and missing references atomically", () => {
    const db = openTestDb();
    for (const url of ["javascript:alert(1)", "https://video.twimg.com.evil.test/a", "https://user:password@pbs.twimg.com/a", "http://pbs.twimg.com/a", "https://127.0.0.1/a"]) {
      expect(InspirationImportSchema.safeParse({ posts: [{ ...post, media: [{ ...post.media[0], url }] }] }).success).toBe(false);
    }
    expect(InspirationImportSchema.safeParse({ posts: Array(101).fill(post) }).success).toBe(false);
    expect(() => importInspirationPage(db, page([post, { ...post, postId: "bad" }]))).toThrow();
    expect(inspirationCollection(db, "bookmarks")).toEqual([]);
    expect(() => chooseInspiration(db, { postId: "123", saved: true })).toThrow(/not found/);
    expect(() => noteInspiration(db, { postId: post.postId, notes: "a".repeat(2001) })).toThrow();
  });
});
