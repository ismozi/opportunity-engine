import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getJob, getOpportunity, listEvents, listOpportunities, runsForJob } from "@oe/core";
import { cancel, retry, setHarnessEnabled } from "../../actions";
import { db } from "../../../lib/db";
import { stageLabel } from "../../../lib/meta";
import { jobView, runView } from "../../../lib/views";
import { JobLive } from "./live";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const job = getJob(await db(), Number(id));
  return { title: job ? `${stageLabel(job.stage)} · job #${job.id}` : "Job" };
}

export default async function JobPage({ params }: Params) {
  const { id } = await params;
  const jobId = Number(id);
  const database = await db();
  const job = Number.isInteger(jobId) ? getJob(database, jobId) : undefined;
  if (!job) notFound();
  const events = listEvents(database, jobId, 0, 5_000).map((e) => ({ id: e.id, runId: e.runId, ts: e.ts, type: e.type, level: e.level, text: e.text }));
  const opp = job.opportunityId ? getOpportunity(database, job.opportunityId) : undefined;
  // Scout results: show where each candidate is now, not where it was when Scout created it.
  const states = new Map(listOpportunities(database).map((o) => [o.id, o.state]));
  const created = Array.isArray(job.result?.created)
    ? (job.result!.created as Array<{ id: number; title: string; state: string; reason?: string }>).map((c) => ({ ...c, state: states.get(c.id) ?? c.state }))
    : [];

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
    <>
    {job.stage === "idea_chat" && <div className="page" style={{ paddingBottom: 0 }}><Link className="btn" href={`/opportunities/${job.opportunityId}/chat?thread=${job.payload?.chatId}`}>Return to idea chat</Link></div>}
    <JobLive
      jobId={jobId}
      initialJob={jobView(job)}
      initialRuns={runsForJob(database, jobId).map(runView)}
      initialEvents={events}
      opportunity={opp ? { id: opp.id, title: opp.title } : null}
      created={created}
      disableHarness={disableHarness}
      retry={retryThis}
      cancel={cancelThis}
    />
    </>
  );
}
