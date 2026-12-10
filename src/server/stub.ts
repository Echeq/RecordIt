/**
 * Deterministic stub provider.
 *
 * The stub needs no key and no network. It produces stable, schema-valid
 * output for demo replay and tests; nothing here depends on the clock or on
 * randomness.
 */

import {
  LECTURE_PACK_V2_SCHEMA_VERSION,
  validateLecturePackV2,
  type LecturePackV2,
  type LecturePackV2Note,
  type LecturePackV2Session,
} from "../domain/lecturepack-v2";
import {
  ApiError,
  citedSegmentIds,
  type StudyPackMergeRequestBody,
  type StudyPackRequestBody,
  type StudyPackSegmentInput,
  type StudyPackSessionInput,
  type TranslateRequestBody,
  type TranslationItem,
} from "./contracts";

/** Longest allowed class topic, in characters. */
const MAX_TOPIC_LENGTH = 300;
/** Longest allowed class summary, in characters. */
const MAX_SUMMARY_LENGTH = 4000;
/** Longest allowed note text, in characters. */
const MAX_NOTE_TEXT_LENGTH = 600;
/** Segments the stub reads to describe the lecture. */
const SUMMARISED_SEGMENTS = 3;
/** Key points a merged pack keeps, the most the schema allows. */
const MAX_MERGED_KEY_POINTS = 8;
/** Entries a merged note list or glossary keeps, the most the schema allows. */
const MAX_MERGED_LIST_ENTRIES = 40;

/** Sentence end, as written in Chinese, English or Spanish. */
const SENTENCE_END = /[。！？!?.]/;

/** `text` trimmed and cut to at most `maxLength` characters. */
function clip(text: string, maxLength: number): string {
  return text.trim().slice(0, maxLength);
}

/** Whether the segment carries transcript text. */
function hasText(segment: StudyPackSegmentInput): boolean {
  return segment.zh.trim().length > 0;
}

/** Everything before the first sentence end mark. */
function firstSentence(text: string): string {
  const end = text.search(SENTENCE_END);
  return end === -1 ? text : text.slice(0, end);
}

/** The first sentence of the first segment, or a neutral placeholder. */
function buildTopic(segments: readonly StudyPackSegmentInput[]): string {
  const first: StudyPackSegmentInput | undefined = segments[0];
  if (first === undefined || !hasText(first)) {
    return "Lecture";
  }
  // A segment that opens with a sentence end mark has no first sentence.
  return clip(firstSentence(first.zh), MAX_TOPIC_LENGTH) || "Lecture";
}

/** The text of the first segments that carry text, joined with a space. */
function buildSummary(segments: readonly StudyPackSegmentInput[]): string {
  const texts = segments
    .filter(hasText)
    .slice(0, SUMMARISED_SEGMENTS)
    .map((segment) => segment.zh.trim());
  return clip(texts.join(" "), MAX_SUMMARY_LENGTH);
}

/** One note per segment with text among the first ones, citing that segment. */
function buildKeyPoints(
  segments: readonly StudyPackSegmentInput[],
): LecturePackV2Note[] {
  return segments
    .slice(0, SUMMARISED_SEGMENTS)
    .filter(hasText)
    .map((segment, index) => ({
      id: `key-${index + 1}`,
      text: clip(segment.zh, MAX_NOTE_TEXT_LENGTH),
      segmentIds: [segment.id],
    }));
}

/** The session header of a request, with the source language defaulted. */
function sessionHeader(session: StudyPackSessionInput): LecturePackV2Session {
  return {
    id: session.id,
    ...(session.title !== undefined ? { title: session.title } : {}),
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    durationMs: session.durationMs,
    platform: session.platform,
    asrEngine: session.asrEngine,
    sourceLanguage: session.sourceLanguage ?? "zh",
    targetLanguage: session.targetLanguage,
  };
}

/** Deterministic translation for POST /v1/translate. */
export function stubTranslate(
  input: TranslateRequestBody,
): TranslationItem[] {
  const prefix =
    input.targetLang === "es"
      ? "[ES] "
      : input.targetLang === "zh"
        ? "[ZH] "
        : "[EN] ";
  return input.segments.map((segment) => ({
    id: segment.id,
    text: prefix + segment.zh,
    lane: "mock" as const,
    confidence: 1,
  }));
}

