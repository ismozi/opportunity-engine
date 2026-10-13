import type { Metadata } from "next";
import Link from "next/link";
import { Clapperboard } from "lucide-react";
import { videoBacklog } from "@oe/stages";
import { listJobs } from "@oe/core";
import { likeVideoAction, makeBacklogVideosAction, setTasteAction } from "../actions";
import { ActionButton, AutoRefresh } from "../components/client";
import { EmptyState, PageHeader } from "../components/ui";
import { db } from "../../lib/db";
import { reelFeed } from "../../lib/reels";
import { defaultReelBucket, isReelBucket } from "../../lib/meta";
import { ReelFeed } from "./client";

export const metadata: Metadata = { title: "Reels" };

/** The pitch videos as a vertical feed, one per screen, swiped or scrolled. */
export default async function ReelsPage({ searchParams }: { searchParams: Promise<{ at?: string; show?: string }> }) {
  const database = await db();
  const reels = reelFeed(database);
  const making = listJobs(database, { statuses: ["queued", "running", "blocked_no_harness", "paused"] }).filter((j) => ["scout", "verify", "film_brief", "video", "video_edit", "pitch"].includes(j.stage));
  const { at, show } = await searchParams;
  if (reels.length === 0) {
    const unfilmed = videoBacklog(database).length;
    return (
      <div className="page">
        {making.length > 0 && <AutoRefresh ms={5000} />}
        <PageHeader title="Reels" description="Meet ideas through their films. Validate one to make its page and continue, or pass." />
        <div className="card">
          <EmptyState
            icon={Clapperboard}
            title="No videos yet"
            action={
              unfilmed > 0 ? (
                <ActionButton
                  action={makeBacklogVideosAction}
                  className="btn primary"
                  icon={<Clapperboard aria-hidden />}
                  confirm={{
                    title: `Make ${unfilmed} video${unfilmed === 1 ? "" : "s"}?`,
                    body: `${unfilmed} agent run${unfilmed === 1 ? "" : "s"} on your harnesses (uses quota; no web access), each rendered here. Nothing is posted anywhere.`,
                    confirmLabel: "Make them",
                  }}
                >
                  Make {unfilmed === 1 ? "its video" : `${unfilmed} videos`}
                </ActionButton>
              ) : (
                <Link href="/pipeline" className="btn">
                  {making.length ? "Watch the pipeline" : "Run Scout in the pipeline"}
                </Link>
              )
            }
          >
            {unfilmed > 0
              ? `${unfilmed} verified idea${unfilmed === 1 ? " has" : "s have"} no film yet. Each film plays here once it's rendered.`
              : making.length ? `${making.length} pipeline job${making.length === 1 ? " is" : "s are"} in progress. Films arrive here as they finish.` : "Run Scout. Researched ideas get films here for your review; their pages wait for your validation."}
          </EmptyState>
        </div>
      </div>
    );
  }
  // An explicit list wins; else the list of the linked reel (?at=); else new, falling back to validated.
  const linked = reels.find((r) => String(r.oppId) === at);
  const bucket = isReelBucket(show) ? show : linked?.bucket ?? defaultReelBucket(reels);
  return <>{making.length > 0 && <AutoRefresh ms={5000} />}<ReelFeed reels={reels} bucket={bucket} at={linked?.oppId} rate={setTasteAction} like={likeVideoAction} /></>;
}
