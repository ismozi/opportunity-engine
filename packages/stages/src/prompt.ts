import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { nowIso, promptsDir, schema, type Tx } from "@oe/core";
import type { PermissionPolicy } from "@oe/runner";

export interface PromptTemplate {
  name: string;
  content: string;
  sha: string;
  /** "<name>@<sha12>" — recorded on every run. Editing the file makes a new version. */
  version: string;
}

export function loadPrompt(name: string, dir: string = promptsDir()): PromptTemplate {
  const content = readFileSync(path.join(dir, `${name}.md`), "utf8");
  const sha = createHash("sha256").update(content).digest("hex").slice(0, 12);
  return { name, content, sha, version: `${name}@${sha}` };
}

/** Keeps the exact text of every prompt version that was ever used. */
export function snapshotPrompt(db: Tx, t: PromptTemplate): void {
  db.insert(schema.promptVersions)
    .values({ version: t.version, name: t.name, sha: t.sha, content: t.content, createdAt: nowIso() })
    .onConflictDoNothing()
    .run();
}

/** Replaces `{name}` placeholders with known values only; anything else (JSON braces, etc.) is left as is. */
export function renderPrompt(content: string, vars: Record<string, string>): string {
  return content.replace(/\{([a-z_]+)\}/g, (m, key: string) => (Object.hasOwn(vars, key) ? vars[key]! : m));
}

/** Words that would tie a prompt to one harness (SPEC 4.4). Tested against every file in prompts/. */
export const HARNESS_SPECIFIC_TERMS = [
  "WebSearch",
  "WebFetch",
  "Bash",
  "apply_patch",
  "web_search",
  "shell_tool",
  "Claude",
  "Codex",
  "Gemini",
  "OpenCode",
  "slash command",
  "/login",
  "MCP",
];

/** Default neutral policies per stage (SPEC 4.3). Build/Deploy are defined now so the refusal rule is testable. */
export function defaultPolicy(stage: string, outputFile = "output.json"): PermissionPolicy {
  switch (stage) {
    case "scout":
    case "verify":
      return { web: "search_and_fetch", shell: false, writePaths: [outputFile], network: "web_only", credentials: [] };
    case "concept":
    case "assets":
      // "No web, or fetch only for thread URLs; write inside the workdir" — we allow only the output file.
      return { web: "fetch_only", shell: false, writePaths: [outputFile], network: "web_only", credentials: [] };
    case "build":
      return { web: "none", shell: true, writePaths: ["products/*/**"], network: "full", credentials: [] };
    case "deploy":
      return {
        web: "none",
        shell: true,
        writePaths: [],
        network: "full",
        credentials: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"],
        allowedCommands: ["pnpm deploy"],
      };
    default:
      return { web: "none", shell: false, writePaths: [outputFile], network: "none", credentials: [] };
  }
}

/** Stages that must refuse to run on an adapter that cannot enforce their policy (guardrail 9). */
export const STRICT_POLICY_STAGES = new Set(["build", "deploy"]);
