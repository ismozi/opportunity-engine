/**
 * pnpm fixtures:capture <runId> [kind]
 * Promotes a real harness error (stored redacted on the run) to a classifier test fixture in
 * packages/runner/test/fixtures/errors.json. `pnpm test` then checks that the adapter's regexes classify it.
 * Pass `kind` to record what it should have been, when the current classification was wrong.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dbPath, eq, loadRootEnv, openDb, repoRoot, schema } from "@oe/core";

loadRootEnv();
const [runIdArg, kindArg] = process.argv.slice(2);
const kinds = ["quota", "rate_limit", "auth", "timeout", "crash", "unknown"];
if (!runIdArg || (kindArg && !kinds.includes(kindArg))) {
  console.error(`usage: pnpm fixtures:capture <runId> [${kinds.join("|")}]`);
  process.exit(1);
}
const db = openDb(dbPath());
const run = db.select().from(schema.runs).where(eq(schema.runs.id, Number(runIdArg))).get();
if (!run?.errorRaw) {
  console.error(`run ${runIdArg} has no stored error output`);
  process.exit(1);
}
const file = path.join(repoRoot(), "packages/runner/test/fixtures/errors.json");
const fixtures = JSON.parse(readFileSync(file, "utf8")) as Array<Record<string, string>>;
const text = run.errorRaw.split("\n").find((l) => l.trim())?.trim() ?? run.errorRaw;
if (fixtures.some((f) => f.text === text)) {
  console.log("already captured");
  process.exit(0);
}
fixtures.push({
  adapter: run.adapter,
  kind: kindArg ?? run.errorKind ?? "unknown",
  source: `captured from run #${run.id}: ${run.harnessId} ${run.harnessVersion ?? ""} on ${run.startedAt.slice(0, 10)}`,
  text,
});
writeFileSync(file, `${JSON.stringify(fixtures, null, 2)}\n`);
console.log(`added to ${path.relative(process.cwd(), file)}: [${kindArg ?? run.errorKind}] ${text.slice(0, 120)}`);
