import { desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { nowIso, type Tx } from "./db/client";
import { inspirationItems } from "./db/schema";
import { redact } from "./redaction";

export const XPostIdSchema = z.string().regex(/^\d{1,25}$/);
/** Only X's media CDN; no arbitrary URLs or executable embeds from imported posts. */
export const XMediaUrlSchema = z.url().max(4096).refine((s) => {
  const u = new URL(s);
  return u.protocol === "https:" && !u.username && !u.password && !u.port && ["pbs.twimg.com", "video.twimg.com"].includes(u.hostname);
});
export const InspirationMediaSchema = z.object({
  type: z.enum(["photo", "video", "animated_gif"]),
  url: XMediaUrlSchema.nullable(),
  preview: XMediaUrlSchema.nullable(),
  alt: z.string().max(5000).default(""),
});
export type InspirationMedia = z.infer<typeof InspirationMediaSchema>;
export const InspirationPostSchema = z.object({
  postId: XPostIdSchema, text: z.string().max(100_000), author: z.string().max(200),
  username: z.string().regex(/^[A-Za-z0-9_]{1,50}$/), postedAt: z.iso.datetime({ offset: true }).nullable(),
  media: z.array(InspirationMediaSchema).max(16),
});
export type InspirationPost = z.infer<typeof InspirationPostSchema>;
export type InspirationItem = typeof inspirationItems.$inferSelect;
export const InspirationChoiceSchema = z.object({ postId: XPostIdSchema, saved: z.boolean() });
export const InspirationNotesSchema = z.object({ postId: XPostIdSchema, notes: z.string().trim().max(2000) });
export const InspirationImportSchema = z.object({ posts: z.array(InspirationPostSchema).min(1).max(100) });

export function importInspirationPage(db: Tx, input: unknown) {
  const data = InspirationImportSchema.parse(input);
  const now = nowIso();
  db.transaction((tx) => {
    for (const p of data.posts) {
      const content = { ...p, text: redact(p.text), author: redact(p.author), media: p.media.map((m) => ({ ...m, alt: redact(m.alt) })) };
      tx.insert(inspirationItems).values({ ...content, importedAt: now })
        .onConflictDoUpdate({ target: inspirationItems.postId, set: { ...content, importedAt: now } }).run();
    }
  });
}
export function inspirationCollection(db: Tx, view: "library" | "bookmarks"): InspirationItem[] {
  return db.select().from(inspirationItems).where(view === "library" ? isNotNull(inspirationItems.savedAt) : undefined)
    .orderBy(desc(view === "library" ? inspirationItems.savedAt : inspirationItems.postedAt), desc(inspirationItems.postId)).all();
}
export function chooseInspiration(db: Tx, input: unknown) {
  const { postId, saved } = InspirationChoiceSchema.parse(input);
  const row = db.select().from(inspirationItems).where(eq(inspirationItems.postId, postId)).get();
  if (!row) throw new Error("Reference not found. Refresh the page and try again.");
  db.update(inspirationItems).set({ savedAt: saved ? row.savedAt ?? nowIso() : null }).where(eq(inspirationItems.postId, postId)).run();
}
export function noteInspiration(db: Tx, input: unknown) {
  const { postId, notes } = InspirationNotesSchema.parse(input);
  const row = db.update(inspirationItems).set({ notes: redact(notes) }).where(eq(inspirationItems.postId, postId)).returning().get();
  if (!row) throw new Error("Reference not found. Refresh the page and try again.");
}
