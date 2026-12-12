/**
 * Core domain models for the RecordIt MVP.
 *
 * These types are persistence- and transport-agnostic. Every timestamp is an
 * epoch millisecond number; identifiers are opaque strings. Optional fields are
 * truly optional rather than represented by `null`.
 */

import type { LecturePackGenerator } from "./lecturepack-v2";
import type { LecturePack, StudyPackLanguage } from "./lecturepack-v3";

/** Lifecycle of a lecture session. */
export type SessionStatus =
  "armed" | "recording" | "paused" | "stopped" | "deleted";

/**
 * Platform that captured the session: a mobile OS, or `"web"` for a session
 * recorded in a browser.
 */
export type Platform = "ios" | "android" | "web";

/** Language of the classroom audio a session transcribes. */
export type SourceLanguage = "zh" | "en";

/** Language a translated lane targets. */
export type TargetLanguage = "en" | "es" | "zh";

/** Progress of the post-class study pack generator. */
export type PackStatus = "none" | "queued" | "running" | "complete" | "failed";

/** A captured lecture session. */
export interface Session {
  readonly id: string;
  readonly title?: string;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly status: SessionStatus;
  readonly platform: Platform;
  /** Identifier of the ASR engine used, for example `apple-on-device`. */
  readonly asrEngine: string;
  /** Source transcript language; defaults to `"zh"` when omitted. */
  readonly sourceLanguage?: SourceLanguage;
  readonly studyPackLanguage?: StudyPackLanguage;
  readonly targetLanguage: TargetLanguage;
  readonly audioPath?: string;
  readonly durationMs?: number;
  readonly packStatus: PackStatus;
}

/** Data categories a learner can consent to. */
export type ConsentScope =
  "asr" | "transcription_cloud" | "translation_cloud" | "summary_cloud";

/** A consent decision for one session and policy version. */
export interface ConsentRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly scopes: readonly ConsentScope[];
  readonly granted: boolean;
  /** Epoch milliseconds at which consent was recorded. */
  readonly at: number;
  readonly policyVersion: string;
}

/** Origin of a transcript segment. */
export type SegmentSource = "on_device" | "cloud" | "mock";

/** One finalized or partial transcript segment in Chinese. */
export interface Segment {
  readonly id: string;
  readonly sessionId: string;
  /** Zero-based position within the session. */
  readonly index: number;
  readonly startMs: number;
  readonly endMs: number;
  /** Chinese transcript text. */
  readonly zh: string;
  /** Confidence in the range 0..1. */
  readonly confidence: number;
  readonly source: SegmentSource;
  readonly isFinal: boolean;
}

/** Language of a translation row. */
export type TranslationLang = "zh" | "en" | "es";

/** Lane that produced a translation. */
export type TranslationLane = "on_device" | "cloud" | "mock";

/** A translation of a segment into one language. */
export interface SegmentTranslation {
  readonly id: string;
  readonly segmentId: string;
  readonly lang: TranslationLang;
  readonly text: string;
  readonly lane: TranslationLane;
  readonly confidence?: number;
  readonly createdAt: number;
}

/** Processing stage a resumable job belongs to. */
export type JobStage = string;

/** Lifecycle of a resumable job. */
export type JobStatus = "queued" | "running" | "complete" | "failed";

/**
 * A resumable unit of work. `idempotencyKey` guarantees that replaying the same
 * stage for the same payload does not enqueue a duplicate job.
 */
export interface Job {
  readonly id: string;
  readonly sessionId: string;
  readonly stage: JobStage;
  readonly status: JobStatus;
  /** Number of attempts claimed so far. */
  readonly attempt: number;
  readonly idempotencyKey: string;
  readonly payloadHash: string;
  readonly lastError?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Lifecycle of a stored study pack. */
export type StudyPackStatus = "queued" | "running" | "complete" | "failed";

/**
 * Persisted post-class study pack for one session.
 *
 * Migration note: `content` is typed as a LecturePack JSON v2 document since
 * the pack pipeline moved to v2. Only this TypeScript type changed; the
 * SQLite `content` column still stores the document as JSON text and no
 * stored row is rewritten, so a row written by an older build may still hold
 * a v1 document.
 */
export interface StudyPackRecord {
  readonly sessionId: string;
  readonly schemaVersion: string;
  readonly content: LecturePack;
  readonly generator: LecturePackGenerator;
  readonly status: StudyPackStatus;
  readonly updatedAt: number;
}
