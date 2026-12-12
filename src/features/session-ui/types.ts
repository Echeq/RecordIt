import type { GenerationProgress } from "@/domain/generation-policy";
/**
 * View models for the live-session screen.
 *
 * These types are presentation-only: they describe exactly what a component
 * needs and never own recorder, ASR or translation business rules.
 */

import type { LecturePackGenerator } from "@/domain/lecturepack-v2";
import type { RecorderStatus } from "@/features/recorder";
import type {
  TargetLang,
  TranslationLane,
  TranslationMode,
} from "@/features/translation";

/** Visibility state of one transcript row. */
export type TranscriptRowStatus = "interim" | "final" | "error";

/**
 * State of the post-class study pack for the current session.
 *
 * "unavailable" means the current dependency set cannot generate packs.
 */
export type StudyPackStatus =
  "idle" | "generating" | "ready" | "failed" | "unavailable";

/** One row in the dual transcript lane. */
export interface TranscriptRow {
  readonly id: string;
  readonly startMs: number;
  readonly zh: string;
  readonly translation?: string;
  readonly translationLane?: TranslationLane;
  readonly status: TranscriptRowStatus;
}

/**
 * Why the live session is running in a reduced mode.
 *
 * Every value maps to one explicit message and action in `DegradedBanner`.
 */
export type DegradedReason =
  | "asr_unavailable"
  | "translation_model_missing"
  | "cloud_consent_denied"
  | "offline"
  | "recovered"
  | "recorder_error";

/** Consent choices collected by the consent gate. */
export interface ConsentSelection {
  /** Recording the lecture audio. Required. */
  readonly record: boolean;
  /** Transcribing the lecture speech. Required. */
  readonly transcribe: boolean;
  /**
   * Sending audio segments to the cloud transcription proxy. Required when the
   * ASR pipeline is API-backed, otherwise always false.
   */
  readonly cloudTranscription: boolean;
  /** Sending transcript text to the cloud translation proxy. Optional. */
  readonly cloudTranslation: boolean;
  /** Sending transcript text to the cloud summary service. Optional. */
  readonly cloudSummary: boolean;
}

/** One immutable snapshot rendered by the live-session screen. */
export interface LiveSessionViewModel {
  readonly status: RecorderStatus;
  readonly elapsedMs: number;
  readonly rows: readonly TranscriptRow[];
  readonly targetLang: TargetLang;
  readonly translationMode: TranslationMode;
  readonly degraded?: DegradedReason;
  readonly cloudConsent: boolean;
  readonly asrLabel: string;
  /** True while the ASR engine is still starting after the recorder began. */
  readonly transcriptionLoading: boolean;
  /** True from the moment Stop is pressed until the recorder has stopped. */
  readonly stopPending: boolean;
  readonly error?: string;
  /**
   * Last provider/engine translation failure, already formatted for display.
   * Cleared as soon as a later translation succeeds.
   */
  readonly translationError?: string;
  /** Session the hook is bound to; empty while the dependencies still load. */
  readonly sessionId: string;
  /** State of the study pack for the current session. */
  readonly packStatus: StudyPackStatus;
  /**
   * Message from the last failed pack generation, already formatted for
   * display.
   */
  readonly packError?: string;
  readonly packProgress?: GenerationProgress;
  /** Generator that produced the current pack; set once the status is "ready". */
  readonly packGenerator?: LecturePackGenerator;
}

/** Actions forwarded by the live-session screen to the hook. */
export interface LiveSessionActions {
  arm(consent: ConsentSelection): Promise<void>;
  start(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  /** Runs or retries study-pack generation for the current session. */
  generatePack(): Promise<void>;
  cancelPack(): void;
  toggleLang(): void;
  setMode(mode: TranslationMode): void;
  deleteSession(): Promise<void>;
}

/** Everything the live-session hook renders plus its forwarded actions. */
export interface LiveSessionController extends LiveSessionViewModel {
  readonly actions: LiveSessionActions;
}
