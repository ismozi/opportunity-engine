import { Suspense } from "react";
import Loading from "../loading";
import { ChevronRight, RefreshCw } from "lucide-react";
import { ROUTABLE_STAGES, allHarnessStatuses, desc, eq, getSettings, schema } from "@oe/core";
import type { RateLimitInfo } from "@oe/runner";
import { clearHarnessCooldown, redetect, reorderHarnesses, saveHarnessModels, saveParallelism, saveStageRouting, setHarnessEnabled, testConnection } from "../actions";
import { ActionButton, AutoRefresh } from "../components/client";
import { PageHeader, Status } from "../components/ui";
import { db } from "../../lib/db";
import { CAPABILITY_ROWS, POLICY_STAGES, policyMatrix, runnersFor } from "../../lib/runners";
import { stageLabel } from "../../lib/meta";
import { HarnessList, type HarnessRow } from "./list";
import { ParallelSettings, StageRouting, type ParallelView, type StageRouteView } from "./routing";
import { HarnessPanels } from "./panels";

export const metadata = { title: "Harnesses" };

export default function HarnessesPage() {
  return <Suspense fallback={<Loading />}><HarnessesContent /></Suspense>;
}

async function HarnessesContent() {
  const database = await db();
  const s = getSettings(database);
  const statuses = allHarnessStatuses(database, s);
  const runners = runnersFor(s);
  const policies = policyMatrix(runners);

  const modelOptions = Object.fromEntries(
    await Promise.all(
      [...runners.entries()].map(async ([id, r]) => [id, await r.modelOptions().catch(() => ({ models: [], efforts: [], allowCustom: true, source: "unavailable" }))] as const),
    ),
  );

  const rows: HarnessRow[] = statuses.map((h) => {
    const rl = h.rateLimit as RateLimitInfo | undefined;
    const lastTest = database.select().from(schema.jobs).where(eq(schema.jobs.pinnedHarness, h.id)).orderBy(desc(schema.jobs.id)).get();
    return {
      id: h.id,
      label: h.label,
      adapter: h.settings?.definition.adapter ?? null,
      status: h.status,
      until: h.until ?? null,
      reason: h.reason ?? null,
      version: h.version ?? null,
      billing: h.billing,
      detail: h.detail ?? null,
      enabled: h.settings?.enabled ?? false,
      configured: !!h.settings,
      busy: h.busy,
      usage: h.usage,
      caps: h.settings?.caps ?? null,
      windows: Object.entries(rl?.windows ?? {}).map(([name, w]) => ({ name, utilization: w.utilization, resetsAt: w.resetsAt })),
      rateStatus: rl?.status ?? null,
      lastTest: lastTest ? { jobId: lastTest.id, status: lastTest.status, at: lastTest.createdAt } : null,
      ranked: s.harnessPriority.includes(h.id),
      models: modelOptions[h.id]
        ? {
            options: modelOptions[h.id]!,
            current: { model: h.settings?.definition.model, effort: h.settings?.definition.effort ?? h.settings?.definition.reasoningEffort, advisor: h.settings?.definition.advisor },
            stages: Object.fromEntries(Object.entries(h.settings?.stageModels ?? {}).map(([k, v]) => [k, { model: v.model, effort: v.effort, advisor: v.advisor }])),
          }
        : null,
    };
  });
  const adapters = [...runners.entries()];
  const configured = Object.entries(s.harnesses).map(([id, h]) => ({ id, label: h.definition.label ?? id, ranked: s.harnessPriority.includes(id), limit: h.concurrency ?? null }));
  const parallel: ParallelView = {
    concurrency: s.worker.concurrency,
    perHarness: s.worker.perHarnessConcurrency,
    harnesses: configured.map(({ id, label, limit }) => ({ id, label, limit })),
  };
  const routes: StageRouteView[] = ROUTABLE_STAGES.map((stage) => {
    const o = s.stageOverrides[stage];
    return {
      stage,
      label: stageLabel(stage),
      harness: o?.harness && s.harnesses[o.harness] ? o.harness : "",
      fallback: o?.fallback ?? false,
    };
  });

  return (
    <div className="page harness-page">
      <AutoRefresh ms={5000} />
      <PageHeader
        title="Harnesses"
        description="Your agents, their quota and the work they run."
        actions={
          <ActionButton action={redetect} icon={<RefreshCw aria-hidden />} title="Re-run the version and login checks for every harness" success="Checked every harness">
            Re-check all
          </ActionButton>
        }
      />

      <div className="harness-overview" aria-label="Harness overview">
        <span><strong>{rows.filter((r) => r.ranked && r.status === "available").length}</strong> ready</span>
        <span><strong>{rows.reduce((n, r) => n + r.busy, 0)}</strong> running</span>
        <span><strong>{rows.filter((r) => r.enabled && r.status !== "available").length}</strong> need attention</span>
      </div>
      <HarnessPanels
        connections={
          <HarnessList
            rows={rows}
            reorder={reorderHarnesses}
            setEnabled={setHarnessEnabled}
            testConnection={testConnection}
            clearCooldown={clearHarnessCooldown}
            saveModels={saveHarnessModels}
          />
        }
        parallel={<ParallelSettings initial={parallel} save={saveParallelism} />}
        routing={<StageRouting initial={routes} harnesses={configured.map(({ id, label, ranked }) => ({ id, label, ranked }))} save={saveStageRouting} />}
        permissions={<div className="stack">
          <p className="hint">Partial enforcement uses an isolated workdir without credentials. Build and Deploy refuse partial enforcement.</p>
          {adapters.map(([id, runner]) => <details className="card permission-card" key={id}>
            <summary><ChevronRight aria-hidden /><strong>{s.harnesses[id]?.definition.label ?? id}</strong><span className="faint">Capabilities & permissions</span></summary>
            <div className="card-body stack">
              <h3>Capabilities</h3>
              <dl className="permission-list">{CAPABILITY_ROWS.map(([key, label]) => <div key={key}><dt>{label}</dt><dd><Status tone={runner.capabilities()[key] ? "good" : "muted"}>{runner.capabilities()[key] ? "Yes" : "No"}</Status></dd></div>)}</dl>
              <h3>Stage permissions</h3>
              <dl className="permission-list">{POLICY_STAGES.map((stage) => {
                const policy = policies[id]?.[stage];
                const refused = stage === "build" || stage === "deploy";
                return <div key={stage}><dt>{stageLabel(stage)}</dt><dd><Status tone={policy?.enforced ? "good" : refused ? "crit" : "warn"}>{policy?.enforced ? "Enforced" : refused ? "Refused" : "Partial"}</Status>{!policy?.enforced && <p className="faint xs">{policy?.gaps.join("; ")}</p>}</dd></div>;
              })}</dl>
            </div>
          </details>)}
        </div>}
      />
    </div>
  );
}
