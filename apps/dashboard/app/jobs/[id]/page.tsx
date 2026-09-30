import { notFound } from "next/navigation";
import { getJob, listEvents, runsForJob } from "@oe/core";
import { cancel, retry, setHarnessEnabled } from "../../actions";
import { db } from "../../../lib/db";
import { jobView, runView } from "../../../lib/views";
import { JobLive } from "./live";

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const jobId = Number(id);
  const database = await db();
  const job = Number.isInteger(jobId) ? getJob(database, jobId) : undefined;
  if (!job) notFound();
  const events = listEvents(database, jobId, 0, 5_000).map((e) => ({ id: e.id, runId: e.runId, ts: e.ts, type: e.type, level: e.level, text: e.text }));

  async function disableHarness(harnessId: string) {
    "use server";
    await setHarnessEnabled(harnessId, false);
  }
  async function retryThis() {
    "use server";
    await retry(jobId);
  }
  async function cancelThis() {
    "use server";
    await cancel(jobId);
  }

  return (
    <JobLive
      jobId={jobId}
      initialJob={jobView(job)}
      initialRuns={runsForJob(database, jobId).map(runView)}
      initialEvents={events}
      disableHarness={disableHarness}
      retry={retryThis}
      cancel={cancelThis}
    />
  );
}
