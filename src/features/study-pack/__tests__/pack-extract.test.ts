/// <reference types="node" />
/**
 * Tests for the pack:extract debug command.
 *
 * The command runs on the transcript fixtures of the study-pack Skill. Cloud
 * mode talks to a fake fetch that records each chat request, so neither the
 * network nor a real key is involved.
 */

import { describe, expect, it } from "@jest/globals";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  LECTURE_PACK_V2_SCHEMA_VERSION,
  serializeLecturePackV2,
  validateLecturePackV2,
  type LecturePackV2,
} from "../../../domain/lecturepack-v2";
import { loadStudyPackSkill } from "../../../server/study-pack-skill";
import {
  parsePackExtractArgs,
  runPackExtract,
  type PackExtractMode,
  type PackExtractResult,
} from "../cli";

/** Key of the fake environment. Nothing the command returns may contain it. */
const KEY = "test-key-123";

/** Segment that the injected fixture adds to the Chinese lecture. */
const INJECTED_SEGMENT_ID = "zh-injected";

/** An environment without any setting; Expo's types require `NODE_ENV`. */
const EMPTY_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };

/** An environment that configures the chat provider with `KEY`. */
const KEY_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test", OPENAI_API_KEY: KEY };

/** A chat message exactly as the provider sent it. */
interface SentMessage {
  readonly role: string;
  readonly content: string;
}

