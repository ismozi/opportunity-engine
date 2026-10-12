import { ChatOutputSchema, applyChatReply, redactValue } from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageModule } from "../types";

export const ideaChatStage: StageModule<{ answer: string }> = {
  stage: "idea_chat", promptName: "idea-chat", schema: ChatOutputSchema,
  policy: file => defaultPolicy("idea_chat", file),
  promptVars: ctx => ({ research: JSON.stringify(redactValue(ctx.job.payload?.research)),
    history: JSON.stringify(redactValue(ctx.job.payload?.history)), today: ctx.today }),
  apply: (tx, ctx, output, run) => applyChatReply(tx, Number(ctx.job.payload?.chatId), ctx.job.id, output.answer, run),
};
