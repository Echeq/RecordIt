/** Public surface of the deterministic demo/replay feature. */

export type { FixtureSegment } from "./fixtures/lecture";
export {
  FIXTURE_DURATION_MS,
  FIXTURE_SESSION,
  LECTURE_FIXTURE,
  expectedPackShape,
} from "./fixtures/lecture";

export type {
  DemoReplayDeps,
  DemoReplayPhase,
  DemoReplayProgress,
  DemoReplayResult,
} from "./replay";
export { runDemoReplay } from "./replay";

export type {
  DemoFailure,
  DemoFailureOutcome,
} from "./failure-states";
export {
  applyFailure,
  demoFailureLabel,
  listDemoFailures,
} from "./failure-states";

export type {
  DemoCapabilities,
  MicPermissionState,
  PreflightItem,
  PreflightStatus,
  TranslationModelState,
} from "./preflight";
export {
  DEMO_CAPABILITIES,
  DISK_FAIL_MB,
  DISK_WARN_MB,
  HEALTHY_CAPABILITIES,
  runPreflight,
} from "./preflight";
