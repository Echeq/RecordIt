import { describe, expect, it } from "@jest/globals";

import {
  parseLecturePack,
  serializeLecturePack,
  validateLecturePack,
} from "../lecturepack";
import { makeValidLecturePack } from "./fixtures/lecture-pack";

function cloneValue(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(makeValidLecturePack())) as Record<
    string,
    unknown
  >;
}

function objectSection(
  value: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  return value[key] as Record<string, unknown>;
}

function arraySection(
  value: Record<string, unknown>,
  key: string,
): Record<string, unknown>[] {
  return value[key] as Record<string, unknown>[];
}

function expectInvalid(value: unknown, path: string): void {
  const result = validateLecturePack(value);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.errors.some((error) => error.startsWith(path))).toBe(true);
  }
}

describe("LecturePack JSON v1", () => {
  it("round-trips a valid fixture", () => {
    const pack = makeValidLecturePack();
    const result = parseLecturePack(serializeLecturePack(pack));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(pack);
    }
  });

  it("accepts sourceLanguage en and targetLanguage zh", () => {
    const value = cloneValue();
    const session = objectSection(value, "session");
    session.sourceLanguage = "en";
    session.targetLanguage = "zh";
    const result = validateLecturePack(value);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.session.sourceLanguage).toBe("en");
      expect(result.value.session.targetLanguage).toBe("zh");
    }
  });

  it("accepts a pack that omits the optional sourceLanguage", () => {
    const value = cloneValue();
    delete objectSection(value, "session").sourceLanguage;
    expect(validateLecturePack(value).ok).toBe(true);
  });

  it("accepts a session recorded on the web", () => {
    const value = cloneValue();
    objectSection(value, "session").platform = "web";
    const result = validateLecturePack(value);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.session.platform).toBe("web");
    }
  });

  it("rejects an unknown session platform", () => {
    const value = cloneValue();
    objectSection(value, "session").platform = "windows";
    expectInvalid(value, "session.platform");
  });

  it("rejects a schema version mismatch", () => {
    const value = cloneValue();
    value.schemaVersion = "LecturePack JSON v0";
    expectInvalid(value, "schemaVersion");
  });

  it("rejects a missing summary text", () => {
    const value = cloneValue();
    delete objectSection(value, "summary").text;
    expectInvalid(value, "summary.text");
  });

  it("rejects a flashcard count outside 10..20", () => {
    const value = cloneValue();
    arraySection(value, "flashcards").pop();
    expectInvalid(value, "flashcards");
  });

  it("rejects a quiz that does not have exactly five questions", () => {
    const value = cloneValue();
    arraySection(value, "quiz").pop();
    expectInvalid(value, "quiz");
  });

  it("rejects an out-of-range quiz answer index", () => {
    const value = cloneValue();
    arraySection(value, "quiz")[0].answerIndex = 4;
    expectInvalid(value, "quiz[0].answerIndex");
  });

  it("rejects an empty citation list", () => {
    const value = cloneValue();
    arraySection(value, "glossary")[0].segmentIds = [];
    expectInvalid(value, "glossary[0].segmentIds");
  });
});
