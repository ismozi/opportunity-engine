"use server";
import { ChatIdSchema, retryChatReply, assertChatChoice, getChat, getJob, schema, eq, nowIso, sendChatMessage, stopChatReply, redact } from "@oe/core";
import { getDb } from "../../../../lib/db";
import { chatSnapshot } from "../../../../lib/chat";

export async function send(input: unknown) {
  try {
    const database = getDb();
    const result = sendChatMessage(database, input);
    const chat = getChat(database, result.chatId)!;
    return { ok: true as const, snapshot: chatSnapshot(database, chat.opportunityId, chat.id) };
  } catch (e) { return { ok: false as const, error: redact((e as Error).message) }; }
}
export async function setModel(id: number, input: unknown) {
  try {
    const database = getDb();
    const chat = getChat(database, ChatIdSchema.parse(id));
    if (!chat) throw new Error("Conversation not found.");
    const choice = assertChatChoice(database, input);
    database.update(schema.ideaChats).set({ harness: choice.harness, model: choice.model ?? null, updatedAt: nowIso() }).where(eq(schema.ideaChats.id, id)).run();
    return { ok: true as const };
  } catch (e) { return { ok: false as const, error: redact((e as Error).message) }; }
}
export async function replyAction(chatId: number, jobId: number, kind: "stop" | "retry") {
  try {
    const database = getDb();
    ChatIdSchema.parse(chatId); ChatIdSchema.parse(jobId);
    const chat = getChat(database, chatId);
    const job = getJob(database, jobId);
    if (!chat || job?.stage !== "idea_chat" || job.payload?.chatId !== chatId) throw new Error("Reply not found.");
    if (kind === "stop") stopChatReply(database, chatId, jobId);
    else {
      if (kind !== "retry") throw new Error("Unknown action.");
      retryChatReply(database, chatId, jobId);
    }
    return { ok: true as const, snapshot: chatSnapshot(database, chat.opportunityId, chatId) };
  } catch (e) { return { ok: false as const, error: redact((e as Error).message) }; }
}
