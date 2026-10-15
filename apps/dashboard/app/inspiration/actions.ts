"use server";

import { revalidatePath } from "next/cache";
import { chooseInspiration, importInspirationPage, InspirationImportSchema, noteInspiration } from "@oe/core";
import { getDb } from "../../lib/db";
import type { ActionResult } from "../actions";

export async function importBookmarks(input: unknown): Promise<ActionResult> {
  const parsed = InspirationImportSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "The bookmark data wasn't recognized. Update the companion extension and try again." };
  importInspirationPage(getDb(), parsed.data);
  revalidatePath("/inspiration");
  return { ok: true, message: `${new Set(parsed.data.posts.map((p) => p.postId)).size} bookmarks imported. Your saved references and notes are kept.` };
}
export async function selectReference(postId: string, saved: boolean): Promise<ActionResult> {
  try { chooseInspiration(getDb(), { postId, saved }); }
  catch { return { ok: false, error: "Couldn't update that reference. Refresh and try again." }; }
  revalidatePath("/inspiration");
  return { ok: true, message: saved ? "Added to your inspiration library" : "Removed from Library. Still in Bookmarks." };
}
export async function saveReferenceNotes(postId: string, notes: string): Promise<ActionResult> {
  try { noteInspiration(getDb(), { postId, notes }); }
  catch { return { ok: false, error: "Couldn't save these notes. Keep them under 2,000 characters and try again." }; }
  revalidatePath("/inspiration");
  return { ok: true, message: "Notes saved" };
}
