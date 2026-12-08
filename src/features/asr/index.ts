/** Public surface of the ASR feature. */

export type {
  AsrAdapter,
  AsrCapabilities,
  AsrKind,
  AsrLanguage,
  AsrSelection,
  AsrSource,
  AsrStartOptions,
  RawSegment,
} from "./types";

export {
  DEFAULT_MAX_SEGMENT_MS,
  MergeTracker,
  RESTART_MAX_MS,
  RESTART_MIN_MS,
  SHORT_SEGMENT_MS,
  finalizeSegments,
  overlapTokenCount,
  shouldRestart,
  stitchText,
} from "./finalization";

export {
  createMockAsrAdapter,
  createScriptedAdapter,
} from "./mock";
export type {
  MockAsrOptions,
  MockScriptEntry,
  ScriptedFixture,
} from "./mock";

export { createIos26Adapter } from "./ios26";
export { createIosLegacyAdapter } from "./iosLegacy";
export { createAndroidSherpaAdapter } from "./androidSherpa";
export type {
  AndroidSherpaOptions,
  SherpaModelPath,
  SherpaOnlineModelType,
} from "./androidSherpa";

export {
  createWebSpeechAdapter,
  webSpeechSupported,
} from "./web-speech";

export {
  createWebServerAsrAdapter,
  pickSegmentMime,
  postSegment,
  transcribeEndpoint,
} from "./web-server";
export type {
  PostSegmentOptions,
  WebServerAsrOptions,
} from "./web-server";

export { selectAsrAdapter, selectAsrForDevice } from "./selector";
export type { AsrSelectOptions } from "./selector";
