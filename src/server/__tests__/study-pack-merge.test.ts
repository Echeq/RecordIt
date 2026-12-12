/**
 * Tests for merging the partial study packs of one lecture.
 *
 * They cover the deterministic stub merge, the request contract of
 * POST /v1/study-pack/merge, the handler that exposes it and the live
 * provider's merge call. The provider talks to a fake fetch that records the
 * chat request, so no key and no network are involved.
 */

import { describe, expect, it } from "@jest/globals";

import { LECTURE_PACK_V2_FIXTURE } from "../../domain/__tests__/fixtures/lecture-pack-v2";
import {
  validateLecturePackV2,
  type LecturePackV2,
  type LecturePackV2GlossaryEntry,
  type LecturePackV2Note,
} from "../../domain/lecturepack-v2";
import {
  ApiError,
  type StudyPackMergeRequestBody,
  type StudyPackSessionInput,
  validateStudyPackMergeBody,
} from "../contracts";
import { stubMergePacks } from "../stub";


/** Segments of the lecture that the first partial pack cites. */
const PART_ONE_SEGMENTS: readonly string[] = ["seg-1", "seg-2"];
/** Segments of the lecture that the second partial pack cites. */
const PART_TWO_SEGMENTS: readonly string[] = ["seg-3", "seg-4"];

/** Homework text that both parts repeat; the merge must keep it once. */
const SHARED_HOMEWORK = LECTURE_PACK_V2_FIXTURE.important.homework[0].text;
/** Glossary term that both parts explain; the merge must keep it once. */
const SHARED_TERM = LECTURE_PACK_V2_FIXTURE.classContent.glossary[0].term;

const SESSION: StudyPackSessionInput = {
  id: "session-1",
  title: "Operating Systems: Deadlocks",
  startedAt: 1767225600000,
  endedAt: 1767231000000,
  durationMs: 5400000,
  platform: "ios",
  asrEngine: "sherpa-onnx-zipformer-zh",
  targetLanguage: "en",
};

/** An entry of a pack that cites transcript segments. */
interface Cited {
  readonly id: string;
  readonly segmentIds: readonly string[];
}

/** A study note without a date. */
function note(
  id: string,
  text: string,
  segmentIds: readonly string[],
): LecturePackV2Note {
  return { id, text, segmentIds };
}

/** A glossary entry that names its term in Chinese only. */
function glossaryEntry(
  id: string,
  term: string,
  segmentIds: readonly string[],
): LecturePackV2GlossaryEntry {
  return { id, term, zh: term, segmentIds };
}

/**
 * The fixture entries that cite only segments of one lecture part, each with
 * its id prefixed by `part`.
 */
function fromFixture<T extends Cited>(
  part: string,
  entries: readonly T[],
  segmentIds: readonly string[],
): T[] {
  return entries
    .filter((entry) => entry.segmentIds.every((id) => segmentIds.includes(id)))
    .map((entry) => ({ ...entry, id: `${part}-${entry.id}` }));
}

/** `count` made-up key points of one part, each citing its first segment. */
function keyPoints(
  part: string,
  count: number,
  segmentIds: readonly string[],
): LecturePackV2Note[] {
  const notes: LecturePackV2Note[] = [];
  for (let index = 1; index <= count; index += 1) {
    notes.push(
      note(`${part}-key-point-${index}`, `${part} key point ${index}.`, [
        segmentIds[0],
      ]),
    );
  }
  return notes;
}

