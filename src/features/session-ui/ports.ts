import type { GenerationProgress } from "@/domain/generation-policy";
/**
 * Dependency-injection ports for the live-session hook.
 *
 * The hook never imports a native module. `default-deps.ts` builds these ports
 * from the recorder, ASR and translation features (or from deterministic mocks
 * when `EXPO_PUBLIC_MOCK_MODE=true`).
 */

import type { RawSegment } from "@/features/asr";
import type {
  PcmChunk,
  RecorderEvent,
  RecorderStatus,
} from "@/features/recorder";
import type {
  TargetLang,
  TranslationLane,
  TranslationMode,
  TranslationResult,
  TranslationStatus,
} from "@/features/translation";
import type { LecturePackGenerator } from "@/domain/lecturepack-v2";
import type { LecturePack as LecturePackV2 } from "@/domain/lecturepack-v3";
import type { ConsentScope, Segment } from "@/domain/types";

/** Read-only snapshot the hook needs from the recorder service. */
export interface RecorderSnapshot {
  readonly status: RecorderStatus;
  readonly elapsedMs: number;
  readonly sessionId?: string;
  readonly error?: string;
}

/** Structural subset of the recorder service used by the hook. */
export interface RecorderLike {
  getState(): RecorderSnapshot;
  subscribe(listener: (event: RecorderEvent) => void): () => void;
  start(sessionId: string): Promise<boolean>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  /**
   * Forces a stop that is stuck in "stopping" to its final "stopped" state so
   * the UI never hangs there. Optional: the hook degrades gracefully when a
   * test double omits it.
   */
  forceStop?(): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
}

/** Structural subset of the translation coordinator used by the hook. */
export interface TranslatorLike {
  translateSegment(
    segment: Segment,
    lang: TargetLang,
  ): Promise<TranslationResult>;
  getStatus(): TranslationStatus;
  subscribe(listener: (status: TranslationStatus) => void): () => void;
  /**
   * Provider/engine message from the last failed translation, or `null`.
   * Optional so older test doubles keep working; the hook falls back to the
   * caught error message when the translator does not expose it.
   */
  getLastError?(): string | null;
  /** Subscribes to the last translation error; `null` clears it. */
  subscribeError?(listener: (message: string | null) => void): () => void;
}

/** Structural subset of the observable language store. */
export interface LanguageStoreLike {
  get(): TargetLang;
  toggle(): TargetLang;
  set(lang: TargetLang): TargetLang;
  subscribe(listener: (lang: TargetLang) => void): () => void;
}

/** Stream of raw Chinese segments produced by the ASR adapter. */
export interface TranscriptFeed {
  subscribe(listener: (segment: RawSegment) => void): () => void;
  /**
   * Reports ASR runtime failures (permission, network, unsupported) so the
   * screen can explain an empty transcript lane instead of showing it silently.
   */
  subscribeError(listener: (error: Error) => void): () => void;
  start(sessionId: string): Promise<void>;
  stop(): Promise<void>;
  /** Feeds one recorder chunk to the ASR adapter. */
  push(chunk: PcmChunk): void;
  /**
   * Suspends transcription without stopping the session. Optional: feeds
   * backed by adapters without a real pause are left running.
   */
  pause?(): void;
  /** Resumes transcription after `pause()`. */
  resume?(): void;
  /**
   * Loads the engine and model before `start()` so the first session starts
   * fast. Optional: feeds whose adapter loads lazily inside `start()` simply
   * omit it. `onProgress` receives `(percent, file)` pairs while a model
   * downloads. Must be idempotent with `start()`.
   */
  preload?(
    onProgress?: (percent: number, file?: string) => void,
  ): Promise<void>;
  /**
   * Runs one silent inference through the cached engine so the first real
   * segment starts warm. Optional and best-effort: implementations swallow
   * their own errors.
   */
  warmup?(): Promise<void>;
}

/** Persists the consent decision before the recorder is allowed to arm. */
export interface ConsentPort {
  grant(input: {
    readonly sessionId: string;
    readonly scopes: readonly ConsentScope[];
    readonly granted: boolean;
    readonly at: number;
  }): Promise<void>;
}

/** Structural subset of the segment repository used to persist transcript rows. */
export interface SegmentStoreLike {
  upsertSegment(segment: Segment): Promise<Segment>;
}

/** Result of one study-pack generation run. */
export interface StudyPackGenerateResult {
  readonly pack: LecturePackV2;
  readonly generator: LecturePackGenerator;
}

/** Runs the post-class study-pack pipeline for a finished session. */
export interface StudyPackPort {
  /**
   * Runs (or resumes) the study-pack job for a finished session and
   * registers the result.
   *
   * `isCurrent`, when provided, reports whether the run still belongs to the
   * session on screen. The port must consult it once the job finished and
   * skip registering the pack when it returns `false` (the session was
   * deleted, or a newer run replaced this one); the result is returned either
   * way.
   */
  generate(input: {
    readonly sessionId: string;
    readonly isCurrent?: () => boolean;
    readonly signal?: AbortSignal;
    readonly onState?: (state: GenerationProgress) => void;
  }): Promise<StudyPackGenerateResult>;
  /** Removes the session's registered pack, for when the session is deleted. */
  discard(sessionId: string): void;
}

/** Every dependency the live-session hook composes. */
export interface LiveSessionDeps {
  readonly recorder: RecorderLike;
  readonly transcript: TranscriptFeed;
  readonly translator: TranslatorLike;
  readonly language: LanguageStoreLike;
  readonly consent: ConsentPort;
  readonly now?: () => number;
  readonly sessionId?: string;
  /** Human-readable ASR engine label for the header. */
  readonly asrLabel?: string;
  /** Optional connectivity probe; used to surface the offline state. */
  readonly online?: () => boolean;
  /** Optional forwarder for translation-mode changes. */
  readonly setTranslationMode?: (mode: TranslationMode) => void;
  /**
   * Pre-loads the ASR engine and model before the session screen mounts so
   * the first start is fast. Optional: when omitted the engine loads lazily
   * inside `start()`. `onProgress` receives `(percent, file)` pairs while a
   * model downloads, for the pre-flight loading screen.
   */
  readonly preloadEngine?: (
    onProgress?: (percent: number, file?: string) => void,
  ) => Promise<void>;
  /**
   * Releases the shared microphone stream when the session fully ends.
   * Optional: only the web build holds a browser mic stream; the recorder's
   * stop and the ASR teardown deliberately keep it open for reuse.
   */
  readonly releaseMic?: () => void;
  /**
   * Whether the API ASR pipeline is selected, so the consent gate can require
   * the cloud-transcription checkbox before audio segments leave the device.
   */
  readonly cloudTranscription?: boolean;
  /**
   * Whether cloud translation can actually run (API translation selected AND
   * the proxy reports a configured provider). Drives the consent gate's default
   * checkbox state when the translation pipeline mode is unknown.
   */
  readonly cloudConfigured?: boolean;
  /**
   * Whether the user selected the API translation pipeline. This is known
   * before the proxy status resolves, so the consent gate can default the
   * cloud-translation checkbox on even when `cloudConfigured` is still false.
   */
  readonly translationApiMode?: boolean;
  readonly cloudSummaryDefault?: boolean;
  /**
   * Persists finalized transcript segments for the session. Optional: the
   * hook only stores transcript rows when it is provided.
   */
  readonly segmentStore?: SegmentStoreLike;
  /**
   * Generates the study pack once the recording stops. Optional: the hook
   * skips pack generation when it is omitted.
   */
  readonly studyPack?: StudyPackPort;
}

/** Lane label helper re-exported for the view layer. */
export type { TranslationLane };
