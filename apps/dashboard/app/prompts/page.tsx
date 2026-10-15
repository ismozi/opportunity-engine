import { readdirSync } from "node:fs";
import Link from "next/link";
import { FileText, X } from "lucide-react";
import { desc, eq, promptsDir, schema } from "@oe/core";
import { HARNESS_SPECIFIC_TERMS, loadPrompt } from "@oe/stages";
import { savePrompt } from "../actions";
import { RelTime } from "../components/client";
import { Card, EmptyState, PageHeader, Pill } from "../components/ui";
import { db } from "../../lib/db";
import { PromptEditor } from "./editor";

export const metadata = { title: "Prompts" };

const PURPOSE: Record<string, string> = {
  "idea-chat": "Answers questions about an idea using its saved research",
  scout: "Finds opportunities and checks their evidence and competition",
  verify: "Earlier independent review (retired)",
  concept: "Designs 1–3 products with a test plan",
  assets: "Writes the landing page and distribution kit",
  repair: "Fixes an output that failed validation",
  "test-connection": "A tiny prompt to check a harness works",
};

export default async function PromptsPage({ searchParams }: { searchParams: Promise<{ name?: string; version?: string }> }) {
  const { name: selected = "scout", version } = await searchParams;
  const database = await db();
  const names = readdirSync(promptsDir())
    .filter((f) => f.endsWith(".md") && (f !== "verify.md" || selected === "verify"))
    .map((f) => f.replace(/\.md$/, ""))
    .sort((a, b) => Object.keys(PURPOSE).indexOf(a) - Object.keys(PURPOSE).indexOf(b));
  const current = names.includes(selected) ? loadPrompt(selected) : undefined;
  const versions = current
    ? database.select().from(schema.promptVersions).where(eq(schema.promptVersions.name, current.name)).orderBy(desc(schema.promptVersions.createdAt)).all()
    : [];
  const runsByVersion = new Map<string, number>();
  for (const r of database.select({ v: schema.runs.promptVersion }).from(schema.runs).all()) runsByVersion.set(r.v, (runsByVersion.get(r.v) ?? 0) + 1);
  const shown = version ? versions.find((v) => v.version === version) : undefined;

  return (
    <div className="page">
      <PageHeader crumbs={[{ href: "/settings", label: "Settings" }]}
        title="Prompts"
        description="The instructions each stage gives an agent (files in prompts/). Saving creates a new version, named by its content hash; every run records the version it used, and old versions stay readable."
      />
      <div className="settings-layout wide-nav">
        <nav className="settings-nav" aria-label="Prompts">
          {names.map((n) => {
            const p = loadPrompt(n);
            return (
              <Link key={n} href={`/prompts?name=${n}`} className={n === selected ? "nav-item active" : "nav-item"} style={{ height: "auto", padding: "8px 10px", alignItems: "flex-start" }} aria-current={n === selected ? "page" : undefined}>
                <FileText size={15} aria-hidden style={{ marginTop: 2 }} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block" }}>{n}</span>
                  <span className="faint xs" style={{ display: "block", fontWeight: 400 }}>
                    {PURPOSE[n] ?? p.version}
                  </span>
                </span>
              </Link>
            );
          })}
        </nav>
        {!current ? (
          <div className="card">
            <EmptyState icon={FileText} title="Pick a prompt" />
          </div>
        ) : (
          <div className="stack-lg" style={{ minWidth: 0 }}>
            <Card title={current.name} hint={PURPOSE[current.name]} actions={<Pill tone="plain">current {current.version.split("@")[1] ?? current.version}</Pill>}>
              <PromptEditor key={current.version} name={current.name} content={current.content} save={savePrompt.bind(null, current.name)} terms={[...HARNESS_SPECIFIC_TERMS]} />
            </Card>
            <Card title="Versions" hint={versions.length ? `${versions.length} kept` : undefined} bodyClassName="">
              {versions.length === 0 ? (
                <EmptyState compact title="No runs have used this prompt yet" />
              ) : (
                <div className="table-wrap">
                  <table className="table hover">
                    <thead>
                      <tr>
                        <th>Version</th>
                        <th>Saved</th>
                        <th className="num">Runs</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {versions.map((v) => (
                        <tr key={v.version}>
                          <td>
                            <span className="mono small">{v.version}</span> {v.version === current.version && <Pill tone="good">current</Pill>}
                          </td>
                          <td className="faint">
                            <RelTime iso={v.createdAt} />
                          </td>
                          <td className="num">{runsByVersion.get(v.version) ?? 0}</td>
                          <td style={{ textAlign: "right" }}>
                            <Link href={`/prompts?name=${selected}&version=${encodeURIComponent(v.version)}#text`} className="btn xs">
                              Read
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            {shown && (
              <Card
                id="text"
                title={shown.version}
                hint="read-only"
                actions={
                  <Link href={`/prompts?name=${selected}`} className="btn ghost icon sm" aria-label="Close">
                    <X aria-hidden />
                  </Link>
                }
              >
                <pre className="code-block">{shown.content}</pre>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
