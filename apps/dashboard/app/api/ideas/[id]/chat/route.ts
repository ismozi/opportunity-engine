import { getOpportunity } from "@oe/core";
import { db } from "../../../../../lib/db";
import { chatSnapshot } from "../../../../../lib/chat";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const database = await db();
  const opportunityId = Number(id);
  if (!Number.isSafeInteger(opportunityId) || !getOpportunity(database, opportunityId)) return Response.json({ error: "Idea not found." }, { status: 404 });
  const thread = new URL(req.url).searchParams.get("thread");
  const chatId = thread === null ? undefined : Number(thread);
  if (chatId !== undefined && (!Number.isSafeInteger(chatId) || chatId <= 0)) return Response.json({ error: "Invalid conversation." }, { status: 400 });
  try { return Response.json(chatSnapshot(database, opportunityId, chatId), { headers: { "cache-control": "no-store" } }); }
  catch { return Response.json({ error: "Conversation not found." }, { status: 404 }); }
}
