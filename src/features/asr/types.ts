/**
 * ASR feature types.
 *
 * The ASR layer is deliberately hardware-agnostic: every adapter implements
 * `AsrAdapter` and is selected at runtime by `selector.ts`. Only the adapter
 * modules import native packages, and they do so lazily so unit tests can run
 * in Node without a device.
 */

import type { PcmChunk } from "../recorder/types";

/**
 * Where transcript text came from. Mirrors the domain `SegmentSource`.
 *
 * `cloud` covers server-side transcription through the companion proxy (for
 * example the web `MediaRecorder` adapter); no provider key lives in the app.
 */
export type AsrSource = "on_device" | "cloud" | "mock";

/** Language the classroom audio is transcribed in. */
export type AsrLanguage = "zh" | "en";

/** Concrete adapter implementation chosen by the selector. */
export type AsrKind =
  | "mock"
  | "ios26"
  | "iosLegacy"
  | "androidSherpa"
  | "web"
  | "webWhisper"
  | "unsupported";

/** Static capabilities advertised by an adapter. */
export interface AsrCapabilities {
  readonly interim: boolean;
  readonly continuous: boolean;
  readonly onDevice: boolean;
  readonly language: AsrLanguage;
  /** Languages this adapter can be asked to transcribe. */
  readonly languages?: readonly AsrLanguage[];
}

/** One recognition result before domain finalization. */
export interface RawSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly confidence: number;
  readonly isFinal: boolean;
}

/** Callbacks supplied by the consumer when an adapter starts. */
export interface AsrStartOptions {
  readonly sessionId: string;
  /** Source language to recognize. Defaults to `"zh"`. */
  readonly language?: AsrLanguage;
  readonly onPartial: (segment: RawSegment) => void;
  readonly onFinal: (segment: RawSegment) => void;
  readonly onError: (error: Error) => void;
}

/** Common contract for every ASR engine. */
export interface AsrAdapter {
  readonly name: string;
  readonly source: AsrSource;
  capabilities(): AsrCapabilities;
  start(options: AsrStartOptions): Promise<void>;
  push(chunk: PcmChunk): Promise<void> | void;
  stop(): Promise<void>;
  dispose(): void;
  /**
   * Suspends capture and buffering without releasing the engine, so resuming
   * cannot transcribe a giant buffer that mixes pre- and post-pause audio.
   * Optional: adapters without a real pause are left running.
   */
  pause?(): void;
  /**
   * Resumes after `pause()`. The timeline (`RawSegment` timestamps) keeps
   * advancing monotonically; the paused duration counts as untranscribed time.
   */
  resume?(): void;
  /**
   * Loads the engine and model before `start()` so the first session starts
   * fast. Optional: adapters that already load lazily inside `start()` may
   * omit it. `onProgress` receives `(percent, file)` pairs while a model
   * downloads. Must be idempotent with `start()`: a preloaded engine is
   * reused, never created twice.
   */
  preload?(onProgress?: (percent: number, file?: string) => void): Promise<void>;
  /**
   * Runs one silent inference through the cached pipeline so the first real
   * segment after `start()` skips the engine's cold start. Optional: must
   * never throw — warmup is best-effort and `start()` reports real errors.
   */
  warmup?(): Promise<void>;
}

/** Result of the platform/OS based selector. */
export interface AsrSelection {
  readonly kind: AsrKind;
  readonly supported: boolean;
  readonly source: AsrSource | null;
  /** `null` when the platform is unsupported (the selector never throws). */
  readonly adapter: AsrAdapter | null;
  readonly reason: string;
}
