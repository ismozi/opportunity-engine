import { ideaChatStage } from "./stages/idea-chat";
import { assetsStage } from "./stages/assets";
import { auditStage } from "./stages/audit";
import { conceptStage } from "./stages/concept";
import { designStage } from "./stages/design";
import { filmBriefStage } from "./stages/film-brief";
import { pitchStage } from "./stages/pitch";
import { scoutStage } from "./stages/scout";
import { testConnectionStage } from "./stages/test-connection";
import { videoStage } from "./stages/video";
import { videoEditStage } from "./stages/video-edit";
import type { StageModule } from "./types";

/** All agent stage modules by job stage name. */
export const STAGES: Record<string, StageModule<any>> = {
  idea_chat: ideaChatStage,
  scout: scoutStage,
  pitch: pitchStage,
  film_brief: filmBriefStage,
  video: videoStage,
  video_edit: videoEditStage,
  concept: conceptStage,
  assets: assetsStage,
  design: designStage,
  audit: auditStage,
  test_connection: testConnectionStage,
};
