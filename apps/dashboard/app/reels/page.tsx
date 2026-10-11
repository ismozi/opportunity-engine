import type { Metadata } from "next";
import Link from "next/link";
import { Clapperboard } from "lucide-react";
import { videoBacklog } from "@oe/stages";
import { likeVideoAction, makeBacklogVideosAction, setTasteAction } from "../actions";
import { ActionButton } from "../components/client";
import { EmptyState, PageHeader } from "../components/ui";
import { db } from "../../lib/db";
import { reelFeed } from "../../lib/reels";
import { ReelFeed } from "./client";

export const metadata: Metadata = { title: "Reels" };

/** The pitch videos as a vertical feed, one per screen, swiped or scrolled. */
export default async function ReelsPage({ searchParams }: { searchParams: Promise<{ at?: string }> }) {
  const database = await db();
  const reels = reelFeed(database);
  const { at } = await searchParams;
  if (reels.length === 0) {
    const unfilmed = videoBacklog(database).length;
    return (
      <div className="page">
        <PageHeader title="Reels" description="Every pitch's video as a vertical feed. Swipe through them; open one to decide." />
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
                <Link href="/pitches" className="btn">
                  Open Pitches
                </Link>
              )
            }
          >
            {unfilmed > 0
              ? `${unfilmed} pitch${unfilmed === 1 ? " has" : "es have"} no video yet. Each video plays here once it's rendered.`
              : "Each idea Verify judges gets a pitch page and a short video; the videos play here."}
          </EmptyState>
        </div>
      </div>
    );
  }
  const start = Math.max(0, reels.findIndex((r) => String(r.oppId) === at));
  return <ReelFeed reels={reels} start={start} rate={setTasteAction} like={likeVideoAction} />;
}
