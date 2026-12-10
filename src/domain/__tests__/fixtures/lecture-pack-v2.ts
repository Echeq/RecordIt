import {
  LECTURE_PACK_V2_SCHEMA_VERSION,
  type LecturePackV2,
} from "../../lecturepack-v2";

/**
 * A valid LecturePack JSON v2 document for a four-segment session.
 *
 * Every id from `seg-1` to `seg-4` is cited at least once, so the fixture also
 * passes validation against that set of segments.
 */
export const LECTURE_PACK_V2_FIXTURE: LecturePackV2 = {
  schemaVersion: LECTURE_PACK_V2_SCHEMA_VERSION,
  session: {
    id: "session-v2-fixture",
    title: "Operating Systems: Deadlocks",
    startedAt: 1767225600000,
    endedAt: 1767231000000,
    durationMs: 5400000,
    platform: "ios",
    asrEngine: "sherpa-onnx-zipformer-zh",
    sourceLanguage: "zh",
    targetLanguage: "en",
  },
  important: {
    homework: [
      {
        id: "note-homework-1",
        text: "Finish exercise 4.7 on the banker's algorithm and hand it in before the next class.",
        date: "2026-01-08",
        segmentIds: ["seg-2"],
      },
    ],
    exams: [
      {
        id: "note-exam-1",
        text: "The mid-term covers chapters 3 and 4, including the four deadlock conditions.",
        date: "2026-01-15",
        segmentIds: ["seg-3"],
      },
    ],
    highlighted: [
      {
        id: "note-highlight-1",
        text: "The lecturer stressed the difference between deadlock prevention and deadlock avoidance.",
        segmentIds: ["seg-3", "seg-4"],
      },
    ],
  },
  classContent: {
    topic: "Deadlocks: conditions, prevention and avoidance",
    summary:
      "The lecture introduced the four conditions that must all hold for a deadlock and showed why breaking any one of them prevents it. It then compared deadlock prevention with deadlock avoidance through the banker's algorithm and its safe-state check.",
    keyPoints: [
      {
        id: "note-key-point-1",
        text: "Mutual exclusion, hold and wait, no preemption and circular wait must all hold for a deadlock.",
        segmentIds: ["seg-1", "seg-2"],
      },
      {
        id: "note-key-point-2",
        text: "The banker's algorithm only grants a request that leaves the system in a safe state.",
        segmentIds: ["seg-4"],
      },
    ],
    glossary: [
      {
        id: "glossary-1",
        term: "死锁",
        zh: "死锁",
        en: "deadlock",
        es: "interbloqueo",
        segmentIds: ["seg-1"],
      },
      {
        id: "glossary-2",
        term: "安全状态",
        zh: "安全状态",
        en: "safe state",
        es: "estado seguro",
        segmentIds: ["seg-4"],
      },
    ],
  },
  extra: [
    {
      id: "note-extra-1",
      text: "The lecturer mentioned that the recording will be uploaded tonight.",
      segmentIds: ["seg-1"],
    },
  ],
  provenance: {
    generator: "local_extractive",
    model: "local-extractive-v2",
    generatedAt: 0,
  },
};
