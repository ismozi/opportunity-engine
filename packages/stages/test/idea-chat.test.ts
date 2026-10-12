import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { applyChatReply, chatMessages, chatResearch, chatsFor, configureRedaction, getJob, getSettings, openTestDb, recordDetect, recordingsDir, retryChatReply, schema, seedOpportunity, sendChatMessage, setCooldown, setSetting, stopChatReply, updateHarnessSettings, eq } from "@oe/core";
import { applyDemoSettings } from "../src/demo";
import { Scheduler } from "../src/scheduler";
import { selectHarness } from "../src/select";
import { createRunner } from "@oe/runner";
import { ideaChatStage } from "../src/stages/idea-chat";
import { retryJob } from "../src/actions";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); configureRedaction(); vi.unstubAllEnvs(); });
function setup() {
  const db = openTestDb(); applyDemoSettings(db, 0);
  const opportunityId = seedOpportunity(db).opportunity.id;
  const runners = new Map(Object.entries(getSettings(db).harnesses).map(([id, h]) => [id, createRunner({ ...h.definition, id }, { recordingsDir: recordingsDir() })]));
  const dir = mkdtempSync(path.join(os.tmpdir(), "oe-chat-test-")); dirs.push(dir);
  const scheduler = new Scheduler({ db, runners, runsDir: dir, workerId: "chat-test" });
  const question = (chatId?: number, model = "fake-model-a") => ({ opportunityId, chatId, requestId: randomUUID(), content: "What does the evidence prove?", choice: { harness: "fake", model } });
  return { db, opportunityId, runners, scheduler, question };
}
describe("private idea conversations", () => {
  it("saves full conversations across model changes, runs on the selected agent, logs usage and makes no pipeline decisions", async () => {
    const { db, opportunityId, scheduler, question } = setup();
    const before = db.select().from(schema.transitions).all();
    const input = question();
    const first = sendChatMessage(db, input);
    expect(sendChatMessage(db, input)).toEqual(first);
    expect(chatsFor(db, opportunityId)).toHaveLength(1);
    expect(() => sendChatMessage(db, question(first.chatId))).toThrow("current reply");
    await scheduler.detectAll(); await scheduler.runUntilIdle();
    expect(chatMessages(db, first.chatId).map(m => m.role)).toEqual(["user", "assistant"]);
    updateHarnessSettings(db, "fake", { stageModels: { idea_chat: { model: "fake-model-a", effort: "high", advisor: "incompatible-advisor" } } });
    const second = sendChatMessage(db, question(first.chatId, "fake-model-b"));
    expect(getJob(db, second.jobId)?.payload?.history).toHaveLength(3);
    await scheduler.runUntilIdle();
    expect(chatMessages(db, first.chatId).at(-1)?.model).toBe("fake-model-b");
    const runs = db.select().from(schema.runs).where(eq(schema.runs.jobId, second.jobId)).all();
    expect(runs[0]?.model).toBe("fake-model-b"); expect(runs[0]?.effort).toBeNull(); expect(runs[0]?.inputTokens).toBeGreaterThan(0);
    expect(db.select().from(schema.transitions).all()).toEqual(before);
    expect(db.select().from(schema.approvals).all()).toHaveLength(0);
    const ctx = { db, job: getJob(db, second.jobId)!, settings: getSettings(db), now: new Date(), today: "2026-10-12" };
    expect(ideaChatStage.policy("output.json")).toEqual({ web: "none", network: "none", shell: false, writePaths: ["output.json"], credentials: [] });
    expect(ideaChatStage.promptVars(ctx).history).toContain("What does the evidence prove?");
  });
  it("honors disabled agents, cooldowns, budget caps, kill switch and exact model selection", async () => {
    const { db, scheduler, question, runners } = setup(); await scheduler.detectAll();
    const first = sendChatMessage(db, question());
    setCooldown(db, "fake", new Date(Date.now() + 60000).toISOString(), "quota", "quota");
    expect(selectHarness(db, getSettings(db), getJob(db, first.jobId)!, { runners }).kind).toBe("blocked");
    updateHarnessSettings(db, "fake", { enabled: false });
    expect(selectHarness(db, getSettings(db), getJob(db, first.jobId)!, { runners }).kind).toBe("blocked");
    expect(() => sendChatMessage(db, question())).toThrow("enabled");
    setSetting(db, "killSwitch", { engaged: true, reason: "test", at: new Date().toISOString() });
    expect(() => sendChatMessage(db, question())).toThrow("paused");
    updateHarnessSettings(db, "fake", { enabled: true, caps: { tokensPerDay: 1 } });
    db.insert(schema.runs).values({ jobId: 999, stage: "idea_chat", attempt: 1, harnessId: "fake", adapter: "fake", promptVersion: "test", workdir: "/tmp", outputPath: "/tmp/output.json", status: "ok", inputTokens: 2, startedAt: new Date().toISOString() }).run();
    recordDetect(db, "fake", { installed: true, authenticated: true });
    expect(selectHarness(db, getSettings(db), getJob(db, first.jobId)!, { runners }).kind).toBe("blocked");
  });
  it("rejects foreign chats and invalid input; redacts persisted questions and context; excludes visitor records", () => {
    const { db, question, opportunityId } = setup();
    configureRedaction([], { TEST_API_KEY: "secret-value-long-enough-12345" });
    const first = sendChatMessage(db, { ...question(), content: "key secret-value-long-enough-12345" });
    expect(chatMessages(db, first.chatId)[0]?.content).not.toContain("secret-value-long-enough");
    expect(() => sendChatMessage(db, { ...question(first.chatId), opportunityId: opportunityId + 1000 })).toThrow();
    expect(() => sendChatMessage(db, { ...question(), content: "   " })).toThrow();
    const research = chatResearch(db, opportunityId);
    expect(Object.keys(research)).not.toContain("signups"); expect(Object.keys(research)).not.toContain("settings");
    expect(() => sendChatMessage(db, { ...question(), choice: { harness: "missing" } })).toThrow("enabled");
  });
  it("stop and retry discard old replies; retries use a new job and apply only once", async () => {
    const { db, question, scheduler } = setup();
    const first = sendChatMessage(db, question()); stopChatReply(db, first.chatId, first.jobId);
    expect(getJob(db, first.jobId)?.status).toBe("cancelled");
    const replacement = retryChatReply(db, first.chatId, first.jobId);
    expect(replacement.id).not.toBe(first.jobId);
    expect(applyChatReply(db, first.chatId, first.jobId, "stale", { harnessId: "fake", model: "fake-model-a" })).toEqual({ discarded: true });
    expect(() => retryJob(db, first.jobId)).toThrow("idea chat");
    await scheduler.detectAll(); await scheduler.runUntilIdle();
    applyChatReply(db, first.chatId, replacement.id, "duplicate", { harnessId: "fake", model: "fake-model-a" });
    expect(chatMessages(db, first.chatId)).toHaveLength(2);
    expect(() => retryChatReply(db, first.chatId, first.jobId)).toThrow("latest");
  });
  it("demo chat refuses real agents even when default harnesses exist in merged settings", () => {
    const { db, question } = setup(); vi.stubEnv("OE_DEMO", "1");
    expect(() => sendChatMessage(db, { ...question(), choice: { harness: "claude-code" } })).toThrow("fake agents only");
    expect(sendChatMessage(db, question()).chatId).toBeGreaterThan(0);
  });
  it("a stopped running agent is aborted and cannot overwrite its cancellation", async () => {
    const { db, question, scheduler } = setup(); await scheduler.detectAll();
    const first = sendChatMessage(db, question()); scheduler.tick(); stopChatReply(db, first.chatId, first.jobId); scheduler.tick(); await scheduler.drain();
    expect(getJob(db, first.jobId)?.status).toBe("cancelled");
    expect(chatMessages(db, first.chatId)).toHaveLength(1);
  });
});