/** Deterministic, schema-valid study pack for POST /v1/study-pack. */
export function stubStudyPack(
  input: StudyPackRequestBody,
): LecturePackV2 {
  const segments = input.segments;
  if (segments.length === 0) {
    throw new ApiError(400, "validation_error", "No segments provided.");
  }

  const pack: LecturePackV2 = {
    schemaVersion: LECTURE_PACK_V2_SCHEMA_VERSION,
    session: sessionHeader(input.session),
    important: {
      homework: [],
      exams: [],
      highlighted: [],
    },
    classContent: {
      topic: buildTopic(segments),
      summary: buildSummary(segments),
      keyPoints: buildKeyPoints(segments),
      glossary: [],
    },
    extra: [],
    provenance: {
      generator: "cloud",
      model: "stub",
      // Deterministic: derived from the session, never from the clock.
      generatedAt: input.session.endedAt,
    },
  };

  const validation = validateLecturePackV2(
    pack,
    new Set(segments.map((segment) => segment.id)),
  );
  if (!validation.ok) {
    throw new ApiError(
      500,
      "stub_validation_failed",
      "The stub study pack failed schema validation.",
      validation.errors,
    );
  }
  return validation.value;
}

/** The first topic of the packs that is not empty, or a neutral placeholder. */
function buildMergedTopic(packs: readonly LecturePackV2[]): string {
  const topic = packs
    .map((pack) => pack.classContent.topic)
    .find((candidate) => candidate.trim().length > 0);
  return topic ?? "Lecture";
}

/** The non-empty summaries of the packs, joined with one space. */
function buildMergedSummary(packs: readonly LecturePackV2[]): string {
  const texts = packs
    .map((pack) => pack.classContent.summary)
    .filter((summary) => summary.trim().length > 0)
    .map((summary) => summary.trim());
  return clip(texts.join(" "), MAX_SUMMARY_LENGTH);
}

/**
 * Concatenates, in lecture order, the entries `read` picks from each pack.
 *
 * An entry whose `keyOf` value an earlier entry already used is dropped, and
 * at most `limit` entries are kept.
 */
function mergeEntries<T>(
  packs: readonly LecturePackV2[],
  read: (pack: LecturePackV2) => readonly T[],
  keyOf: (entry: T) => string,
  limit: number,
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const pack of packs) {
    for (const entry of read(pack)) {
      const key = keyOf(entry);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(entry);
        if (merged.length === limit) {
          return merged;
        }
      }
    }
  }
  return merged;
}

/**
 * Deterministic, schema-valid merge of the partial packs of one lecture for
 * POST /v1/study-pack/merge.
 *
 * The notes of the parts are concatenated in lecture order. An entry an
 * earlier part already contributed is kept once, and every list is cut to the
 * length the schema allows.
 */
export function stubMergePacks(
  input: StudyPackMergeRequestBody,
): LecturePackV2 {
  const packs = input.packs;
  const noteText = (note: LecturePackV2Note): string => note.text;
  const pack: LecturePackV2 = {
    schemaVersion: LECTURE_PACK_V2_SCHEMA_VERSION,
    session: sessionHeader(input.session),
    important: {
      homework: mergeEntries(
        packs,
        (part) => part.important.homework,
        noteText,
        MAX_MERGED_LIST_ENTRIES,
      ),
      exams: mergeEntries(
        packs,
        (part) => part.important.exams,
        noteText,
        MAX_MERGED_LIST_ENTRIES,
      ),
      highlighted: mergeEntries(
        packs,
        (part) => part.important.highlighted,
        noteText,
        MAX_MERGED_LIST_ENTRIES,
      ),
    },
    classContent: {
      topic: buildMergedTopic(packs),
      summary: buildMergedSummary(packs),
      keyPoints: mergeEntries(
        packs,
        (part) => part.classContent.keyPoints,
        noteText,
        MAX_MERGED_KEY_POINTS,
      ),
      glossary: mergeEntries(
        packs,
        (part) => part.classContent.glossary,
        (entry) => entry.term,
        MAX_MERGED_LIST_ENTRIES,
      ),
    },
    extra: mergeEntries(
      packs,
      (part) => part.extra,
      noteText,
      MAX_MERGED_LIST_ENTRIES,
    ),
    provenance: {
      generator: "cloud",
      model: "stub",
      // Deterministic: derived from the session, never from the clock.
      generatedAt: input.session.endedAt,
    },
  };

  const validation = validateLecturePackV2(pack, citedSegmentIds(packs));
  if (!validation.ok) {
    throw new ApiError(
      500,
      "stub_validation_failed",
      "The merged stub study pack failed schema validation.",
      validation.errors,
    );
  }
  return validation.value;
}
