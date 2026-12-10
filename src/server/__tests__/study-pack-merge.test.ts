/**
 * Tests for merging the partial study packs of one lecture.
 *
 * They cover the deterministic stub merge, the request contract of
 * POST /v1/study-pack/merge, the handler that exposes it and the live
 * provider's merge call. The provider talks to a fake fetch that records the
 * chat request, so no key and no network are involved.
 */

import { afterEach, describe, expect, it } from "@jest/globals";

import { LECTURE_PACK_V2_FIXTURE } from "../../domain/__tests__/fixtures/lecture-pack-v2";
import {
  validateLecturePackV2,
  type LecturePackV2,
  type LecturePackV2GlossaryEntry,
  type LecturePackV2Note,
} from "../../domain/lecturepack-v2";
import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
} from "../config";
import {
  ApiError,
  type ApiErrorBody,
  type StudyPackMergeRequestBody,
  type StudyPackSessionInput,
  validateStudyPackMergeBody,
} from "../contracts";
import {
  createCredentialStore,
  type CredentialStore,
} from "../credentials";
import {
  handleStudyPackMerge,
  type HandlerDeps,
  type HandlerResult,
} from "../handlers";
import { OpenAiProvider, type Provider } from "../provider";
import { stubMergePacks } from "../stub";
import { loadStudyPackSkill } from "../study-pack-skill";

const KEY = "sk-study-pack-merge-secret-789";
const CHAT_MODEL = "merge-model-x";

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
    highlighted: [note("part-1-highlight-1", "Stressed in part one.", ["seg-2"])],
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

/** One chat message exactly as the provider sent it. */
interface SentMessage {
  readonly role: string;
  readonly content: string;
}

/** The parts of a recorded chat request that the assertions read. */
interface SentRequest {
  readonly authorization: string;
  readonly model: unknown;
  readonly messages: readonly SentMessage[];
}

function credentials(): CredentialStore {
  const store = createCredentialStore({
    apiKey: undefined,
    baseUrl: DEFAULT_OPENAI_BASE_URL,
    chatModel: DEFAULT_OPENAI_MODEL,
    transcribeModel: DEFAULT_OPENAI_TRANSCRIBE_MODEL,
  });
  store.set({
    apiKey: KEY,
    baseUrl: "https://chat.example.com/v1",
    chatModel: CHAT_MODEL,
  });
  return store;
}

function okResponse(content: string): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content } }],
    }),
    text: async () => "",
  } as unknown as Response;
}

/**
 * The fixture as a model answer, with `overrides` applied.
 *
 * The fixture cites every id from `seg-1` to `seg-4`, and the two partial
 * packs cite exactly those four between them, so it is a valid merge answer.
 */
function answer(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...LECTURE_PACK_V2_FIXTURE, ...overrides });
}

/**
 * Replaces `fetch` with a fake that records every chat request and answers
 * each one with `modelAnswer`. Returns the recorded requests.
 */
function fakeChat(modelAnswer: string): SentRequest[] {
  const requests: SentRequest[] = [];
  (globalThis as { fetch: unknown }).fetch = async (
    _input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const body = JSON.parse(String(init?.body)) as {
      model: unknown;
      messages: SentMessage[];
    };
    requests.push({
      authorization: new Headers(init?.headers).get("authorization") ?? "",
      model: body.model,
      messages: body.messages,
    });
    return okResponse(modelAnswer);
  };
  return requests;
}

/** Returns the error `promise` rejects with; fails the test when it resolves. */
async function rejectionOfCall(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error("Expected the provider to reject.");
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  (globalThis as { fetch: unknown }).fetch = originalFetch;
});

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
    expect(
      merged.classContent.summary.startsWith(`${"a".repeat(3000)} `),
    ).toBe(true);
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
      expect.arrayContaining([expect.stringContaining("classContent.keyPoints")]),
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
function neverCalled(name: string): () => Promise<never> {
  return async () => {
    throw new Error(`The merge handler must not call ${name}.`);
  };
}

/**
 * Handler dependencies for `mode`. In live mode the provider answers
 * `mergeStudyPacks` with the pack `answer` returns.
 *
 * The handlers read the mode from `getMode` only; the credential store is
 * injected because the interface requires one and is never read here.
 */
function handlerDeps(
  mode: "stub" | "live",
  answer?: (input: StudyPackMergeRequestBody) => LecturePackV2,
): HandlerDeps {
  const provider: Provider = {
    translate: neverCalled("translate"),
    studyPack: neverCalled("studyPack"),
    mergeStudyPacks: async (input) => {
      if (answer === undefined) {
        throw new Error("Stub mode must not call mergeStudyPacks.");
      }
      return answer(input);
    },
    transcribe: neverCalled("transcribe"),
    testCredentials: neverCalled("testCredentials"),
  };
  return { credentials: credentials(), getMode: () => mode, provider };
}

/** The error envelope of a rejected handler result. */
function errorOf(result: HandlerResult): ApiErrorBody["error"] {
  return (result.body as ApiErrorBody).error;
}

