import Link from "next/link";
import { Activity, ChevronRight } from "lucide-react";
import { listJobs, listOpportunities, type Job } from "@oe/core";
import { AutoRefresh, Elapsed, RelTime } from "../components/client";
import { EmptyState, JobStatus, PageHeader } from "../components/ui";
import { db } from "../../lib/db";
import { stageLabel } from "../../lib/meta";

export const metadata = { title: "Jobs" };

const active = (j: Job) => ["running", "queued", "paused", "blocked_no_harness"].includes(j.status);
const FILTERS = {
  all: { label: "All", match: () => true },
  active: { label: "Active", match: active },
  attention: { label: "Attention", match: (j: Job) => j.status === "failed" || j.status === "blocked_no_harness" },
  done: { label: "Done", match: (j: Job) => j.status === "done" },
} as const;
type FilterKey = keyof typeof FILTERS;

function JobList({ jobs, titles }: { jobs: Job[]; titles: Map<number, string> }) {
  return <ul className="job-list">
    {jobs.map((j) => <li key={j.id}>
      <Link href={`/jobs/${j.id}`} className="job-item" transitionTypes={["nav-forward"]}>
        <div className="job-summary">
          <div className="job-heading"><strong>{stageLabel(j.stage)}</strong><span className="job-id">#{j.id}</span></div>
          <p className="job-idea">{j.opportunityId ? titles.get(j.opportunityId) ?? `Idea #${j.opportunityId}` : j.stage === "scout" ? "New ideas" : j.stage === "test_connection" ? "Harness check" : "Workspace task"}</p>
          <div className="job-meta"><JobStatus status={j.status} /><span className="job-time">{j.status === "running" ? <Elapsed since={j.startedAt ?? j.updatedAt} /> : <RelTime iso={j.finishedAt ?? j.createdAt} />}</span></div>
        </div>
        <ChevronRight className="job-chevron" aria-hidden />
      </Link>
    </li>)}
  </ul>;
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { filter: raw } = await searchParams;
  const filter: FilterKey = raw && raw in FILTERS ? (raw as FilterKey) : "all";
  const database = await db();
  const all = listJobs(database, { limit: 300 });
  const titles = new Map(listOpportunities(database).map((o) => [o.id, o.title]));
  const jobs = all.filter(FILTERS[filter].match);
  const inProgress = jobs.filter(active);
  const recent = jobs.filter((j) => !active(j));
  const grouped = filter === "all" && inProgress.length > 0 && recent.length > 0;

  return <div className="page jobs-page">
    <AutoRefresh ms={3000} />
    <PageHeader title="Jobs" description="Running, finished, or waiting for you." />
    <nav className="job-filters" aria-label="Filter jobs">
      {(Object.keys(FILTERS) as FilterKey[]).map((k) => <Link key={k} href={k === "all" ? "/jobs" : `/jobs?filter=${k}`} aria-current={filter === k ? "page" : undefined} aria-label={k === "attention" ? `Needs attention (${all.filter(FILTERS[k].match).length})` : undefined}>
        {FILTERS[k].label}<span>{all.filter(FILTERS[k].match).length}</span>
      </Link>)}
    </nav>
    {jobs.length === 0 ? <div className="card"><EmptyState icon={Activity} title={filter === "all" ? "No jobs yet" : filter === "done" ? "No completed jobs yet" : "All clear"} action={filter === "all" ? <Link href="/pipeline" className="btn">Open Pipeline</Link> : <Link href="/jobs" className="btn">See all jobs</Link>}>
      {filter === "all" ? "Run Scout in Pipeline to find your first ideas." : filter === "attention" ? "No jobs need your attention." : filter === "active" ? "Nothing is running or queued right now." : "Completed jobs will appear here."}
    </EmptyState></div> : grouped ? <>
      <section aria-labelledby="jobs-in-progress"><h2 className="job-section-title" id="jobs-in-progress">In progress</h2><JobList jobs={inProgress} titles={titles} /></section>
      <section aria-labelledby="jobs-recent"><h2 className="job-section-title" id="jobs-recent">Recent</h2><JobList jobs={recent} titles={titles} /></section>
    </> : <JobList jobs={jobs} titles={titles} />}
  </div>;
}
