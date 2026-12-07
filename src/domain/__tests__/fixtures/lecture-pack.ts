import type { LecturePackV1 } from "../../lecturepack";
import { LECTURE_PACK_SCHEMA_VERSION } from "../../lecturepack";

const SEGMENT_ID = "seg_1";

/** Returns a fresh, fully valid LecturePack JSON v1 fixture. */
export function makeValidLecturePack(): LecturePackV1 {
  return {
    schemaVersion: LECTURE_PACK_SCHEMA_VERSION,
    session: {
      id: "sess_1",
      title: "Linear Algebra",
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_003_600_000,
      durationMs: 3_600_000,
      platform: "ios",
      asrEngine: "apple-on-device",
      sourceLanguage: "zh",
      targetLanguage: "en",
    },
    summary: {
      text: "The lecture introduces vector spaces and linear maps.",
      keyPoints: ["Vector spaces", "Linear maps", "Basis"],
    },
    glossary: [
      {
        term: "向量空间",
        zh: "向量空间",
        en: "vector space",
        es: "espacio vectorial",
        segmentIds: [SEGMENT_ID],
      },
    ],
    dates: [
      {
        label: "Midterm",
        value: "2026-03-10",
        kind: "exam",
        segmentIds: [SEGMENT_ID],
      },
    ],
    flashcards: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => ({
      id: `card_${index}`,
      front: `Question ${index}`,
      back: `Answer ${index}`,
      segmentIds: [SEGMENT_ID],
    })),
    quiz: [0, 1, 2, 3, 4].map((index) => ({
      id: `quiz_${index}`,
      question: `Question ${index}`,
      options: ["A", "B", "C", "D"] as const,
      answerIndex: 0,
      explanation: `Because ${index}.`,
      segmentIds: [SEGMENT_ID],
    })),
    offTopic: [
      {
        id: "off_1",
        text: "A short anecdote about the lecturer's cat.",
        reason: "not examinable",
        segmentIds: [SEGMENT_ID],
        startMs: 1_700_000_600_000,
      },
    ],
    provenance: {
      generator: "local_extractive",
      model: "fixture",
      generatedAt: 1_700_003_700_000,
    },
  };
}
