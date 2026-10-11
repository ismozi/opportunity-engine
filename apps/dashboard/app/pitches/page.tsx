import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Clapperboard, LoaderCircle } from "lucide-react";
import { currentPitches, ideaReview, listJobs, listOpportunities } from "@oe/core";
import { AutoRefresh, RelTime } from "../components/client";
import { EmptyState, PageHeader } from "../components/ui";
import { db } from "../../lib/db";
import { verdictChip } from "../../lib/first-look";

export const metadata: Metadata = { title: "Ideas" };

/** Research and progress, with decisions and film controls in Reels. */
export default async function IdeasPage() {
  const database = await db();
  const ideas = listOpportunities(database);
  const pitches = currentPitches(database);
  const writing = listJobs(database, { statuses: ["queued", "running", "blocked_no_harness", "paused"] }).filter((j) => j.stage === "pitch");
  return <div className="page">
    {writing.length > 0 && <AutoRefresh ms={5000} />}
    <PageHeader title="Ideas" description="Research and progress for every idea. Meet them and decide in Reels; validated ideas get their pages and concepts." actions={<Link href="/reels" className="btn primary"><Clapperboard aria-hidden /> Open Reels</Link>} />
    {!ideas.length ? <div className="card"><EmptyState icon={Clapperboard} title="No ideas yet" action={<Link href="/pipeline" className="btn">Open Pipeline</Link>}>Run Scout to find your first ideas.</EmptyState></div> : <ul className="idea-library">{ideas.map((opp) => {
      const review = ideaReview(database, opp.id);
      const pitch = pitches.get(opp.id);
      const job = writing.find((j) => j.opportunityId === opp.id);
      const chip = verdictChip(database, opp);
      return <li key={opp.id}><Link href={`/pitches/${opp.id}`} className="card idea-library-item" transitionTypes={["nav-forward"]}>
        <div><span className={`pill ${chip.tone === "muted" ? "plain" : chip.tone}`}>{review?.decision === "validated" ? "Validated" : review?.decision === "passed" ? "Passed" : chip.label}</span><h2>{(pitch?.landing as { product_name?: string } | undefined)?.product_name ?? opp.title}</h2><p className="small muted">{opp.oneLiner}</p><p className="xs faint">{job ? <><LoaderCircle className="spin" aria-hidden /> Making its page</> : pitch ? "Page ready" : review?.decision === "passed" ? "Passed · no page requested" : review?.decision === "validated" ? "Validated · page not ready" : opp.state === "KILLED" || opp.state === "PARKED" ? "No page requested" : opp.state === "DISCOVERED" ? "Waiting for Verify" : "Page waits for reel validation"} · <RelTime iso={review?.decidedAt ?? opp.createdAt} /></p></div><ArrowRight aria-hidden />
      </Link></li>;
    })}</ul>}
  </div>;
}
