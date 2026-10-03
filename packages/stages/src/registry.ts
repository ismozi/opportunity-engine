import { assetsStage } from "./stages/assets";
import { conceptStage } from "./stages/concept";
import { designStage } from "./stages/design";
import { scoutStage } from "./stages/scout";
import { testConnectionStage } from "./stages/test-connection";
import { verifyStage } from "./stages/verify";
import type { StageModule } from "./types";

/** All agent stage modules by job stage name. */
export const STAGES: Record<string, StageModule<any>> = {
  scout: scoutStage,
  verify: verifyStage,
  concept: conceptStage,
  assets: assetsStage,
  design: designStage,
  test_connection: testConnectionStage,
};
