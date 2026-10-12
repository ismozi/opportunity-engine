import { randomUUID } from "node:crypto";
import { z } from "zod";
import { asc, desc, eq } from "drizzle-orm";
import { nowIso, type DB, type Tx } from "./db/client";
import { ideaChats, ideaChatMessages, jobs } from "./db/schema";
import { getOpportunity, sourcesFor } from "./opportunities";
import { getSettings } from "./settings";
import { ACTIVE_STATUSES, enqueueJob, getJob } from "./queue";
import { redact, redactValue } from "./redaction";

export const ChatIdSchema = z.number().int().positive();
export const ChatChoiceSchema = z.object({ harness: z.string().min(1).max(100), model: z.string().trim().min(1).max(200).optional() });
export const ChatSendSchema = z.object({
  chatId: z.number().int().positive().optional(),
  opportunityId: z.number().int().positive(),
  requestId: z.uuid(),
  content: z.string().trim().min(1).max(12000),
  choice: ChatChoiceSchema,
});
export const ChatOutputSchema = z.object({ answer: z.string().trim().min(1).max(40000) });
export type ChatChoice = z.infer<typeof ChatChoiceSchema>;
export type ChatSend = z.infer<typeof ChatSendSchema>;
export function chatsFor(db: Tx, opportunityId: number) {
  return db.select().from(ideaChats).where(eq(ideaChats.opportunityId, opportunityId)).orderBy(desc(ideaChats.updatedAt), desc(ideaChats.id)).all();
}
export function getChat(db: Tx, id: number) {
  return db.select().from(ideaChats).where(eq(ideaChats.id, id)).get();
}
export function chatMessages(db: Tx, id: number) {
  return db.select().from(ideaChatMessages).where(eq(ideaChatMessages.chatId, id)).orderBy(asc(ideaChatMessages.id)).all();
}
export function assertChatChoice(db: Tx, input: unknown): ChatChoice {
  const choice = ChatChoiceSchema.parse(input);
  const h = getSettings(db).harnesses[choice.harness];
  if (process.env.OE_DEMO === "1" && h?.definition.adapter !== "fake") throw new Error("Demo chats use fake agents only.");
  if (!h?.enabled) throw new Error("Choose an enabled agent in the model menu.");
  return choice;
}
/** Snapshot only idea/research data. Never query visitor records, settings, credentials or page code. */
export function chatResearch(db: Tx, opportunityId: number) {
  const o = getOpportunity(db, opportunityId);
  if (!o) throw new Error("Idea not found.");
  return redactValue({ title: o.title, description: o.oneLiner, state: o.state, killReason: o.killReason,
    candidate: o.candidate, research: o.verification, scores: o.verifiedScores ?? o.scoutScores,
    sources: sourcesFor(db, o.id).map(s => ({ url: s.url, title: s.title, claim: s.claim,
      publishedAt: s.agentPublishedAt ?? s.claimedPublishedAt, quote: s.agentQuote ?? s.quote,
      verified: s.verified, checkedAt: s.httpCheckedAt, note: s.verifiedReason })),
  });
}
/** One unanswered question per conversation. Client UUID makes retries after a lost response safe. */
export function sendChatMessage(db: DB, input: unknown) {
  const v = ChatSendSchema.parse(input);
  return db.transaction(tx => {
    const key = `idea-chat:${v.requestId}`;
    const previous = tx.select().from(jobs).where(eq(jobs.idempotencyKey, key)).get();
    if (previous) {
      if (previous.opportunityId !== v.opportunityId || (v.chatId && previous.payload?.chatId !== v.chatId)) throw new Error("Message belongs to another conversation.");
      return { chatId: Number(previous.payload?.chatId), jobId: previous.id };
    }
    if (getSettings(tx).killSwitch.engaged) throw new Error("Everything is paused. Resume agents to send a message.");
    const choice = assertChatChoice(tx, v.choice);
    const research = chatResearch(tx, v.opportunityId);
    let chat = v.chatId ? getChat(tx, v.chatId) : undefined;
    if (v.chatId && (!chat || chat.opportunityId !== v.opportunityId)) throw new Error("Conversation not found for this idea.");
    const at = nowIso();
    const content = redact(v.content);
    if (!chat) chat = tx.insert(ideaChats).values({ opportunityId: v.opportunityId, title: content.slice(0, 80), ...choice, createdAt: at, updatedAt: at }).returning().get();
    const messages = chatMessages(tx, chat.id);
    const last = messages.at(-1);
    if (last?.role === "user" && last.jobId && ACTIVE_STATUSES.includes(getJob(tx, last.jobId)?.status as typeof ACTIVE_STATUSES[number])) throw new Error("Wait for the current reply or stop it first.");
    const history = [...messages.map(m => ({ role: m.role, content: m.content })), { role: "user", content }];
    if (JSON.stringify(history).length > 160000) throw new Error("This conversation is full. Start a new chat to continue.");
    const { job } = enqueueJob(tx, { stage: "idea_chat", opportunityId: v.opportunityId, idempotencyKey: key,
      priority: 10, maxFailures: 2, payload: { chatId: chat.id, history, research,
        modelOverride: { harness: choice.harness, model: choice.model }, chatHarness: choice.harness } });
    tx.insert(ideaChatMessages).values({ chatId: chat.id, role: "user", content, jobId: job.id, harness: choice.harness, model: choice.model, createdAt: at }).run();
    tx.update(ideaChats).set({ harness: choice.harness, model: choice.model ?? null, updatedAt: at }).where(eq(ideaChats.id, chat.id)).run();
    return { chatId: chat.id, jobId: job.id };
  });
}
export function stopChatReply(db: DB, chatId: number, jobId: number) {
  db.transaction(tx => {
    const job = getJob(tx, jobId);
    if (job?.stage !== "idea_chat" || job.payload?.chatId !== chatId) throw new Error("Reply not found.");
    if (!ACTIVE_STATUSES.includes(job.status as typeof ACTIVE_STATUSES[number])) return;
    tx.update(jobs).set({ status: "cancelled", finishedAt: nowIso(), updatedAt: nowIso() }).where(eq(jobs.id, jobId)).run();
  });
}
export function applyChatReply(tx: Tx, chatId: number, jobId: number, answer: string, run: { harnessId: string; model: string | null }) {
  if (!getChat(tx, chatId)) throw new Error("Conversation not found.");
  if (getJob(tx, jobId)?.status === "cancelled" || chatMessages(tx, chatId).at(-1)?.jobId !== jobId) return { discarded: true };
  const content = redact(ChatOutputSchema.parse({ answer }).answer);
  tx.insert(ideaChatMessages).values({ chatId, role: "assistant", content, jobId, harness: run.harnessId, model: run.model, createdAt: nowIso() }).onConflictDoNothing().run();
  tx.update(ideaChats).set({ updatedAt: nowIso() }).where(eq(ideaChats.id, chatId)).run();
  return { chatId };
}

