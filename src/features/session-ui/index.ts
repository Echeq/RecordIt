/** Public surface of the live-session UI feature. */

export type {
  ConsentSelection,
  DegradedReason,
  LiveSessionActions,
  LiveSessionController,
  LiveSessionViewModel,
  StudyPackStatus,
  TranscriptRow,
  TranscriptRowStatus,
} from "./types";

export type {
  ConsentPort,
  LanguageStoreLike,
  LiveSessionDeps,
  RecorderLike,
  RecorderSnapshot,
  SegmentStoreLike,
  StudyPackGenerateResult,
  StudyPackPort,
  TranscriptFeed,
  TranslatorLike,
} from "./ports";

export {
  createStudyPackPort,
  selectStudyPackGenerator,
} from "./study-pack-port";
export type { StudyPackPortOptions } from "./study-pack-port";

export { useLiveSession } from "./useLiveSession";
export { createMockLiveDeps } from "./mock-deps";
export {
  LIVE_SESSION_WIRING_NOTE,
  createLiveSessionDeps,
  liveSessionMockMode,
} from "./default-deps";

export { ConsentGate } from "./components/ConsentGate";
export type { ConsentGateProps } from "./components/ConsentGate";
export { RecordingIndicator, formatElapsed } from "./components/RecordingIndicator";
export type { RecordingIndicatorProps } from "./components/RecordingIndicator";
export { DualLane, formatTimestamp } from "./components/DualLane";
export type { DualLaneProps } from "./components/DualLane";
export { LaneBadge } from "./components/LaneBadge";
export type { LaneBadgeProps } from "./components/LaneBadge";
export { LanguageToggle } from "./components/LanguageToggle";
export type { LanguageToggleProps } from "./components/LanguageToggle";
export { DegradedBanner } from "./components/DegradedBanner";
export type { DegradedBannerProps } from "./components/DegradedBanner";
