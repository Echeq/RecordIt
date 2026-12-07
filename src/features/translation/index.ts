/**
 * Translation feature public surface.
 */

export type {
  SourceLang,
  TargetLang,
  TranslationCapabilities,
  TranslationEngine,
  TranslationLane,
  TranslationMode,
  TranslationOutput,
  TranslationResult,
  TranslationStatus,
} from "./types";
export { isSupportedPair } from "./types";

export {
  ConfidenceTracker,
  LatencyTracker,
  LOW_CONFIDENCE_THRESHOLD,
  MAX_CONSECUTIVE_LOW_CONFIDENCE,
  MAX_ON_DEVICE_P95_MS,
  decideEngine,
  shouldEscalateToCloud,
} from "./policy";
export type {
  EngineChoice,
  EngineDecision,
  EngineDecisionInput,
} from "./policy";

export { MlKitTranslationError, createMlKitEngine } from "./mlkit";

export { CloudTranslationError, createCloudEngine } from "./cloud";
export type { CloudEndpointOptions } from "./cloud";

export { createMockEngine } from "./mock";
export type { MockEngineOptions } from "./mock";

export {
  TranslationUnavailableError,
  createLanguageState,
  createTranslationCoordinator,
  laneLabel,
  languageReducer,
} from "./state";
export type {
  ConsentProvider,
  LanguageAction,
  LanguageState,
  LanguageStore,
  TranslationCoordinator,
  TranslationCoordinatorOptions,
} from "./state";
