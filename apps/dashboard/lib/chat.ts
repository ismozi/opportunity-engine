import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { configureRedaction, resolveFromRoot, chatMessages, chatsFor, getChat, getJob, getSettings, modelFor, allHarnessStatuses } from "@oe/core";
import type { DB } from "@oe/core";
import { runnersFor } from "./runners";

// Exact secret values are known to the redactor without loading credentials into the dashboard environment.
const envPath = resolveFromRoot(".env");
const fileEnv = existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : {};
configureRedaction(Object.keys(fileEnv), { ...process.env, ...fileEnv });

export function chatSnapshot(database: DB, opportunityId: number, chatId?: number) {
  const chat = chatId ? getChat(database, chatId) : undefined;
  if (chatId && (!chat || chat.opportunityId !== opportunityId)) throw new Error("Conversation not found.");
  const messages = chat ? chatMessages(database, chat.id) : [];
  const last = messages.at(-1);
  const job = last?.role === "user" && last.jobId ? getJob(database, last.jobId) : undefined;
  return {
    chat: chat ? { id: chat.id, title: chat.title, harness: chat.harness, model: chat.model } : null,
    conversations: chatsFor(database, opportunityId).map(c => ({ id: c.id, title: c.title })),
    messages: messages.map(m => ({ id: m.id, role: m.role, content: m.content, harness: m.harness, model: m.model })),
    reply: job ? { id: job.id, status: job.status, detail: job.blockedReason ?? job.lastError, startedAt: job.startedAt } : null,
    paused: getSettings(database).killSwitch.engaged,
  };
}
export type ChatSnapshot = ReturnType<typeof chatSnapshot>;
export async function chatModels(database: DB) {
  const s = getSettings(database);
  const statuses = allHarnessStatuses(database, s);
  return Promise.all([...runnersFor(s)].filter(([id]) => s.harnesses[id]?.enabled && (process.env.OE_DEMO !== "1" || s.harnesses[id]?.definition.adapter === "fake")).map(async ([id, runner]) => {
    const options = await runner.modelOptions().catch(() => ({ models: [], allowCustom: true }));
    const status = statuses.find(h => h.id === id);
    return { id, label: s.harnesses[id]!.definition.label ?? id, status: status?.status ?? "not_detected",
      defaultModel: modelFor(s.harnesses[id], "idea_chat").model ?? null,
      models: options.models.map(m => ({ id: m.id, label: m.label, note: m.note ?? null })), allowCustom: options.allowCustom };
  }));
}
export type ChatAgent = Awaited<ReturnType<typeof chatModels>>[number];
