import { scoutStage } from "./stages/scout";
import { testConnectionStage } from "./stages/test-connection";
import { verifyStage } from "./stages/verify";
import type { StageModule } from "./types";

/** All stage modules by job stage name. Concept/Assets/Test/… are added in later milestones. */
export const STAGES: Record<string, StageModule<any>> = {
  scout: scoutStage,
  verify: verifyStage,
  test_connection: testConnectionStage,
};
