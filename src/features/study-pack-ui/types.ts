/**
 * View types for the post-class study pack screens.
 *
 * Components never read the serialized document directly: the screen maps a
 * validated `LecturePackV1` to a `StudyPackView` once and passes slices down.
 */

import type {
  LecturePackDateEntry,
  LecturePackFlashcard,
  LecturePackGlossaryEntry,
  LecturePackOffTopic,
  LecturePackProvenance,
  LecturePackQuizQuestion,
  LecturePackSession,
  LecturePackSummary,
  LecturePackV1,
} from "@/domain/lecturepack";

/** Where a citation should send the transcript viewer. */
export interface CitationTarget {
  readonly segmentId: string;
  readonly startMs: number;
}

/** Options forwarded to the platform share sheet. */
export interface ExportPortOptions {
  readonly mimeType?: string;
  readonly dialogTitle?: string;
}

/**
 * File write + share boundary. Implementations may be native (expo) or a
 * deterministic test double; nothing above this interface imports native code.
 */
export interface ExportPort {
  writeTempJson(name: string, content: string): Promise<string>;
  share(uri: string, opts?: ExportPortOptions): Promise<void>;
}

/** Lifecycle of the study pack generation job. */
export type JobStatus = "queued" | "running" | "complete" | "failed";

/** Progress and failure state rendered above the pack. */
export interface JobStateView {
  readonly status: JobStatus;
  readonly done?: number;
  readonly total?: number;
  readonly error?: string;
}

/** Everything the study pack screen renders, derived from LecturePack v1. */
export interface StudyPackView {
  readonly session: LecturePackSession;
  readonly summary: LecturePackSummary;
  readonly glossary: readonly LecturePackGlossaryEntry[];
  readonly dates: readonly LecturePackDateEntry[];
  readonly flashcards: readonly LecturePackFlashcard[];
  readonly quiz: readonly LecturePackQuizQuestion[];
  readonly offTopic: readonly LecturePackOffTopic[];
  readonly provenance: LecturePackProvenance;
}

/** Drops the schema envelope so the screen owns only displayable sections. */
export function toStudyPackView(pack: LecturePackV1): StudyPackView {
  return {
    session: pack.session,
    summary: pack.summary,
    glossary: pack.glossary,
    dates: pack.dates,
    flashcards: pack.flashcards,
    quiz: pack.quiz,
    offTopic: pack.offTopic,
    provenance: pack.provenance,
  };
}
