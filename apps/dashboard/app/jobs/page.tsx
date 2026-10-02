import Link from "next/link";
import { Activity, ChevronRight } from "lucide-react";
import { inArray, listJobs, listOpportunities, schema, type Job } from "@oe/core";
import { AutoRefresh, Elapsed, RelTime } from "../components/client";
import { EmptyState, JobStatus, PageHeader } from "../components/ui";
import { db } from "../../lib/db";
import { duration } from "../../lib/format";
import { stageLabel } from "../../lib/meta";

export const metadata = { title: "Jobs" };

const FILTERS = {
  all: { label: "All", match: () => true },
  active: { label: "Active", match: (j: Job) => ["running", "queued", "paused", "blocked_no_harness"].includes(j.status) },
  attention: { label: "Needs attention", match: (j: Job) => j.status === "failed" || j.status === "blocked_no_harness" },
  done: { label: "Done", match: (j: Job) => j.status === "done" },
} as const;
type FilterKey = keyof typeof FILTERS;

function note(j: Job): string {
  if (j.status === "blocked_no_harness") return j.blockedReason ?? "Waiting for a harness";
  if (j.status === "failed" || j.status === "cancelled") return j.lastError ?? "";
  if (j.status === "done") {
    const r = j.result ?? {};
    if (Array.isArray(r.created)) return `${r.created.length} candidates`;
    if (Array.isArray(r.conceptIds)) return `${r.conceptIds.length} concepts`;
    if (typeof r.url === "string") return r.url.replace(/^https?:\/\//, "");
    if (typeof r.bundleId === "number") return `landing page v${String(r.version ?? "")}`.trim();
  }
  return "";
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { filter: raw } = await searchParams;
  const filter: FilterKey = raw && raw in FILTERS ? (raw as FilterKey) : "all";
  const database = await db();
  const all = listJobs(database, { limit: 300 });
  const titles = new Map(listOpportunities(database).map((o) => [o.id, o.title]));
  const jobs = all.filter(FILTERS[filter].match);
  // The harness that ran (or is running) each job's latest attempt.
  const lastRun = new Map<number, { harness: string; model: string | null }>();
  if (jobs.length) {
    for (const r of database.select({ jobId: schema.runs.jobId, harness: schema.runs.harnessId, model: schema.runs.model }).from(schema.runs).where(inArray(schema.runs.jobId, jobs.map((j) => j.id))).orderBy(schema.runs.id).all()) {
      lastRun.set(r.jobId, { harness: r.harness, model: r.model });
    }
  }

  return (
    <div className="page">
      <AutoRefresh ms={3000} />
      <PageHeader
        title="Jobs"
        description="Every stage run is a job. A job can take several runs: it fails over to another harness on a quota error, or repairs once after invalid output."
        actions={
          <div className="segmented" role="group" aria-label="Filter">
            {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
              <Link key={k} href={k === "all" ? "/jobs" : `/jobs?filter=${k}`} aria-current={filter === k ? "page" : undefined}>
                {FILTERS[k].label}
                <span className="count">{all.filter(FILTERS[k].match).length}</span>
              </Link>
            ))}
          </div>
        }
      />
      <div className="card">
        {jobs.length === 0 ? (
          <EmptyState icon={Activity} title={filter === "all" ? "No jobs yet" : "Nothing here"}>
            {filter === "all" ? "Run scout from the sidebar to start the first one." : "No job matches this filter right now."}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table hover">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Job</th>
                  <th>Opportunity</th>
                  <th>Harness</th>
                  <th className="num">Runs</th>
                  <th className="num">Time</th>
                  <th>Started</th>
                  <th>Note</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <JobStatus status={j.status} />
                    </td>
                    <td className="nowrap">
                      <Link href={`/jobs/${j.id}`} className="row-link">
                        {stageLabel(j.stage)}
                      </Link>{" "}
                      <span className="id">#{j.id}</span>
                    </td>
                    <td style={{ maxWidth: 320 }}>
                      {j.opportunityId ? (
                        <Link href={`/opportunities/${j.opportunityId}`} className="link truncate" style={{ display: "block" }}>
                          {titles.get(j.opportunityId) ?? `#${j.opportunityId}`}
                        </Link>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                    <td className="nowrap">
                      {j.currentHarness ?? lastRun.get(j.id)?.harness ?? j.pinnedHarness ?? <span className="faint">—</span>}
                      {!j.currentHarness && lastRun.get(j.id)?.model && <span className="id"> {lastRun.get(j.id)!.model}</span>}
                    </td>
                    <td className="num">
                      {j.attempts}
                      {j.failures > 0 && <span className="faint"> · {j.failures} failed</span>}
                    </td>
                    <td className="num">
                      {j.status === "running" ? <Elapsed since={j.startedAt ?? j.updatedAt} /> : j.startedAt && j.finishedAt ? duration(Date.parse(j.finishedAt) - Date.parse(j.startedAt)) : "—"}
                    </td>
                    <td className="faint nowrap">
                      <RelTime iso={j.createdAt} />
                    </td>
                    <td className="small" style={{ maxWidth: 340, color: j.status === "failed" ? "var(--crit-text)" : j.status === "blocked_no_harness" ? "var(--warn-text)" : "var(--text-3)" }}>
                      <span className="truncate" style={{ display: "block" }} title={note(j)}>
                        {note(j)}
                      </span>
                    </td>
                    <td>
                      <Link href={`/jobs/${j.id}`} className="btn ghost icon xs" aria-label={`Open job ${j.id}`}>
                        <ChevronRight aria-hidden />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
