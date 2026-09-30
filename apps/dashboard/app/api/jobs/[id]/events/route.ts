import { getJob, listEvents, runsForJob } from "@oe/core";
import { db } from "../../../../../lib/db";
import { jobView, runView } from "../../../../../lib/views";

/**
 * Server-Sent Events: streams new log events for a job, plus its status and runs whenever they change.
 * Polls SQLite (the worker writes, this reads) — cheap, and survives worker restarts.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const jobId = Number(id);
  const database = await db();
  let after = Number(new URL(req.url).searchParams.get("after") ?? 0) || 0;
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let lastState = "";
      const send = (event: string, data: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const poll = () => {
        if (closed) return;
        try {
          const job = getJob(database, jobId);
          if (!job) {
            send("gone", { jobId });
            return;
          }
          for (let rows = listEvents(database, jobId, after, 500); rows.length; rows = listEvents(database, jobId, after, 500)) {
            after = rows.at(-1)!.id;
            send("events", rows.map((e) => ({ id: e.id, runId: e.runId, ts: e.ts, type: e.type, level: e.level, text: e.text })));
          }
          const state = JSON.stringify({ job: jobView(job), runs: runsForJob(database, jobId).map(runView) });
          if (state !== lastState) {
            lastState = state;
            controller.enqueue(encoder.encode(`event: state\ndata: ${state}\n\n`));
          }
        } catch (err) {
          send("error", { message: (err as Error).message });
        }
      };
      poll();
      timer = setInterval(poll, 700);
      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
