/**
 * Pure engine-selection policy and latency/confidence trackers.
 *
 * Everything in this module is deterministic and side-effect free apart from
 * the two trackers, which only hold rolling sample windows. The coordinator in
 * `state.ts` supplies the live values.
 */

import { isSupportedPair } from "./types";
import type {
  SourceLang,
  TargetLang,
  TranslationMode,
  TranslationResult,
  TranslationStatus,
} from "./types";

/** Engines the policy can choose between. */
export type EngineChoice = "on_device" | "cloud" | "none";

/** Inputs for one engine decision. */
export interface EngineDecisionInput {
  readonly mode: TranslationMode;
  /** Source language of the transcript. Defaults to `"zh"`. */
  readonly sourceLanguage?: SourceLang;
  /** Target language requested. Defaults to `"en"`. */
  readonly targetLanguage?: TargetLang;
  readonly hasOnDeviceModel: boolean;
  readonly supportsPair: boolean;
  readonly p95LatencyMs: number;
  readonly consecutiveLowConfidence: number;
  readonly userWantsHighQuality: boolean;
  readonly cloudConsentGranted: boolean;
  readonly online: boolean;
}

/** Result of one engine decision. */
export interface EngineDecision {
  readonly engine: EngineChoice;
  readonly reason: string;
  readonly status: TranslationStatus;
}

/** On-device translations above this p95 leave the fast lane. */
export const MAX_ON_DEVICE_P95_MS = 2500;

/** Two consecutive results below this confidence trigger cloud escalation. */
export const LOW_CONFIDENCE_THRESHOLD = 0.5;

/** Number of consecutive low-confidence results that force escalation. */
export const MAX_CONSECUTIVE_LOW_CONFIDENCE = 2;

function onDeviceReady(input: EngineDecisionInput): boolean {
  return input.hasOnDeviceModel && input.supportsPair;
}

function cloudDecision(
  input: EngineDecisionInput,
  reason: string,
): EngineDecision {
  if (!input.cloudConsentGranted) {
    return {
      engine: "none",
      reason: `${reason}: cloud consent not granted`,
      status: "blocked_consent",
    };
  }
  if (!input.online) {
    return {
      engine: "none",
      reason: `${reason}: offline`,
      status: "degraded",
    };
  }
  return { engine: "cloud", reason, status: "cloud" };
}

function onDeviceDecision(
  reason: string,
  status: "on_device" | "degraded" = "on_device",
): EngineDecision {
  return { engine: "on_device", reason, status };
}

function noEngineDecision(
  input: EngineDecisionInput,
  reason: string,
): EngineDecision {
  if (!input.cloudConsentGranted) {
    return {
      engine: "none",
      reason: `${reason}: cloud consent not granted`,
      status: "blocked_consent",
    };
  }
  return {
    engine: "none",
    reason: `${reason}: offline`,
    status: "degraded",
  };
}

/**
 * Chooses an engine for one translation.
 *
 * Rules:
 * - `on_device_only` never leaves the device.
 * - `cloud` always uses the proxy and gates on consent + connectivity.
 * - `high_quality` (or a high-quality user choice in `auto`) uses the proxy.
 * - `auto` keeps on-device when the pair is ready, p95 <= 2500 ms and fewer
 *   than two recent low-confidence results; otherwise it prefers cloud when
 *   consent + connectivity allow, then falls back to on-device best effort.
 */