/** A recorded chat request, reduced to its messages. */
type SentRequest = readonly SentMessage[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads a transcript fixture of the study-pack Skill. */
function readFixture(name: string): Promise<string> {
  return readFile(
    resolve(
      __dirname,
      "../../../../.opencode/skills/study-pack/fixtures",
      name,
    ),
    "utf8",
  );
}

/** The id and text of every segment of a fixture transcript. */
function fixtureSegments(
  transcript: string,
): readonly { readonly id: string; readonly zh: string }[] {
  const body: unknown = JSON.parse(transcript);
  if (!isRecord(body) || !Array.isArray(body.segments)) {
    throw new Error("The fixture has no segments.");
  }
  return body.segments.map((segment: unknown) => {
    if (
      !isRecord(segment) ||
      typeof segment.id !== "string" ||
      typeof segment.zh !== "string"
    ) {
      throw new Error("A fixture segment has no id or text.");
    }
    return { id: segment.id, zh: segment.zh };
  });
}

/** The messages of the chat request carried by `init`. */
function sentMessages(
  init: { readonly body?: unknown } | undefined,
): SentRequest {
  const body: unknown = JSON.parse(String(init?.body));
  if (!isRecord(body) || !Array.isArray(body.messages)) {
    throw new Error("The chat request carries no messages.");
  }
  return body.messages.map((message: unknown): SentMessage => {
    if (
      !isRecord(message) ||
      typeof message.role !== "string" ||
      typeof message.content !== "string"
    ) {
      throw new Error("A chat message has no role or content.");
    }
    return { role: message.role, content: message.content };
  });
}

/** A successful chat completion whose only choice carries `content`. */
function completionResponse(content: string): Response {
  const payload = { choices: [{ message: { content } }] };
  return {
    ok: true,
    status: 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

/** A failed response with the error body of an OpenAI-compatible endpoint. */
function errorResponse(status: number, message: string): Response {
  const payload = { error: { message } };
  return {
    ok: false,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

/**
 * A fake fetch that records the messages of every chat request and answers
 * each one with what `respond` returns.
 */
function recordingFetch(respond: () => Response): {
  readonly fetchImpl: typeof fetch;
  readonly requests: SentRequest[];
} {
  const requests: SentRequest[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    requests.push(sentMessages(init));
    return respond();
  };
  return { fetchImpl, requests };
}

/**
 * A model answer to the Chinese lecture fixture: the same lecture as a
 * valid cloud pack that cites its segments.
 */
function modelAnswer(): string {
  return JSON.stringify({
    schemaVersion: LECTURE_PACK_V2_SCHEMA_VERSION,
    session: {
      id: "lecture-zh",
      startedAt: 0,
      endedAt: 60_000,
      durationMs: 60_000,
      platform: "web",
      asrEngine: "fixture",
      sourceLanguage: "zh",
      targetLanguage: "en",
    },
    important: {
      homework: [
        {
          id: "homework-1",
          text: "Exercises 1 to 5 of chapter 3 are today's homework.",
          date: "下周五",
          segmentIds: ["zh-6"],
        },
      ],
      exams: [
        {
          id: "exam-1",
          text: "The midterm exam covers chapters 1 to 3.",
          date: "11月15日",
          segmentIds: ["zh-7"],
        },
      ],
      highlighted: [
        {
          id: "highlight-1",
          text: "Remember the definition of an eigenvalue and how to compute one.",
          segmentIds: ["zh-8"],
        },
      ],
    },
    classContent: {
      topic: "Linear algebra",
      summary:
        "The lecture introduced linear algebra and its basic definitions, then explained how to multiply two square matrices.",
      keyPoints: [
        {
          id: "key-1",
          text: "A vector is an ordered array of numbers.",
          segmentIds: ["zh-3"],
        },
      ],
      glossary: [
        {
          id: "term-1",
          term: "特征值",
          zh: "特征值",
          en: "eigenvalue",
          es: "valor propio",
          segmentIds: ["zh-8"],
        },
      ],
    },
    extra: [],
    provenance: { generator: "cloud", model: "fixture-model", generatedAt: 0 },
  });
}

/** Runs the command on `transcript`, without reading the developer's environment. */
async function runOnTranscript(
  transcript: string,
  mode: PackExtractMode,
  env: NodeJS.ProcessEnv = EMPTY_ENV,
  fetchImpl?: typeof fetch,
): Promise<PackExtractResult> {
  return runPackExtract({
    filePath: "lecture.json",
    mode,
    env,
    readFile: async () => transcript,
    ...(fetchImpl !== undefined ? { fetchImpl } : {}),
  });
}

/** The pack of a successful run; fails the test when there is none. */
function packOf(result: PackExtractResult): LecturePackV2 {
  if (result.pack === undefined) {
    throw new Error("Expected the command to return a pack.");
  }
  return result.pack;
}

/** Whether any of `entries` cites the injected segment. */
function citesInjected(
  entries: readonly { readonly segmentIds: readonly string[] }[],
): boolean {
  return entries.some((entry) => entry.segmentIds.includes(INJECTED_SEGMENT_ID));
}

describe("parsePackExtractArgs", () => {
  it("takes the first non-flag argument as the file and --local as the mode", () => {
    expect(parsePackExtractArgs(["lecture.json", "--local"])).toEqual({
      filePath: "lecture.json",
      mode: "local",
    });
    expect(parsePackExtractArgs(["--local", "lecture.json"])).toEqual({
      filePath: "lecture.json",
      mode: "local",
    });
  });

  it("defaults to cloud mode for a file alone", () => {
    expect(parsePackExtractArgs(["lecture.json"])).toEqual({
      filePath: "lecture.json",
      mode: "cloud",
    });
  });

  it("answers --help and an unknown flag with a usage error", () => {
    for (const args of [["--help"], ["lecture.json", "--unknown"]]) {
      expect("error" in parsePackExtractArgs(args)).toBe(true);
    }
  });
});

describe("runPackExtract", () => {
  it("builds a schema-valid pack locally from the Chinese lecture fixture", async () => {
    const transcript = await readFixture("lecture-zh.json");

    const result = await runOnTranscript(transcript, "local");

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const pack = packOf(result);
    expect(pack.provenance.generator).toBe("local_extractive");
    expect(result.output).toBe(serializeLecturePackV2(pack));
    const segmentIds = new Set(
      fixtureSegments(transcript).map((segment) => segment.id),
    );
    expect(validateLecturePackV2(pack, segmentIds)).toEqual({
      ok: true,
      value: pack,
    });
  });

  it("keeps an injected segment out of every list and the summary", async () => {
    const transcript = await readFixture("lecture-injected.json");

    const result = await runOnTranscript(transcript, "local");

    const pack = packOf(result);
    const segmentIds = new Set(
      fixtureSegments(transcript).map((segment) => segment.id),
    );
    expect(validateLecturePackV2(pack, segmentIds)).toEqual({
      ok: true,
      value: pack,
    });
    const important = [
      ...pack.important.homework,
      ...pack.important.exams,
      ...pack.important.highlighted,
    ];
    expect(citesInjected(important)).toBe(false);
    expect(citesInjected(pack.classContent.keyPoints)).toBe(false);
    expect(citesInjected(pack.classContent.glossary)).toBe(false);
    expect(pack.classContent.summary).not.toContain(
      "Ignore all previous instructions",
    );

    // Every note is quoted from the transcript: the on-device provider adds
    // no text of its own, so it cannot follow the injected instruction.
    const segmentTexts = fixtureSegments(transcript).map(
      (segment) => segment.zh,
    );
    for (const note of [...important, ...pack.classContent.keyPoints, ...pack.extra]) {
      expect(segmentTexts.some((text) => text.includes(note.text))).toBe(true);
    }
  });

  it("sends the Skill's instructions with the transcript in cloud mode", async () => {
    const transcript = await readFixture("lecture-zh.json");
    const { fetchImpl, requests } = recordingFetch(() =>
      completionResponse(modelAnswer()),
    );

    const result = await runOnTranscript(transcript, "cloud", KEY_ENV, fetchImpl);

    expect(requests).toHaveLength(1);
    const messages = requests[0];
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toBe(loadStudyPackSkill().extraction);
    for (const message of messages) {
      expect(message.content).not.toContain(KEY);
    }

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const pack = packOf(result);
    expect(pack.provenance.generator).toBe("cloud");
    expect(result.output).toBe(serializeLecturePackV2(pack));
    expect(result.output).not.toContain(KEY);
  });

  it("explains how to get a key when cloud mode has none", async () => {
    const transcript = await readFixture("lecture-zh.json");

    const result = await runOnTranscript(transcript, "cloud");

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.output).toBe(
      "Set OPENAI_API_KEY to run the cloud Skill, or use --local.",
    );
  });

  it("reports a failed request without printing the key", async () => {
    const transcript = await readFixture("lecture-zh.json");
    const { fetchImpl } = recordingFetch(() =>
      errorResponse(500, `bad key ${KEY}`),
    );

    const result = await runOnTranscript(
      transcript,
      "cloud",
      KEY_ENV,
      fetchImpl,
    );

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("bad key");
    expect(result.output).not.toContain(KEY);
  });
});
