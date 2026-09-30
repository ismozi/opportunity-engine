import {
  TestConnectionOutputSchema,
  clearCooldown,
  schema,
  nowIso,
  eq,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageModule } from "../types";

/** "Test connection" button: a tiny prompt that only writes {"ok": true}. Pinned to one harness. */
export const testConnectionStage: StageModule<{ ok: true }> = {
  stage: "test_connection",
  promptName: "test-connection",
  schema: TestConnectionOutputSchema,
  policy: (outputFile) => defaultPolicy("test_connection", outputFile),
  promptVars: () => ({}),
  apply(tx, _ctx, _output, run) {
    // A successful round trip proves the harness is installed, authenticated and not rate limited.
    clearCooldown(tx, run.harnessId);
    tx.update(schema.harnessState).set({ authenticated: true, updatedAt: nowIso() }).where(eq(schema.harnessState.harnessId, run.harnessId)).run();
    return { ok: true, harness: run.harnessId, model: run.model };
  },
};