export function decideEngine(input: EngineDecisionInput): EngineDecision {
  const sourceLanguage = input.sourceLanguage ?? "zh";
  const targetLanguage = input.targetLanguage ?? "en";

  if (!isSupportedPair(sourceLanguage, targetLanguage)) {
    return {
      engine: "none",
      reason: `unsupported language pair ${sourceLanguage}->${targetLanguage}`,
      status: "error",
    };
  }

  if (input.mode === "on_device_only") {
    return onDeviceReady(input)
      ? onDeviceDecision("on-device only mode with a ready pair")
      : {
          engine: "none",
          reason: "on-device only mode but the model or pair is unavailable",
          status: "degraded",
        };
  }

  if (input.mode === "cloud") {
    return cloudDecision(input, "cloud mode requested");
  }

  if (input.mode === "high_quality") {
    return cloudDecision(input, "high quality mode requested");
  }

  // mode === "auto"
  if (input.userWantsHighQuality) {
    return cloudDecision(input, "high quality requested by the user");
  }

  if (!onDeviceReady(input)) {
    if (input.cloudConsentGranted && input.online) {
      return cloudDecision(input, "on-device model unavailable");
    }
    return noEngineDecision(input, "on-device model unavailable");
  }

  if (input.p95LatencyMs > MAX_ON_DEVICE_P95_MS) {
    if (input.cloudConsentGranted && input.online) {
      return cloudDecision(input, "on-device p95 latency above budget");
    }
    return onDeviceDecision(
      "p95 latency above budget; keeping on-device best effort",
      "degraded",
    );
  }

  if (input.consecutiveLowConfidence >= MAX_CONSECUTIVE_LOW_CONFIDENCE) {
    if (input.cloudConsentGranted && input.online) {
      return cloudDecision(input, "repeated low-confidence on-device output");
    }
    return onDeviceDecision(
      "repeated low-confidence output; keeping on-device best effort",
      "degraded",
    );
  }

  // On-device needs neither consent nor network once the pair is ready.
  return onDeviceDecision("on-device model healthy and fast");
}

/** Rolling window of call durations with a nearest-rank p95. */
export class LatencyTracker {
  private readonly samples: number[] = [];

  constructor(private readonly windowSize = 20) {
    if (windowSize <= 0) {
      throw new Error("LatencyTracker window must be positive");
    }
  }

  /** Number of samples currently held. */
  get size(): number {
    return this.samples.length;
  }

  record(ms: number): void {
    if (!Number.isFinite(ms)) {
      return;
    }
    this.samples.push(Math.max(0, ms));
    while (this.samples.length > this.windowSize) {
      this.samples.shift();
    }
  }

  /** Nearest-rank p95; `0` when no samples have been recorded. */
  p95(): number {
    if (this.samples.length === 0) {
      return 0;
    }
    const sorted = [...this.samples].sort((left, right) => left - right);
    const rank = Math.ceil(0.95 * sorted.length);
    const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
    return sorted[index]!;
  }

  reset(): void {
    this.samples.length = 0;
  }
}

/** Rolling window of confidences that can count trailing low runs. */
export class ConfidenceTracker {
  private readonly samples: number[] = [];
  private readonly windowSize: number;

  constructor(windowSize = 20) {
    if (windowSize <= 0) {
      throw new Error("ConfidenceTracker window must be positive");
    }
    this.windowSize = windowSize;
  }

  record(confidence: number): void {
    if (!Number.isFinite(confidence)) {
      return;
    }
    this.samples.push(Math.min(1, Math.max(0, confidence)));
    while (this.samples.length > this.windowSize) {
      this.samples.shift();
    }
  }

  /** Number of trailing recorded results strictly below `threshold`. */
  consecutiveBelow(threshold = LOW_CONFIDENCE_THRESHOLD): number {
    let count = 0;
    for (let index = this.samples.length - 1; index >= 0; index -= 1) {
      if (this.samples[index]! < threshold) {
        count += 1;
      } else {
        break;
      }
    }
    return count;
  }

  reset(): void {
    this.samples.length = 0;
  }
}

/** Whether an on-device result is weak enough to warrant a cloud retry. */
export function shouldEscalateToCloud(
  result: Pick<TranslationResult, "lane" | "confidence"> | null | undefined,
): boolean {
  return (
    result !== null &&
    result !== undefined &&
    result.lane === "on_device" &&
    result.confidence < LOW_CONFIDENCE_THRESHOLD
  );
}
