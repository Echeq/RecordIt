import { describe, expect, it } from "@jest/globals";
import {
  LECTURE_PACK_V2_SCHEMA_VERSION,
  parseLecturePackV2,
  serializeLecturePackV2,
  validateLecturePackV2,
  type LecturePackV2,
  type LecturePackV2Note,
} from "../lecturepack-v2";
import { LECTURE_PACK_V2_FIXTURE } from "./fixtures/lecture-pack-v2";

/** Segments of the fixture session, in transcript order. */
const SEGMENT_IDS: ReadonlySet<string> = new Set([
  "seg-1",
  "seg-2",
  "seg-3",
  "seg-4",
]);

/** Independent copy of the fixture, validated on the way out. */
function pack(): LecturePackV2 {
  const parsed = parseLecturePackV2(JSON.stringify(LECTURE_PACK_V2_FIXTURE));
  if (!parsed.ok) {
    throw new Error(
      `fixture is not a valid pack: ${parsed.errors.join("; ")}`,
    );
  }
  return parsed.value;
}

/** Copy of `source` whose first homework note is replaced by `note`. */
function withHomeworkNote(
  source: LecturePackV2,
  note: LecturePackV2Note,
): LecturePackV2 {
  return {
    ...source,
    important: {
      ...source.important,
      homework: [note, ...source.important.homework.slice(1)],
    },
  };
}

/** Copy of `source` without its top-level `extra` key. */
function withoutExtra(source: LecturePackV2): Omit<LecturePackV2, "extra"> {
  return {
    schemaVersion: source.schemaVersion,
    session: source.session,
    important: source.important,
    classContent: source.classContent,
    provenance: source.provenance,
  };
}

/** Every error reported for `candidate`, which must be rejected. */
function errorsOf(
  candidate: unknown,
  segmentIds?: ReadonlySet<string>,
): readonly string[] {
  const result = validateLecturePackV2(candidate, segmentIds);
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.errors;
}

/** Asserts that `candidate` is rejected and reports every expected error. */
function expectRejected(candidate: unknown, ...expectedErrors: string[]): void {
  expect(errorsOf(candidate)).toEqual(
    expect.arrayContaining(expectedErrors),
  );
}

describe("validateLecturePackV2", () => {
  it("accepts the fixture", () => {
    expect(validateLecturePackV2(LECTURE_PACK_V2_FIXTURE)).toEqual({
      ok: true,
      value: LECTURE_PACK_V2_FIXTURE,
    });
    expect(
      validateLecturePackV2(LECTURE_PACK_V2_FIXTURE, SEGMENT_IDS),
    ).toMatchObject({ ok: true });
  });

  it("rejects a value that is not an object", () => {
    expect(validateLecturePackV2([])).toEqual({
      ok: false,
      errors: ["value: expected object"],
    });
  });

  it("rejects a wrong schemaVersion", () => {
    expectRejected(
      { ...pack(), schemaVersion: "LecturePack JSON v1" },
      `schemaVersion: expected "${LECTURE_PACK_V2_SCHEMA_VERSION}"`,
    );
  });

  it("rejects an unknown and a missing top-level key", () => {
    expectRejected({ ...pack(), offTopic: [] }, "offTopic: unknown field");
    expect(errorsOf(withoutExtra(pack()))).toEqual([
      "extra: missing required field",
    ]);
  });

  it("rejects a note with an empty segmentIds", () => {
    const candidate = withHomeworkNote(pack(), {
      id: "note-homework-9",
      text: "Bring the textbook to the next class.",
      segmentIds: [],
    });
    expectRejected(
      candidate,
      "important.homework[0].segmentIds: must contain at least one id",
    );
  });

  it("rejects a citation outside the provided segment set only", () => {
    const candidate = withHomeworkNote(pack(), {
      id: "note-homework-9",
      text: "Read chapter 4 before the lab.",
      segmentIds: ["seg-9"],
    });

    expect(errorsOf(candidate, SEGMENT_IDS)).toEqual([
      "important.homework[0].segmentIds: unknown segment seg-9",
    ]);
    expect(validateLecturePackV2(candidate)).toMatchObject({ ok: true });
  });

  it("rejects zero and nine key points", () => {
    const base = pack();
    const keyPoint = base.classContent.keyPoints[0];
    const nineKeyPoints = Array.from({ length: 9 }, (_, index) => ({
      ...keyPoint,
      id: `note-key-point-${index + 1}`,
    }));

    expectRejected(
      { ...base, classContent: { ...base.classContent, keyPoints: [] } },
      "classContent.keyPoints: expected between 1 and 8 entries",
    );
    expectRejected(
      {
        ...base,
        classContent: { ...base.classContent, keyPoints: nineKeyPoints },
      },
      "classContent.keyPoints: expected between 1 and 8 entries",
    );
  });

  it("rejects an empty topic and an empty summary", () => {
    const base = pack();
    expectRejected(
      { ...base, classContent: { ...base.classContent, topic: "" } },
      "classContent.topic: must not be empty",
    );
    expectRejected(
      { ...base, classContent: { ...base.classContent, summary: "  " } },
      "classContent.summary: must not be empty",
    );
  });

  it("rejects an invalid generator", () => {
    const base = pack();
    expectRejected(
      {
        ...base,
        provenance: { ...base.provenance, generator: "crowd" },
      },
      "provenance.generator: expected one of cloud, local_extractive",
    );
  });

  it("accepts a glossary entry without en and es", () => {
    const base = pack();
    const candidate = {
      ...base,
      classContent: {
        ...base.classContent,
        glossary: [
          { id: "glossary-9", term: "饥饿", zh: "饥饿", segmentIds: ["seg-1"] },
        ],
      },
    };
    expect(validateLecturePackV2(candidate, SEGMENT_IDS)).toMatchObject({
      ok: true,
    });
  });
});

