/**
 * Deterministic stub provider.
 *
 * The stub needs no key and no network. It produces stable, schema-valid
 * output for demo replay and tests; nothing here depends on the clock or on
 * randomness.
 */

import {
  LECTURE_PACK_SCHEMA_VERSION,
  validateLecturePack,
  type LecturePackDateEntry,
  type LecturePackFlashcard,
  type LecturePackGlossaryEntry,
  type LecturePackQuizQuestion,
  type LecturePackV1,
} from "../domain/lecturepack";
import {
  ApiError,
  type StudyPackRequestBody,
  type StudyPackSegmentInput,
  type TranslateRequestBody,
  type TranslationItem,
} from "./contracts";

const DATE_PATTERN =
  /(?:\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?)|(?:\d{1,2}月\d{1,2}日)|(?:\d{4}-\d{2}-\d{2})/;

function segmentText(segment: StudyPackSegmentInput): string {
  const text = segment.zh.trim();
  return text.length > 0 ? text : `Untitled segment ${segment.id}`;
}

function pickSegment(
  segments: readonly StudyPackSegmentInput[],
  index: number,
): StudyPackSegmentInput {
  return segments[index % segments.length];
}

function buildKeyPoints(
  segments: readonly StudyPackSegmentInput[],
): string[] {
  const count = Math.min(5, Math.max(3, segments.length));
  const points: string[] = [];
  for (let index = 0; index < count; index += 1) {
    points.push(
      `Key point ${index + 1}: ${segmentText(pickSegment(segments, index))}`,
    );
  }
  return points;
}

function buildGlossary(
  segments: readonly StudyPackSegmentInput[],
): LecturePackGlossaryEntry[] {
  const entries: LecturePackGlossaryEntry[] = [];
  for (let index = 0; index < 5; index += 1) {
    const segment = pickSegment(segments, index);
    const zh = segmentText(segment);
    entries.push({
      term: `Term ${index + 1}`,
      zh,
      en: `EN: ${zh}`,
      es: `ES: ${zh}`,
      segmentIds: [segment.id],
    });
  }
  return entries;
}

function buildDates(
  segments: readonly StudyPackSegmentInput[],
): LecturePackDateEntry[] {
  const dates: LecturePackDateEntry[] = [];
  for (const segment of segments) {
    if (dates.length >= 2) {
      break;
    }
    const match = DATE_PATTERN.exec(segment.zh);
    if (match !== null) {
      dates.push({
        label: `Date ${dates.length + 1}`,
        value: match[0],
        kind: "other",
        segmentIds: [segment.id],
      });
    }
  }
  return dates;
}

function buildFlashcards(
  segments: readonly StudyPackSegmentInput[],
): LecturePackFlashcard[] {
  const cards: LecturePackFlashcard[] = [];
  for (let index = 0; index < 12; index += 1) {
    const segment = pickSegment(segments, index);
    const zh = segmentText(segment);
    cards.push({
      id: `flashcard-${index + 1}`,
      front: `Flashcard ${index + 1}: ${zh}`,
      back: `EN: ${zh}`,
      segmentIds: [segment.id],
    });
  }
  return cards;
}

function buildQuiz(
  segments: readonly StudyPackSegmentInput[],
): LecturePackQuizQuestion[] {
  const quiz: LecturePackQuizQuestion[] = [];
  for (let index = 0; index < 5; index += 1) {
    const segment = pickSegment(segments, index);
    quiz.push({
      id: `quiz-${index + 1}`,
      question: `Question ${index + 1}: ${segmentText(segment)}`,
      options: [
        `Option A ${index + 1}`,
        `Option B ${index + 1}`,
        `Option C ${index + 1}`,
        `Option D ${index + 1}`,
      ],
      answerIndex: 0,
      segmentIds: [segment.id],
    });
  }
  return quiz;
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
    lane: "cloud" as const,
    confidence: 1,
  }));
}

/** Deterministic, schema-valid study pack for POST /v1/study-pack. */
export function stubStudyPack(
  input: StudyPackRequestBody,
): LecturePackV1 {
  const segments = input.segments;
  if (segments.length === 0) {
    throw new ApiError(400, "validation_error", "No segments provided.");
  }

  const first = segmentText(segments[0]);
  const pack: LecturePackV1 = {
    schemaVersion: LECTURE_PACK_SCHEMA_VERSION,
    session: {
      id: input.session.id,
      ...(input.session.title !== undefined
        ? { title: input.session.title }
        : {}),
      startedAt: input.session.startedAt,
      endedAt: input.session.endedAt,
      durationMs: input.session.durationMs,
      platform: input.session.platform,
      asrEngine: input.session.asrEngine,
      sourceLanguage: input.session.sourceLanguage ?? "zh",
      targetLanguage: input.session.targetLanguage,
    },
    summary: {
      text: `Summary: ${segments.length} segments. First: ${first}`,
      keyPoints: buildKeyPoints(segments),
    },
    glossary: buildGlossary(segments),
    dates: buildDates(segments),
    flashcards: buildFlashcards(segments),
    quiz: buildQuiz(segments),
    offTopic: [],
    provenance: {
      generator: "cloud",
      model: "stub",
      // Deterministic: derived from the session, never from the clock.
      generatedAt: input.session.endedAt,
    },
  };

  const validation = validateLecturePack(pack);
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