/** The pack of the first lecture part: five key points, citing seg-1 and seg-2. */
const PART_ONE: LecturePackV2 = {
  ...LECTURE_PACK_V2_FIXTURE,
  important: {
    homework: fromFixture(
      "part-1",
      LECTURE_PACK_V2_FIXTURE.important.homework,
      PART_ONE_SEGMENTS,
    ),
    exams: [],
    highlighted: [
      note("part-1-highlight-1", "Stressed in part one.", ["seg-2"]),
    ],
  },
  classContent: {
    topic: "Part one topic",
    summary: "Part one summary.",
    keyPoints: [
      ...fromFixture(
        "part-1",
        LECTURE_PACK_V2_FIXTURE.classContent.keyPoints,
        PART_ONE_SEGMENTS,
      ),
      ...keyPoints("part-1-extra", 4, PART_ONE_SEGMENTS),
    ],
    glossary: [
      glossaryEntry("part-1-glossary-1", SHARED_TERM, ["seg-1"]),
      glossaryEntry("part-1-glossary-2", "安全状态", ["seg-2"]),
    ],
  },
  extra: fromFixture(
    "part-1",
    LECTURE_PACK_V2_FIXTURE.extra,
    PART_ONE_SEGMENTS,
  ),
};

/** The pack of the second lecture part: five key points, citing seg-3 and seg-4. */
const PART_TWO: LecturePackV2 = {
  ...LECTURE_PACK_V2_FIXTURE,
  important: {
    // The homework of part one again, under another id and citation.
    homework: [
      note("part-2-homework-repeat", SHARED_HOMEWORK, ["seg-3"]),
      note("part-2-homework-2", "Read chapter 5 before the next class.", [
        "seg-4",
      ]),
    ],
    exams: fromFixture(
      "part-2",
      LECTURE_PACK_V2_FIXTURE.important.exams,
      PART_TWO_SEGMENTS,
    ),
    highlighted: fromFixture(
      "part-2",
      LECTURE_PACK_V2_FIXTURE.important.highlighted,
      PART_TWO_SEGMENTS,
    ),
  },
  classContent: {
    topic: "Part two topic",
    summary: "Part two summary.",
    keyPoints: [
      ...fromFixture(
        "part-2",
        LECTURE_PACK_V2_FIXTURE.classContent.keyPoints,
        PART_TWO_SEGMENTS,
      ),
      ...keyPoints("part-2-extra", 4, PART_TWO_SEGMENTS),
    ],
    glossary: [
      // The term of part one again, under another id and citation.
      glossaryEntry("part-2-glossary-repeat", SHARED_TERM, ["seg-3"]),
      glossaryEntry("part-2-glossary-2", "银行家算法", ["seg-4"]),
    ],
  },
  extra: [note("part-2-extra-1", "An aside from part two.", ["seg-4"])],
};

/** A valid merge request for the two partial packs, with `overrides` applied. */
function request(
  overrides: Partial<StudyPackMergeRequestBody> = {},
): StudyPackMergeRequestBody {
  return {
    session: SESSION,
    packs: [PART_ONE, PART_TWO],
    consent: { cloudSummary: true },
    ...overrides,
  };
}

/** The valid merge request as an untyped HTTP body. */
function body(): Record<string, unknown> {
  return {
    session: { ...SESSION },
    packs: [PART_ONE, PART_TWO],
    consent: { cloudSummary: true },
  };
}

/** Every segment id any of `packs` cites. */
function citedIds(packs: readonly LecturePackV2[]): Set<string> {
  const ids = new Set<string>();
  const collect = (entries: readonly Cited[]): void => {
    for (const entry of entries) {
      for (const id of entry.segmentIds) {
        ids.add(id);
      }
    }
  };
  for (const pack of packs) {
    collect(pack.important.homework);
    collect(pack.important.exams);
    collect(pack.important.highlighted);
    collect(pack.classContent.keyPoints);
    collect(pack.classContent.glossary);
    collect(pack.extra);
  }
  return ids;
}

/** How a request body or a provider call was rejected. */
interface Rejection {
  readonly status: number;
  readonly code: string;
  readonly errors: readonly string[];
}

/** How the merge validator rejects `body`; fails the test when it accepts it. */
function rejectionOf(body: unknown): Rejection {
  const result = validateStudyPackMergeBody(body);
  if (result.ok) {
    throw new Error("Expected the merge body to be rejected.");
  }
  return result;
}