describe("parseLecturePackV2", () => {
  it("round trips the fixture through JSON", () => {
    const parsed = parseLecturePackV2(
      JSON.stringify(LECTURE_PACK_V2_FIXTURE),
      SEGMENT_IDS,
    );
    expect(parsed).toEqual({ ok: true, value: LECTURE_PACK_V2_FIXTURE });
  });

  it("rejects text that is not JSON", () => {
    expect(parseLecturePackV2("{")).toEqual({
      ok: false,
      errors: ["pack: not valid JSON"],
    });
  });
});

/**
 * Deep copy of `value` in which every object has its keys in reverse order.
 * Arrays keep their order, so a pack keeps its content and changes only the
 * order of its keys in memory.
 */
function withReversedKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => withReversedKeys(item));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const source = value as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(source).reverse()) {
    copy[key] = withReversedKeys(source[key]);
  }
  return copy;
}

describe("serializeLecturePackV2", () => {
  it("writes the same text whatever the order of the keys in memory", () => {
    const inMemoryOrder = pack();
    const reversedKeys = withReversedKeys(inMemoryOrder) as LecturePackV2;

    // Both packs hold the same content under differently ordered keys.
    expect(reversedKeys).toEqual(inMemoryOrder);
    expect(JSON.stringify(reversedKeys)).not.toBe(
      JSON.stringify(inMemoryOrder),
    );

    const text = serializeLecturePackV2(inMemoryOrder);
    expect(serializeLecturePackV2(reversedKeys)).toBe(text);
    expect(text.startsWith("{\n")).toBe(true);
    expect(text.endsWith("\n}\n")).toBe(true);
    expect(parseLecturePackV2(text, SEGMENT_IDS)).toEqual({
      ok: true,
      value: LECTURE_PACK_V2_FIXTURE,
    });
  });

  it("writes every object with its keys in schema order", () => {
    const text = serializeLecturePackV2(pack());
    const written = JSON.parse(text) as {
      session: Record<string, unknown>;
      important: Record<string, unknown> & {
        homework: Record<string, unknown>[];
      };
      classContent: Record<string, unknown> & {
        glossary: Record<string, unknown>[];
      };
      provenance: Record<string, unknown>;
    };

    // Two-space indentation, starting with the schema version.
    expect(text).toContain(
      [
        "{",
        `  "schemaVersion": "${LECTURE_PACK_V2_SCHEMA_VERSION}",`,
        '  "session": {',
        `    "id": "${LECTURE_PACK_V2_FIXTURE.session.id}",`,
        "",
      ].join("\n"),
    );
    expect(Object.keys(written)).toEqual([
      "schemaVersion",
      "session",
      "important",
      "classContent",
      "extra",
      "provenance",
    ]);
    expect(Object.keys(written.session)).toEqual([
      "id",
      "title",
      "startedAt",
      "endedAt",
      "durationMs",
      "platform",
      "asrEngine",
      "sourceLanguage",
      "targetLanguage",
    ]);
    expect(Object.keys(written.important)).toEqual([
      "homework",
      "exams",
      "highlighted",
    ]);
    expect(Object.keys(written.classContent)).toEqual([
      "topic",
      "summary",
      "keyPoints",
      "glossary",
    ]);
    expect(Object.keys(written.important.homework[0])).toEqual([
      "id",
      "text",
      "date",
      "segmentIds",
    ]);
    expect(Object.keys(written.classContent.glossary[0])).toEqual([
      "id",
      "term",
      "zh",
      "en",
      "es",
      "segmentIds",
    ]);
    expect(Object.keys(written.provenance)).toEqual([
      "generator",
      "model",
      "generatedAt",
    ]);
  });

  it("writes an optional key only when the pack has it", () => {
    const base = pack();
    const withoutOptionalKeys: LecturePackV2 = {
      ...base,
      session: {
        id: base.session.id,
        startedAt: base.session.startedAt,
        endedAt: base.session.endedAt,
        durationMs: base.session.durationMs,
        platform: base.session.platform,
        asrEngine: base.session.asrEngine,
        targetLanguage: base.session.targetLanguage,
      },
      important: {
        homework: [
          {
            id: "note-homework-9",
            text: "Read chapter 4 before the lab.",
            segmentIds: ["seg-1"],
          },
        ],
        exams: [],
        highlighted: [],
      },
      classContent: {
        ...base.classContent,
        glossary: [
          { id: "glossary-9", term: "饥饿", zh: "饥饿", segmentIds: ["seg-1"] },
        ],
      },
      provenance: { generator: "local_extractive", generatedAt: 0 },
    };

    const text = serializeLecturePackV2(withoutOptionalKeys);
    const written = JSON.parse(text) as {
      session: Record<string, unknown>;
      important: { homework: Record<string, unknown>[] };
      classContent: { glossary: Record<string, unknown>[] };
      provenance: Record<string, unknown>;
    };
    for (const [object, key] of [
      [written.session, "title"],
      [written.session, "sourceLanguage"],
      [written.important.homework[0], "date"],
      [written.classContent.glossary[0], "en"],
      [written.classContent.glossary[0], "es"],
      [written.provenance, "model"],
    ] as const) {
      expect(object).not.toHaveProperty(key);
    }
    expect(parseLecturePackV2(text, SEGMENT_IDS)).toEqual({
      ok: true,
      value: withoutOptionalKeys,
    });
  });
});
