/**
 * View types for the post-class study pack screens.
 *
 * Components never read the serialized document directly: the screen maps a
 * validated `LecturePackV2` to a `StudyPackView` once and passes slices down.
 */

import type {
  LecturePackV2,
  LecturePackV2Provenance,
  LecturePackV2Session,
} from "@/domain/lecturepack-v2";

/** Where a citation should send the transcript viewer. */
export interface CitationTarget {
  readonly segmentId: string;
  /** Start of the cited segment; absent when its transcript is not loaded. */
  readonly startMs?: number;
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

/** A study note with the transcript segments it cites. */
export interface StudyPackNoteView {
  readonly id: string;
  readonly text: string;
  /** Date as the lecturer gave it, when the note names one. */
  readonly date?: string;
  readonly segmentIds: readonly string[];
}

/** A glossary term with its Chinese form and optional translations. */
export interface StudyPackGlossaryView {
  readonly id: string;
  readonly term: string;
  readonly zh: string;
  readonly en?: string;
  readonly es?: string;
  readonly segmentIds: readonly string[];
}

/**
 * Everything the study pack screen renders, derived from LecturePack JSON v2.
 */
export interface StudyPackView {
  readonly session: LecturePackV2Session;
  readonly important: {
    readonly homework: readonly StudyPackNoteView[];
    readonly exams: readonly StudyPackNoteView[];
    readonly highlighted: readonly StudyPackNoteView[];
  };
  readonly classContent: {
    readonly topic: string;
    readonly summary: string;
    readonly keyPoints: readonly StudyPackNoteView[];
    readonly glossary: readonly StudyPackGlossaryView[];
  };
  readonly extra: readonly StudyPackNoteView[];
  readonly provenance: LecturePackV2Provenance;
}

/** Drops the schema envelope so the screen owns only displayable sections. */
export function toStudyPackView(pack: LecturePackV2): StudyPackView {
  return {
    session: pack.session,
    important: {
      homework: pack.important.homework,
      exams: pack.important.exams,
      highlighted: pack.important.highlighted,
    },
    classContent: {
      topic: pack.classContent.topic,
      summary: pack.classContent.summary,
      keyPoints: pack.classContent.keyPoints,
      glossary: pack.classContent.glossary,
    },
    extra: pack.extra,
    provenance: pack.provenance,
  };
}
