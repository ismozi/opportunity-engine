import { allHarnessStatuses, desc, eq, getSettings, schema } from "@oe/core";
import type { RateLimitInfo } from "@oe/runner";
import { clearHarnessCooldown, redetect, reorderHarnesses, saveHarnessModels, setHarnessEnabled, testConnection } from "../actions";
import { ActionButton, AutoRefresh } from "../components/client";
import { db } from "../../lib/db";
import { CAPABILITY_ROWS, POLICY_STAGES, policyMatrix, runnersFor } from "../../lib/runners";
import { HarnessList, type HarnessRow } from "./list";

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
    const lastTest = database
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.pinnedHarness, h.id))
      .orderBy(desc(schema.jobs.id))
      .get();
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
            current: { model: h.settings?.definition.model, effort: h.settings?.definition.effort ?? h.settings?.definition.reasoningEffort },
            stages: Object.fromEntries(Object.entries(h.settings?.stageModels ?? {}).map(([k, v]) => [k, { model: v.model, effort: v.effort }])),
          }
        : null,
    };
  });
  const adapters = [...runners.entries()];

  return (
    <>
      <AutoRefresh ms={4000} />
      <div className="page-head">
        <div>
          <h1>Harnesses</h1>
          <div className="subtitle">
            Priority order (drag to reorder). Jobs use the first available harness; Verify prefers one other than Scout's. On a quota, rate-limit or
            auth error the harness cools down and the job restarts on the next one.
          </div>
        </div>
        <ActionButton action={redetect} title="Re-run version and login checks for every harness">
          Re-detect
        </ActionButton>
      </div>

      <HarnessList
        rows={rows}
        reorder={reorderHarnesses}
        setEnabled={setHarnessEnabled}
        testConnection={testConnection}
        clearCooldown={clearHarnessCooldown}
        saveModels={saveHarnessModels}
      />

      <h2>Capability matrix</h2>
      <div className="panel table-wrap">
        <table>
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
                  <td key={id}>{r.capabilities()[key] ? <span className="check">✓</span> : <span className="faint">—</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Policy enforcement by stage</h2>
      <p className="muted small">
        Each stage declares a neutral permission policy; adapters map it to their own flags. When an adapter can only enforce part of it, the run uses an
        isolated workdir with no credentials, and Build and Deploy refuse to run on it (guardrail 9).
      </p>
      <div className="panel table-wrap">
        <table>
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
                <td>{stage}</td>
                {adapters.map(([id]) => {
                  const p = policies[id]?.[stage];
                  return (
                    <td key={id} className="small">
                      {p?.enforced ? (
                        <span className="badge ok">enforced</span>
                      ) : (
                        <>
                          <span className={`badge ${stage === "build" || stage === "deploy" ? "bad" : "warn"}`}>
                            {stage === "build" || stage === "deploy" ? "refused" : "partial"}
                          </span>
                          <div className="muted">{p?.gaps.join("; ")}</div>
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
    </>
  );
}
