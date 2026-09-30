import Link from "next/link";
import { listJobs } from "@oe/core";
import { AutoRefresh } from "../components/client";
import { JobStatusBadge } from "../components/server";
import { db } from "../../lib/db";
import { ago } from "../../lib/format";

export default async function JobsPage() {
  const database = await db();
  const jobs = listJobs(database, { limit: 200 });
  return (
    <>
      <AutoRefresh ms={3000} />
      <div className="page-head">
        <div>
          <h1>Jobs</h1>
          <div className="subtitle">Every stage run is a job; each job may take several runs (failover, repair).</div>
        </div>
      </div>
      <div className="panel table-wrap">
        <table>
          <thead>
            <tr>
              <th>Job</th>
              <th>Stage</th>
              <th>Status</th>
              <th>Harness</th>
              <th>Opportunity</th>
              <th className="num">Attempts</th>
              <th>Created</th>
              <th>Last error / waiting on</th>
            </tr>
          </thead>
          <tbody>
            {jobs.length === 0 && (
              <tr>
                <td colSpan={8} className="muted">
                  No jobs yet. Click “Run scout”.
                </td>
              </tr>
            )}
            {jobs.map((j) => (
              <tr key={j.id}>
                <td>
                  <Link href={`/jobs/${j.id}`}>#{j.id}</Link>
                </td>
                <td>{j.stage.replace(/_/g, " ")}</td>
                <td>
                  <JobStatusBadge status={j.status} />
                </td>
                <td className="muted">{j.currentHarness ?? j.pinnedHarness ?? "—"}</td>
                <td>{j.opportunityId ? <Link href={`/opportunities/${j.opportunityId}`}>#{j.opportunityId}</Link> : "—"}</td>
                <td className="num">
                  {j.attempts}
                  {j.failures > 0 && <span className="faint"> ({j.failures} failed)</span>}
                </td>
                <td className="muted nowrap">{ago(j.createdAt)}</td>
                <td className="small muted">{j.status === "blocked_no_harness" ? j.blockedReason : j.status === "done" ? "" : j.lastError}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
