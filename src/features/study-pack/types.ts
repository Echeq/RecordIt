/**
 * Post-class study pack pipeline types.
 *
 * The pipeline turns a finished session's finalized segments into one
 * LecturePack JSON v2 document. Providers are chunk-scoped so a long lecture
 * can be mapped in pieces and reduced into one document.
 */

import type {
  LecturePackV2,
  LecturePackV2Provenance,
} from "../../domain/lecturepack-v2";
import type { Segment, Session } from "../../domain/types";

/** Generator that produced a pack, as the provenance of a v2 document names it. */
export type StudyPackGenerator = LecturePackV2Provenance["generator"];

/** Context passed to both the map and reduce phases. */
export interface ProviderContext {
  readonly session: Session;
  /**
   * Language of the transcript text the provider reads. Always the resolved
   * source language (job option, then session, then `"zh"`).
   */
  readonly language: "zh" | "en";
  /** Source transcript language; defaults to `"zh"`. */
  readonly sourceLanguage?: "zh" | "en";
  readonly targetLanguage: "en" | "es" | "zh";
}

/** Extra context available only while reducing. */
export interface ReduceContext extends ProviderContext {
  /** Generator the final pack must report. */
  readonly generator?: StudyPackGenerator;
  /** Optional model label copied onto the final provenance. */
  readonly model?: string;
  /** Epoch milliseconds used for the final provenance. */
  readonly generatedAt?: number;
}

/**
 * A contiguous slice of a transcript.
 *
 * `segments` is optional convenience data for providers that need the original
 * timings; citations must always use the ids in `segmentIds`.
 */
export interface TranscriptChunk {
  readonly index: number;
  readonly segmentIds: readonly string[];
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly segments?: readonly Segment[];
}

/** A chunk-scoped study pack generator. */
export interface StudyPackProvider {
  readonly name: string;
  readonly generator: StudyPackGenerator;
  mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV2>;
  reduce(
    packs: readonly LecturePackV2[],
    ctx: ReduceContext,
  ): Promise<LecturePackV2>;
}

/** Persistence for per-chunk packs, keyed by payload hash and chunk index. */
export interface ChunkStore {
  get(key: string): Promise<LecturePackV2 | null>;
  set(key: string, pack: LecturePackV2): Promise<void>;
  clear(key: string): Promise<void>;
  list(): Promise<readonly string[]>;
}

/** Observable result of a finished pipeline run. */
export interface PipelineResult {
  readonly pack: LecturePackV2;
  readonly generator: StudyPackGenerator;
  /** True when a completed pack for the same payload was reused verbatim. */
  readonly fromCache: boolean;
  readonly chunks: number;
  readonly durationMs: number;
}

/** Progress callback shape. */
export interface PipelineProgress {
  readonly chunkIndex: number;
  readonly total: number;
  readonly done: number;
}

/** Stable error codes raised by the pipeline. */
export type StudyPackErrorCode =
  | "session_not_found"
  | "no_segments"
  | "invalid_provider_output"
  | "invalid_reduced_pack"
  | "job_queue_unavailable"
  | "provider_http_error"
  | "provider_network_error"
  | "provider_invalid_payload";

/** Typed failure that callers can branch on without parsing messages. */
export class StudyPackPipelineError extends Error {
  readonly code: StudyPackErrorCode;
  readonly details: readonly string[];

  constructor(
    code: StudyPackErrorCode,
    message: string,
    details: readonly string[] = [],
  ) {
    super(message);
    this.name = "StudyPackPipelineError";
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, StudyPackPipelineError.prototype);
  }
}
