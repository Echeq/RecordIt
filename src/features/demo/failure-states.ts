/**
 * Selectable demo failure states.
 *
 * `applyFailure` is pure: it maps one selected failure to the degraded reason,
 * study-pack job status and preflight outcome a user would see. The screen can
 * therefore preview every failure without breaking the replay pipeline.
 */

import type { DegradedReason } from "../session-ui/types";
import type { JobStatus } from "../study-pack-ui/types";
import {
  HEALTHY_CAPABILITIES,
  runPreflight,
  type DemoCapabilities,
  type PreflightItem,
} from "./preflight";

/** Every failure the demo can preview. */
export type DemoFailure =
  | "none"
  | "asr_unavailable"
  | "translation_model_missing"
  | "cloud_consent_denied"
  | "offline"
  | "schema_violation"
  | "job_interrupted"
  | "crash_recovery";

const FAILURES: readonly DemoFailure[] = [
  "none",
  "asr_unavailable",
  "translation_model_missing",
  "cloud_consent_denied",
  "offline",
  "schema_violation",
  "job_interrupted",
  "crash_recovery",
];

const LABELS: Readonly<Record<DemoFailure, string>> = {
  none: "No failure",
  asr_unavailable: "ASR unavailable",
  translation_model_missing: "Translation model missing",
  cloud_consent_denied: "Cloud consent denied",
  offline: "Offline",
  schema_violation: "Schema violation",
  job_interrupted: "Job interrupted",
  crash_recovery: "Crash recovery",
};

/** What the demo screen should show for the selected failure. */
export interface DemoFailureOutcome {
  readonly failure: DemoFailure;
  readonly label: string;
  /** Banner reason, or `undefined` when nothing is degraded. */
  readonly degraded?: DegradedReason;
  readonly jobStatus: JobStatus;
  readonly preflight: readonly PreflightItem[];
  readonly message: string;
}

interface FailureContext {
  readonly capabilities?: DemoCapabilities;
}

interface FailureMapping {
  readonly degraded?: DegradedReason;
  readonly jobStatus: JobStatus;
  readonly message: string;
  readonly capabilities?: Partial<DemoCapabilities>;
}

const MAPPINGS: Readonly<Record<DemoFailure, FailureMapping>> = {
  none: {
    jobStatus: "complete",
    message: "Everything is available. The fixture replay runs end to end.",
  },
  asr_unavailable: {
    degraded: "asr_unavailable",
    jobStatus: "failed",
    message:
      "Speech recognition never starts, so no transcript and no study pack can be produced.",
    capabilities: { asrSupported: false },
  },
  translation_model_missing: {
    degraded: "translation_model_missing",
    jobStatus: "complete",
    message:
      "The English lane falls back to mock text, but the local study pack still completes.",
    capabilities: { translationModel: "missing" },
  },
  cloud_consent_denied: {
    degraded: "cloud_consent_denied",
    jobStatus: "complete",
    message:
      "Cloud summaries are blocked by consent; the job completes with the local extractive provider.",
    capabilities: { consentGranted: false },
  },
  offline: {
    degraded: "offline",
    jobStatus: "complete",
    message:
      "The companion proxy is unreachable, so the job completes fully offline.",
    capabilities: { proxyReachable: false },
  },
  schema_violation: {
    jobStatus: "failed",
    message:
      "The provider returns a pack that fails LecturePack schema validation; the job fails without saving it.",
  },
  job_interrupted: {
    jobStatus: "failed",
    message:
      "The job is interrupted after some chunks; completed chunks stay cached and a retry resumes.",
  },
  crash_recovery: {
    degraded: "recovered",
    jobStatus: "queued",
    message:
      "After a crash the journal offers resume; the queued job reuses persisted chunks.",
  },
};

/** Lists selectable failures in display order. */
export function listDemoFailures(): readonly DemoFailure[] {
  return FAILURES;
}

/** Human-readable label for one failure. */
export function demoFailureLabel(failure: DemoFailure): string {
  return LABELS[failure];
}

/** Maps a selected failure to the visible outcome. Pure. */
export function applyFailure(
  failure: DemoFailure,
  context: FailureContext = {},
): DemoFailureOutcome {
  const mapping = MAPPINGS[failure];
  const capabilities: DemoCapabilities = {
    ...(context.capabilities ?? HEALTHY_CAPABILITIES),
    ...(mapping.capabilities ?? {}),
  };

  return {
    failure,
    label: LABELS[failure],
    ...(mapping.degraded !== undefined ? { degraded: mapping.degraded } : {}),
    jobStatus: mapping.jobStatus,
    preflight: runPreflight(capabilities),
    message: mapping.message,
  };
}
