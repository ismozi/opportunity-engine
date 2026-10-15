import { Suspense } from "react";
import { inspirationCollection } from "@oe/core";
import { db } from "../../lib/db";
import { PageHeader } from "../components/ui";
import { InspirationLibrary } from "./client";

export const metadata = { title: "Inspiration" };

export default function InspirationPage() {
  return <div className="page inspiration-page">
    <PageHeader title="Inspiration" description="Collect the pictures, motion and sound you want to make more of." />
    <Suspense fallback={<p className="muted">Loading your references…</p>}><Library /></Suspense>
  </div>;
}
async function Library() {
  const database = await db();
  const items = inspirationCollection(database, "bookmarks");
  return <InspirationLibrary items={items} lastImport={items.map((i) => i.importedAt).sort().at(-1) ?? null} />;
}