describe("handleStudyPackMerge", () => {
  it("returns 200 and a schema-valid stub pack for a valid body", async () => {
    const result = await handleStudyPackMerge(body(), handlerDeps("stub"));

    expect(result.status).toBe(200);
    const pack = result.body as LecturePackV2;
    expect(
      validateLecturePackV2(pack, citedIds([PART_ONE, PART_TWO])),
    ).toEqual({ ok: true, value: pack });
    // The deterministic stub merge: no provider was involved.
    expect(pack).toEqual(stubMergePacks(request()));
  });

  it("refuses a body without consent with 403 consent_required", async () => {
    const withoutConsent = body();
    delete withoutConsent.consent;

    const result = await handleStudyPackMerge(
      withoutConsent,
      handlerDeps("stub"),
    );

    expect(result.status).toBe(403);
    expect(errorOf(result)).toMatchObject({
      code: "consent_required",
      message: "Cloud summary consent is required.",
    });
  });

  it("refuses an invalid body with 400 validation_error", async () => {
    const result = await handleStudyPackMerge(
      { ...body(), packs: [] },
      handlerDeps("stub"),
    );

    expect(result.status).toBe(400);
    expect(errorOf(result)).toMatchObject({
      code: "validation_error",
      message: "Invalid study-pack merge request body.",
    });
    expect(errorOf(result).details).toContain(
      "packs: expected between 1 and 50 entries",
    );
  });

  it("returns the pack of the live provider when it cites known segments", async () => {
    const merged = stubMergePacks(request());

    const result = await handleStudyPackMerge(
      body(),
      handlerDeps("live", () => merged),
    );

    expect(result.status).toBe(200);
    expect(result.body).toEqual(merged);
  });

  it("rejects a live provider pack citing an unknown segment with 502", async () => {
    // Typed like a pack, but one entry cites a segment no partial pack cites.
    const unknown: LecturePackV2 = {
      ...PART_ONE,
      important: {
        ...PART_ONE.important,
        homework: [
          note("live-unknown-1", "Cites a segment no partial pack cites.", [
            "seg-999",
          ]),
          ...PART_ONE.important.homework,
        ],
      },
    };

    const result = await handleStudyPackMerge(
      body(),
      handlerDeps("live", () => unknown),
    );

    expect(result.status).toBe(502);
    expect(errorOf(result)).toMatchObject({
      code: "invalid_provider_response",
      message: "The merged study pack failed schema validation.",
    });
    expect(errorOf(result).details).toEqual(
      expect.arrayContaining([expect.stringContaining("unknown segment")]),
    );
  });
});

describe("OpenAiProvider.mergeStudyPacks", () => {
  it("sends the skill's merge instructions as the system message", async () => {
    const requests = fakeChat(answer());

    await new OpenAiProvider(credentials()).mergeStudyPacks(request());

    expect(requests).toHaveLength(1);
    const messages = requests[0].messages;
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toBe(loadStudyPackSkill().merge);
  });

  it("sends the partial packs as plain JSON data in the user message", async () => {
    const requests = fakeChat(answer());

    await new OpenAiProvider(credentials()).mergeStudyPacks(request());

    const messages = requests[0].messages;
    expect(messages[1].role).toBe("user");
    const payload = JSON.parse(messages[1].content) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["packs", "session"]);
    expect(payload.packs).toEqual([PART_ONE, PART_TWO]);
    expect(payload.session).toEqual({ ...SESSION, sourceLanguage: "zh" });

    // The key authenticates the request and never travels in a message.
    expect(requests[0].authorization).toBe(`Bearer ${KEY}`);
    for (const message of messages) {
      expect(message.content).not.toContain(KEY);
    }
  });

  it("rejects an answer that cites a segment no partial pack cites", async () => {
    fakeChat(
      answer({
        important: {
          ...LECTURE_PACK_V2_FIXTURE.important,
          homework: [
            {
              ...LECTURE_PACK_V2_FIXTURE.important.homework[0],
              segmentIds: ["seg-999"],
            },
          ],
        },
      }),
    );

    const error = await rejectionOfCall(
      new OpenAiProvider(credentials()).mergeStudyPacks(request()),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(502);
    expect(error.code).toBe("invalid_provider_response");
    expect(error.message).toBe("The merged study pack failed schema validation.");
    expect(error.details).toEqual(
      expect.arrayContaining([expect.stringContaining("unknown segment")]),
    );
  });

  it("resolves with its own provenance, whatever the model answered with", async () => {
    const store = credentials();
    const requests = fakeChat(
      answer({
        provenance: {
          generator: "local_extractive",
          model: "model-claimed-by-the-answer",
          generatedAt: 0,
        },
      }),
    );

    const merged = await new OpenAiProvider(store).mergeStudyPacks(request());

    // No single partial pack cites every segment the answer cites; only the
    // union of their citations makes the answer valid.
    expect(
      validateLecturePackV2(merged, citedIds([PART_ONE, PART_TWO])),
    ).toEqual({ ok: true, value: merged });
    expect(requests[0].model).toBe(CHAT_MODEL);
    expect(merged.provenance.generator).toBe("cloud");
    expect(merged.provenance.model).toBe(CHAT_MODEL);
    expect(merged.provenance.generatedAt).toBeGreaterThan(0);
  });
});
