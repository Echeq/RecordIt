import type { LecturePackV3 } from "../../lecturepack-v3";
export const pack: LecturePackV3 = {
  schemaVersion: "LecturePack JSON v3",
  session: {
    id: "calculus",
    startedAt: 0,
    endedAt: 2700000,
    durationMs: 2700000,
    platform: "web",
    asrEngine: "fixture",
    sourceLanguage: "zh",
    studyPackLanguage: "en",
  },
  courseSummary: {
    topic: "Derivatives",
    overview:
      "A derivative describes instantaneous change, obtained as a limit of average change.",
    segmentIds: ["calc-05"],
    sections: [
      {
        id: "s1",
        title: "From averages to an instant",
        explanation:
          "Shrink the interval while observing the difference quotient. A stable finite limit gives the derivative.",
        commonMistakes: [],
        basis: "lecture",
        segmentIds: ["calc-05"],
      },
    ],
    keyConcepts: [],
  },
  reminders: [],
  classroomExamples: [],
  provenance: { generator: "cloud", model: "mock", generatedAt: 10 },
};
