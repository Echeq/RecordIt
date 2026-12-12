import { describe, it, expect } from "@jest/globals";
import {
  validateLecturePackV3,
  validateLecturePack,
  serializeLecturePack,
} from "../lecturepack-v3";
import { LECTURE_PACK_V2_FIXTURE } from "./fixtures/lecture-pack-v2";

import { pack } from "./fixtures/teaching-pack";

describe("teaching pack v3 and v2 compatibility", () => {
  it("accepts a cited teaching explanation with empty announcements/examples", () => {
    expect(validateLecturePackV3(pack, new Set(["calc-05"])).ok).toBe(true);
  });
  it("rejects invented segment ids, unknown fields, invalid dates and percentages", () => {
    expect(validateLecturePackV3(pack, new Set(["other"])).ok).toBe(false);
    expect(validateLecturePackV3({ ...pack, invented: true }).ok).toBe(false);
    expect(
      validateLecturePackV3({
        ...pack,
        session: { ...pack.session, studyPackLanguage: "es" },
      }).ok,
    ).toBe(false);
    expect(
      validateLecturePackV3({
        ...pack,
        reminders: [
          {
            id: "r",
            category: "grading",
            title: "Grade",
            details: "Grade",
            tentative: false,
            percentage: 101,
            segmentIds: ["calc-05"],
          },
        ],
      }).ok,
    ).toBe(false);
  });
  it("preserves v2 exports without converting or deleting fields", () => {
    expect(validateLecturePack(LECTURE_PACK_V2_FIXTURE).ok).toBe(true);
    expect(JSON.parse(serializeLecturePack(LECTURE_PACK_V2_FIXTURE))).toEqual(
      LECTURE_PACK_V2_FIXTURE,
    );
  });
});
