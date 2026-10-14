import { ClaudeCodeRunner } from "./adapters/claude-code";
import { CodexRunner } from "./adapters/codex";
import { FakeRunner, type FakeFault } from "./adapters/fake";
import { OpenCodeRunner } from "./adapters/opencode";
import type { AdapterKind, AgentRunner, Billing, ErrorPattern } from "./types";

/** Serializable harness configuration (stored in settings, editable in the dashboard). */
export interface HarnessDefinition {
  id: string;
  adapter: AdapterKind;
  label?: string;
  command?: string;
  model?: string;
  /** Reasoning level in the adapter's vocabulary (Claude Code --effort, Codex model_reasoning_effort, OpenCode variant). */
  effort?: string;
  /** Advisor model the agent may consult (Claude Code only; "off" turns it off). */
  advisor?: string;
  /** @deprecated M1 name for Codex's effort; read as a fallback. */
  reasoningEffort?: string;
  errorPatterns?: ErrorPattern[];
  /** Env var names the harness needs for its own authentication. */
  harnessEnv?: string[];
  extraArgs?: string[];
  /** Independent Claude subscription login and HTTP(S) proxy. Stores the env name, never the proxy URL. */
  claude?: { configDir: string; proxyEnv: string };
  opencode?: {
    /** Provider the harness uses (e.g. "opencode-go"): prefixes bare model ids, filters the model list. */
    provider?: string;
    /** Web search provider: exa | firecrawl | parallel | tavily | tinyfish | random. Default tinyfish (keyless). */
    websearch?: string;
  };
  fake?: {
    recordings: Record<string, string | string[]>;
    speed?: number;
    faults?: FakeFault[];
    enforcesPolicy?: boolean;
    billing?: Billing;
    model?: string;
  };
}

export interface RegistryContext {
  recordingsDir: string;
  parentEnv?: NodeJS.ProcessEnv;
}

/** The only place that knows concrete adapters. Stages receive runners from here via the engine. */
export function createRunner(def: HarnessDefinition, ctx: RegistryContext): AgentRunner {
  switch (def.adapter) {
    case "claude-code":
      return new ClaudeCodeRunner({
        id: def.id,
        command: def.command,
        model: def.model,
        effort: def.effort,
        advisor: def.advisor,
        errorPatterns: def.errorPatterns,
        harnessEnv: def.harnessEnv,
        extraArgs: def.extraArgs,
        parentEnv: ctx.parentEnv,
        profile: def.claude,
      });
    case "codex":
      return new CodexRunner({
        id: def.id,
        command: def.command,
        model: def.model,
        reasoningEffort: def.effort ?? def.reasoningEffort,
        errorPatterns: def.errorPatterns,
        harnessEnv: def.harnessEnv,
        extraArgs: def.extraArgs,
        parentEnv: ctx.parentEnv,
      });
    case "opencode":
      return new OpenCodeRunner({
        id: def.id,
        command: def.command,
        model: def.model,
        effort: def.effort,
        provider: def.opencode?.provider,
        websearch: def.opencode?.websearch,
        errorPatterns: def.errorPatterns,
        harnessEnv: def.harnessEnv,
        extraArgs: def.extraArgs,
        parentEnv: ctx.parentEnv,
      });
    case "fake":
      return new FakeRunner({
        id: def.id,
        recordingsDir: ctx.recordingsDir,
        recordings: def.fake?.recordings ?? {},
        speed: def.fake?.speed,
        faults: def.fake?.faults,
        enforcesPolicy: def.fake?.enforcesPolicy,
        billing: def.fake?.billing,
        model: def.fake?.model ?? def.model,
      });
    default: {
      const never: never = def.adapter;
      throw new Error(`unknown adapter ${String(never)}`);
    }
  }
}

/** Harness ids the dashboard knows about even before an adapter exists (SPEC 4.2: added in later milestones). */
export const PLANNED_HARNESSES: Record<string, string> = {
  "gemini-cli": "Gemini CLI adapter arrives in M4",
};
