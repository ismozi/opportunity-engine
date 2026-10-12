import { notFound } from "next/navigation";
import { ChatIdSchema, chatsFor, getOpportunity, getSettings } from "@oe/core";
import { db } from "../../../../lib/db";
import { chatModels, chatSnapshot } from "../../../../lib/chat";
import { IdeaChat } from "./client";
export const metadata = { title: "Idea chat" };
export default async function ChatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ thread?: string }> }) {
  const { id } = await params;
  const { thread } = await searchParams;
  const database = await db();
  const opportunityId = Number(id);
  const idea = getOpportunity(database, opportunityId);
  if (!idea) notFound();
  let initial;
  try {
    const selected = thread === "new" ? undefined : thread ? ChatIdSchema.parse(Number(thread)) : chatsFor(database, opportunityId)[0]?.id;
    initial = chatSnapshot(database, opportunityId, selected);
  } catch { notFound(); }
  const agents = await chatModels(database);
  const priority = getSettings(database).harnessPriority;
  agents.sort((a, b) => (a.status === "available" ? 0 : 1) - (b.status === "available" ? 0 : 1) || priority.indexOf(a.id) - priority.indexOf(b.id));
  return <IdeaChat key={`${id}:${initial.chat?.id ?? "new"}`} idea={{ id: idea.id, title: idea.title, description: idea.oneLiner }} initial={initial} agents={agents} />;
}