/** The error `fn` throws; fails the test when it does not throw. */
function thrownBy(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error("Expected the call to throw.");
}

describe("stubMergePacks", () => {
  it("merges two packs in lecture order into one schema-valid pack", () => {
    const merged = stubMergePacks(request());

    expect(
      validateLecturePackV2(merged, citedIds([PART_ONE, PART_TWO])),
    ).toEqual({ ok: true, value: merged });
    expect(merged.schemaVersion).toBe(LECTURE_PACK_V2_FIXTURE.schemaVersion);
    expect(merged.session).toEqual({ ...SESSION, sourceLanguage: "zh" });
    expect(merged.classContent.topic).toBe("Part one topic");
    expect(merged.classContent.summary).toBe(
      "Part one summary. Part two summary.",
    );
    // Lecture order: every entry of the first part comes first.
    expect(merged.extra.map((entry) => entry.id)).toEqual([
      "part-1-note-extra-1",
      "part-2-extra-1",
    ]);
    expect(merged.important.highlighted.map((entry) => entry.id)).toEqual([
      "part-1-highlight-1",
      "part-2-note-highlight-1",
    ]);
  });

  it("keeps a note repeated verbatim once and caps the key points at eight", () => {
    const merged = stubMergePacks(request());

    expect(merged.important.homework.map((entry) => entry.text)).toEqual([
      SHARED_HOMEWORK,
      "Read chapter 5 before the next class.",
    ]);
    // Five key points of the first part, then the first three of the second.
    expect(merged.classContent.keyPoints.map((entry) => entry.id)).toEqual([
      "part-1-note-key-point-1",
      "part-1-extra-key-point-1",
      "part-1-extra-key-point-2",
      "part-1-extra-key-point-3",
      "part-1-extra-key-point-4",
      "part-2-note-key-point-2",
      "part-2-extra-key-point-1",
      "part-2-extra-key-point-2",
    ]);
  });

  it("keeps one glossary entry per term, the first one in lecture order", () => {
    const merged = stubMergePacks(request());

    expect(
      merged.classContent.glossary.map((entry) => [entry.id, entry.term]),
    ).toEqual([
      ["part-1-glossary-1", SHARED_TERM],
      ["part-1-glossary-2", "安全状态"],
      ["part-2-glossary-2", "银行家算法"],
    ]);
  });

  it("cuts the joined summary to 4000 characters", () => {
    const longSummary = (summary: string): LecturePackV2 => ({
      ...PART_ONE,
      classContent: { ...PART_ONE.classContent, summary },
    });

    const merged = stubMergePacks(
      request({
        packs: [longSummary("a".repeat(3000)), longSummary("b".repeat(3000))],
      }),
    );

    expect(merged.classContent.summary).toHaveLength(4000);
    expect(merged.classContent.summary.startsWith(`${"a".repeat(3000)} `)).toBe(
      true,
    );
  });

  it("skips blank topics and summaries and falls back to a neutral topic", () => {
    const blank: LecturePackV2 = {
      ...PART_ONE,
      classContent: { ...PART_ONE.classContent, topic: "   ", summary: "" },
    };

    const merged = stubMergePacks(request({ packs: [blank, PART_TWO] }));
    expect(merged.classContent.topic).toBe(PART_TWO.classContent.topic);
    expect(merged.classContent.summary).toBe(PART_TWO.classContent.summary);

    const withoutTopic: LecturePackV2 = {
      ...PART_TWO,
      classContent: { ...PART_TWO.classContent, topic: "   " },
    };
    expect(
      stubMergePacks(request({ packs: [blank, withoutTopic] })).classContent
        .topic,
    ).toBe("Lecture");
  });

  it("stamps the stub provenance and is deterministic", () => {
    const merged = stubMergePacks(request());

    expect(merged.provenance).toEqual({
      generator: "cloud",
      model: "stub",
      generatedAt: SESSION.endedAt,
    });
    expect(stubMergePacks(request())).toEqual(merged);
  });

  it("throws a typed 500 when the merged pack fails schema validation", () => {
    // Typed like a pack, but one no request validator would let through.
    const noKeyPoints: LecturePackV2 = {
      ...PART_ONE,
      classContent: { ...PART_ONE.classContent, keyPoints: [] },
    };

    const error = thrownBy(() =>
      stubMergePacks(request({ packs: [noKeyPoints] })),
    );

    expect(error.status).toBe(500);
    expect(error.code).toBe("stub_validation_failed");
    expect(error.message).toBe(
      "The merged stub study pack failed schema validation.",
    );
    expect(error.details).toEqual(
      expect.arrayContaining([
        expect.stringContaining("classContent.keyPoints"),
      ]),
    );
  });
});