/** Retry is a new job, so a stopped process can never apply over its replacement. */
export function retryChatReply(db: DB, chatId: number, jobId: number) {
  return db.transaction(tx => {
    const chat = getChat(tx, ChatIdSchema.parse(chatId));
    const previous = getJob(tx, ChatIdSchema.parse(jobId));
    const last = chatMessages(tx, chatId).at(-1);
    if (!chat || previous?.stage !== "idea_chat" || previous.payload?.chatId !== chatId || last?.role !== "user" || last.jobId !== jobId) throw new Error("Only the latest reply can be retried.");
    if (!["failed", "cancelled"].includes(previous.status)) throw new Error("This reply is still active.");
    if (getSettings(tx).killSwitch.engaged) throw new Error("Resume agents before retrying.");
    const choice = assertChatChoice(tx, { harness: chat.harness, model: chat.model ?? undefined });
    const { job } = enqueueJob(tx, { stage: "idea_chat", opportunityId: chat.opportunityId, priority: 10,
      maxFailures: 2, idempotencyKey: `idea-chat:${randomUUID()}`, payload: { ...previous.payload,
        failedOn: [], chatHarness: choice.harness, modelOverride: { ...choice } } });
    tx.update(ideaChatMessages).set({ jobId: job.id, harness: choice.harness, model: choice.model ?? null }).where(eq(ideaChatMessages.id, last.id)).run();
    return job;
  });
}
