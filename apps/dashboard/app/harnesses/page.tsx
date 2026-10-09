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

export const metadata = { title: "Harnesses" };

export default async function HarnessesPage() {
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
      ...(stage === "verify" ? { crossCheck: o?.preferDifferentFromStage === "scout" } : {}),
    };
  });

  return (
    <div className="page">
      <AutoRefresh ms={5000} />
      <PageHeader
        title="Harnesses"
        description="The coding-agent CLIs that run each stage. Jobs use the first available one in this order, unless you chose a harness for the stage below; on a quota, rate-limit or login error it cools down and the job restarts on the next. Verify prefers a different one than Scout used."
        actions={
          <ActionButton action={redetect} icon={<RefreshCw aria-hidden />} title="Re-run the version and login checks for every harness" success="Checked every harness">
            Re-check all
          </ActionButton>
        }
      />

      <HarnessList
        rows={rows}
        reorder={reorderHarnesses}
        setEnabled={setHarnessEnabled}
        testConnection={testConnection}
        clearCooldown={clearHarnessCooldown}
        saveModels={saveHarnessModels}
      />

      <div className="stack" style={{ marginTop: 16 }}>
        <ParallelSettings initial={parallel} save={saveParallelism} />
        <StageRouting initial={routes} harnesses={configured.map(({ id, label, ranked }) => ({ id, label, ranked }))} save={saveStageRouting} />
      </div>

      <details className="archive">
        <summary>
          <ChevronRight size={16} aria-hidden />
          Capabilities and permissions
          <span className="faint">how each harness enforces each stage's permission policy</span>
        </summary>
        <div className="stack" style={{ marginTop: 16 }}>
          <div className="card">
            <div className="card-head">
              <h3>What each adapter can do</h3>
            </div>
            <div className="table-wrap">
              <table className="table matrix">
                <thead>
                  <tr>
                    <th>Capability</th>
                    {adapters.map(([id]) => (
                      <th key={id}>{id}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {CAPABILITY_ROWS.map(([key, label]) => (
                    <tr key={key}>
                      <td>{label}</td>
                      {adapters.map(([id, r]) => (
                        <td key={id}>{r.capabilities()[key] ? <Status tone="good">Yes</Status> : <span className="faint">—</span>}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card">
            <div className="card-head">
              <h3>Policy enforcement by stage</h3>
              <span className="hint">Partial enforcement means an isolated workdir with no credentials; Build and Deploy refuse it (guardrail 9).</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Stage</th>
                    {adapters.map(([id]) => (
                      <th key={id}>{id}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {POLICY_STAGES.map((stage) => (
                    <tr key={stage}>
                      <td style={{ textTransform: "capitalize", fontWeight: 500 }}>{stage}</td>
                      {adapters.map(([id]) => {
                        const p = policies[id]?.[stage];
                        const refused = stage === "build" || stage === "deploy";
                        return (
                          <td key={id} className="top">
                            {p?.enforced ? (
                              <Status tone="good">Enforced</Status>
                            ) : (
                              <>
                                <Status tone={refused ? "crit" : "warn"}>{refused ? "Refused" : "Partial"}</Status>
                                <div className="faint xs" style={{ marginTop: 4, maxWidth: 360 }}>
                                  {p?.gaps.join("; ")}
                                </div>
                              </>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
