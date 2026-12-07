/**
 * Pure preflight checks for demo and live runs.
 *
 * No side effects and no timers: the screen passes a plain capability object
 * and renders the returned checklist. Thresholds are explicit so they can be
 * unit tested at the boundaries.
 */

/** Result of one preflight check. */
export type PreflightStatus = "pass" | "warn" | "fail";

/** One row of the preflight checklist. */
export interface PreflightItem {
  readonly id: string;
  readonly label: string;
  readonly status: PreflightStatus;
  readonly detail: string;
  readonly action?: string;
}

/** Microphone permission as reported by the platform. */
export type MicPermissionState =
  | boolean
  | "granted"
  | "denied"
  | "undetermined";

/** State of the on-device translation model. */
export type TranslationModelState = "ready" | "missing" | "downloading";

/** Inputs required by `runPreflight`. */
export interface DemoCapabilities {
  readonly micPermission: MicPermissionState;
  readonly consentGranted: boolean;
  readonly asrSupported: boolean;
  readonly translationModel: TranslationModelState;
  readonly proxyReachable: boolean;
  readonly freeDiskMb: number;
}

/** Disk thresholds, in megabytes. */
export const DISK_FAIL_MB = 500;
export const DISK_WARN_MB = 2_048;

/** A device where everything a demo needs is available. */
export const HEALTHY_CAPABILITIES: DemoCapabilities = {
  micPermission: "granted",
  consentGranted: true,
  asrSupported: true,
  translationModel: "ready",
  proxyReachable: true,
  freeDiskMb: 5_120,
};

/**
 * Realistic capabilities for the offline demo: no companion server, but
 * enough disk and a working on-device model.
 */
export const DEMO_CAPABILITIES: DemoCapabilities = {
  ...HEALTHY_CAPABILITIES,
  proxyReachable: false,
};

function micGranted(value: MicPermissionState): boolean {
  return value === true || value === "granted";
}

function diskStatus(freeDiskMb: number): PreflightStatus {
  if (freeDiskMb < DISK_FAIL_MB) return "fail";
  if (freeDiskMb < DISK_WARN_MB) return "warn";
  return "pass";
}

function diskDetail(freeDiskMb: number): string {
  const rounded = Math.round(freeDiskMb);
  return `${rounded} MB free`;
}

function diskAction(status: PreflightStatus): string | undefined {
  if (status === "fail") return "Free up at least 500 MB before recording.";
  if (status === "warn") return "Free up space soon; long lectures need room.";
  return undefined;
}

/** Runs the six preflight checks in a fixed, render-friendly order. */
export function runPreflight(
  capabilities: DemoCapabilities,
): PreflightItem[] {
  const micOk = micGranted(capabilities.micPermission);
  const disk = diskStatus(capabilities.freeDiskMb);

  return [
    {
      id: "mic",
      label: "Microphone",
      status: micOk ? "pass" : "fail",
      detail: micOk
        ? "Microphone permission granted."
        : "Microphone permission is not granted.",
      ...(micOk
        ? {}
        : { action: "Allow microphone access in system settings." }),
    },
    {
      id: "consent",
      label: "Recording and transcript consent",
      status: capabilities.consentGranted ? "pass" : "warn",
      detail: capabilities.consentGranted
        ? "Session consent recorded."
        : "Session consent has not been recorded.",
      ...(capabilities.consentGranted
        ? {}
        : { action: "Accept the consent gate before a live run." }),
    },
    {
      id: "asr",
      label: "Speech recognition",
      status: capabilities.asrSupported ? "pass" : "fail",
      detail: capabilities.asrSupported
        ? "An on-device ASR engine is available."
        : "No supported on-device ASR engine was found.",
      ...(capabilities.asrSupported
        ? {}
        : { action: "Use demo replay or install a supported ASR model." }),
    },
    {
      id: "translation_model",
      label: "Translation model",
      status: capabilities.translationModel === "ready" ? "pass" : "warn",
      detail:
        capabilities.translationModel === "ready"
          ? "Chinese to English model is ready."
          : capabilities.translationModel === "downloading"
            ? "Translation model is still downloading."
            : "Translation model is missing.",
      ...(capabilities.translationModel === "ready"
        ? {}
        : {
            action:
              "Download the on-device model; the local study pack still works without it.",
          }),
    },
    {
      id: "proxy",
      label: "Companion proxy",
      status: capabilities.proxyReachable ? "pass" : "warn",
      detail: capabilities.proxyReachable
        ? "Companion proxy is reachable."
        : "Companion proxy is unreachable; cloud summaries are disabled.",
      ...(capabilities.proxyReachable
        ? {}
        : { action: "Start the companion server to enable cloud summaries." }),
    },
    {
      id: "disk",
      label: "Free disk space",
      status: disk,
      detail: diskDetail(capabilities.freeDiskMb),
      ...(diskAction(disk) !== undefined
        ? { action: diskAction(disk) }
        : {}),
    },
  ];
}
