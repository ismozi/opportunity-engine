import { readdirSync } from "node:fs";
import Link from "next/link";
import { desc, eq, promptsDir, schema } from "@oe/core";
import { HARNESS_SPECIFIC_TERMS, loadPrompt } from "@oe/stages";
import { savePrompt } from "../actions";
import { ActionForm } from "../components/client";
import { db } from "../../lib/db";
import { dateTime } from "../../lib/format";

export default async function PromptsPage({ searchParams }: { searchParams: Promise<{ name?: string; version?: string }> }) {
  const { name: selected = "scout", version } = await searchParams;
  const database = await db();
  const names = readdirSync(promptsDir())
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.replace(/\.md$/, ""))
    .sort();
  const current = names.includes(selected) ? loadPrompt(selected) : undefined;
  const versions = current
    ? database.select().from(schema.promptVersions).where(eq(schema.promptVersions.name, current.name)).orderBy(desc(schema.promptVersions.createdAt)).all()
    : [];
  const runsByVersion = new Map<string, number>();
  for (const r of database.select({ v: schema.runs.promptVersion }).from(schema.runs).all()) runsByVersion.set(r.v, (runsByVersion.get(r.v) ?? 0) + 1);
  const shown = version ? versions.find((v) => v.version === version) : undefined;
  const warnings = current ? HARNESS_SPECIFIC_TERMS.filter((t) => current.content.includes(t)) : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Prompts</h1>
          <div className="subtitle">
            Files in <code>prompts/</code>. A version is the content hash; every run records the version it used, and every version's text is kept.
            Prompts must stay harness-neutral and keep the output contract.
          </div>
        </div>
      </div>
      <nav className="tabs">
        {names.map((n) => (
          <Link key={n} href={`/prompts?name=${n}`} className={n === selected ? "active" : undefined}>
            {n}
          </Link>
        ))}
      </nav>
      {current && (
        <div className="grid-2" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(280px, 1fr)" }}>
          <div className="panel panel-body">
            <div className="row">
              <strong>Current version</strong> <code>{current.version}</code>
            </div>
            {warnings.length > 0 && <p className="form-error">Names a specific tool/harness: {warnings.join(", ")}. Prompts must be harness-neutral.</p>}
            <ActionForm key={current.version} action={savePrompt.bind(null, current.name)} submitLabel="Save new version">
              <textarea name="content" defaultValue={current.content} rows={32} spellCheck={false} />
            </ActionForm>
          </div>
          <div className="panel">
            <div className="panel-head">
              <h2>Versions</h2>
            </div>
            <div className="table-wrap">
              <table>
                <tbody>
                  {versions.length === 0 && (
                    <tr>
                      <td className="muted">Not used by any run yet.</td>
                    </tr>
                  )}
                  {versions.map((v) => (
                    <tr key={v.version}>
                      <td>
                        <Link href={`/prompts?name=${selected}&version=${v.version}`} className="mono small">
                          {v.version}
                        </Link>
                        {v.version === current.version && <span className="badge ok">current</span>}
                      </td>
                      <td className="small muted nowrap">{dateTime(v.createdAt)}</td>
                      <td className="num small">{runsByVersion.get(v.version) ?? 0} runs</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown && (
              <div className="panel-body">
                <h3>{shown.version}</h3>
                <pre className="small">{shown.content}</pre>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