describe("validateStudyPackMergeBody", () => {
  it("accepts a valid body and returns its session, packs and consent", () => {
    expect(validateStudyPackMergeBody(body())).toEqual({
      ok: true,
      value: {
        session: SESSION,
        packs: [PART_ONE, PART_TWO],
        consent: { cloudSummary: true },
      },
    });
  });

  it("validates the session with the rules of the study-pack body", () => {
    const rejection = rejectionOf({
      ...body(),
      session: { ...SESSION, endedAt: SESSION.startedAt - 1 },
    });

    expect(rejection).toMatchObject({ status: 400, code: "validation_error" });
    expect(rejection.errors).toContain(
      "session.endedAt: must not be before startedAt",
    );
  });

  it("refuses a consent object without cloudSummary: true with 403", () => {
    const refused = [
      { cloudSummary: false },
      { cloudTranslation: true },
      { cloudSummary: "true" },
      { cloudSummary: true, extra: true },
    ];
    for (const consent of refused) {
      expect(rejectionOf({ ...body(), consent })).toMatchObject({
        status: 403,
        code: "consent_required",
      });
    }
  });

  it("refuses a missing consent with 403", () => {
    const withoutConsent = body();
    delete withoutConsent.consent;

    expect(rejectionOf(withoutConsent)).toMatchObject({
      status: 403,
      code: "consent_required",
    });
  });

  it("rejects a packs array outside 1 to 50 entries with 400", () => {
    const empty = rejectionOf({ ...body(), packs: [] });

    expect(empty).toMatchObject({ status: 400, code: "validation_error" });
    expect(empty.errors).toContain("packs: expected between 1 and 50 entries");

    const tooMany = Array.from({ length: 51 }, () => PART_ONE);
    expect(rejectionOf({ ...body(), packs: tooMany })).toMatchObject({
      status: 400,
      code: "validation_error",
    });
  });

  it("rejects a schema-invalid pack with 400 and prefixes each error with its index", () => {
    const invalid: LecturePackV2 = {
      ...PART_ONE,
      classContent: { ...PART_ONE.classContent, keyPoints: [] },
    };

    for (const position of [0, 1]) {
      const packs = position === 0 ? [invalid, PART_TWO] : [PART_ONE, invalid];
      const rejection = rejectionOf({ ...body(), packs });

      expect(rejection).toMatchObject({
        status: 400,
        code: "validation_error",
      });
      const prefix = `packs[${position}]: `;
      expect(rejection.errors.length).toBeGreaterThan(0);
      expect(rejection.errors.every((error) => error.startsWith(prefix))).toBe(
        true,
      );
      expect(rejection.errors).toContain(
        `${prefix}classContent.keyPoints: expected between 1 and 8 entries`,
      );
    }
  });

  it("rejects an unknown top-level key with 400", () => {
    const rejection = rejectionOf({ ...body(), segments: [] });

    expect(rejection).toMatchObject({ status: 400, code: "validation_error" });
    expect(rejection.errors).toContain("segments: unknown field");
  });

  it("rejects an audio payload with 400", () => {
    expect(rejectionOf({ ...body(), audio: "..." })).toMatchObject({
      status: 400,
      code: "audio_not_allowed",
    });
  });
});

/** A provider method the merge handler must never call. */
