/**
 * LecturePack JSON v1: the canonical post-class study pack.
 *
 * Validation is hand-written so the same code runs on device and in tests
 * without a schema library. It is deliberately strict: unknown fields, missing
 * fields and out-of-range counts are rejected with human-readable paths.
 */

/** The only supported schema version string. */
export const LECTURE_PACK_SCHEMA_VERSION = "LecturePack JSON v1";

/** Supported generators for a study pack. */
export type LecturePackGenerator = "cloud" | "local_extractive";

/**
 * Study pack session header.
 *
 * `platform` accepts `"ios"`, `"android"` and `"web"`. The enum was widened
 * in place under the same `LecturePack JSON v1` schema version: every pack
 * that was valid before stays valid, so existing packs need no migration.
 */
export interface LecturePackSession {
  readonly id: string;
  readonly title?: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly platform: "ios" | "android" | "web";
  readonly asrEngine: string;
  /** Source transcript language; older packs omit it and default to `"zh"`. */
  readonly sourceLanguage?: "zh" | "en";
  readonly targetLanguage: "en" | "es" | "zh";
}

/** Study pack summary. */
export interface LecturePackSummary {
  readonly text: string;
  readonly keyPoints: readonly string[];
}

/** Bilingual glossary entry. */
export interface LecturePackGlossaryEntry {
  readonly term: string;
  readonly zh: string;
  readonly en: string;
  readonly es?: string;
  readonly segmentIds: readonly string[];
}

/** Kind of a dated item extracted from the lecture. */
export type LecturePackDateKind = "exam" | "deadline" | "other";

/** Dated item such as an exam or deadline. */
export interface LecturePackDateEntry {
  readonly label: string;
  readonly value: string;
  readonly kind: LecturePackDateKind;
  readonly segmentIds: readonly string[];
}

/** Flashcard generated from the lecture. */
export interface LecturePackFlashcard {
  readonly id: string;
  readonly front: string;
  readonly back: string;
  readonly segmentIds: readonly string[];
}

/** Quiz question with exactly four options. */
export interface LecturePackQuizQuestion {
  readonly id: string;
  readonly question: string;
  readonly options: readonly [string, string, string, string];
  readonly answerIndex: 0 | 1 | 2 | 3;
  readonly explanation?: string;
  readonly segmentIds: readonly string[];
}

/** Off-topic remark captured during the lecture. */
export interface LecturePackOffTopic {
  readonly id: string;
  readonly text: string;
  readonly reason?: string;
  readonly segmentIds: readonly string[];
  readonly startMs?: number;
}

/** Generator metadata. */
export interface LecturePackProvenance {
  readonly generator: LecturePackGenerator;
  readonly model?: string;
  /** Epoch milliseconds at which the pack was generated. */
  readonly generatedAt: number;
}

/** Canonical LecturePack JSON v1 document. */
export interface LecturePackV1 {
  readonly schemaVersion: typeof LECTURE_PACK_SCHEMA_VERSION;
  readonly session: LecturePackSession;
  readonly summary: LecturePackSummary;
  readonly glossary: readonly LecturePackGlossaryEntry[];
  readonly dates: readonly LecturePackDateEntry[];
  readonly flashcards: readonly LecturePackFlashcard[];
  readonly quiz: readonly LecturePackQuizQuestion[];
  readonly offTopic: readonly LecturePackOffTopic[];
  readonly provenance: LecturePackProvenance;
}

/** Result of validating an unknown value. */
export type LecturePackValidation =
  | { readonly ok: true; readonly value: LecturePackV1 }
  | { readonly ok: false; readonly errors: readonly string[] };

type Obj = Record<string, unknown>;

function isPlainObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pathOf(base: string, key: string | number): string {
  if (typeof key === "number") {
    return `${base}[${key}]`;
  }
  return base.length === 0 ? key : `${base}.${key}`;
}

function expectObject(
  value: unknown,
  path: string,
  errors: string[],
): Obj | null {
  if (!isPlainObject(value)) {
    errors.push(`${path.length === 0 ? "value" : path}: expected object`);
    return null;
  }
  return value;
}

function checkKeys(
  obj: Obj,
  base: string,
  required: readonly string[],
  optional: readonly string[],
  errors: string[],
): void {
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      errors.push(`${pathOf(base, key)}: missing required field`);
    }
  }
  for (const key of Object.keys(obj)) {
    if (!required.includes(key) && !optional.includes(key)) {
      errors.push(`${pathOf(base, key)}: unknown field`);
    }
  }
}

function readString(
  obj: Obj,
  key: string,
  base: string,
  errors: string[],
  optional = false,
): string | undefined {
  const value = obj[key];
  const path = pathOf(base, key);
  if (value === undefined) {
    if (!optional) {
      errors.push(`${path}: missing required field`);
    }
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push(`${path}: expected string`);
    return undefined;
  }
  if (value.trim().length === 0) {
    errors.push(`${path}: must not be empty`);
    return undefined;
  }
  return value;
}

function readNumber(
  obj: Obj,
  key: string,
  base: string,
  errors: string[],
  optional = false,
): number | undefined {
  const value = obj[key];
  const path = pathOf(base, key);
  if (value === undefined) {
    if (!optional) {
      errors.push(`${path}: missing required field`);
    }
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push(`${path}: expected finite number`);
    return undefined;
  }
  return value;
}

function readInteger(
  obj: Obj,
  key: string,
  base: string,
  errors: string[],
  optional = false,
): number | undefined {
  const value = readNumber(obj, key, base, errors, optional);
  if (value !== undefined && !Number.isInteger(value)) {
    errors.push(`${pathOf(base, key)}: expected integer`);
    return undefined;
  }
  return value;
}

function readEnum<T extends string>(
  obj: Obj,
  key: string,
  base: string,
  allowed: readonly T[],
  errors: string[],
): T | undefined {
  const value = obj[key];
  const path = pathOf(base, key);
  if (value === undefined) {
    errors.push(`${path}: missing required field`);
    return undefined;
  }
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    errors.push(`${path}: expected one of ${allowed.join(", ")}`);
    return undefined;
  }
  return value as T;
}

function readOptionalEnum<T extends string>(
  obj: Obj,
  key: string,
  base: string,
  allowed: readonly T[],
  errors: string[],
): T | undefined {
  if (obj[key] === undefined) {
    return undefined;
  }
  return readEnum(obj, key, base, allowed, errors);
}

function readArray(
  obj: Obj,
  key: string,
  base: string,
  errors: string[],
): unknown[] | undefined {
  const value = obj[key];
  const path = pathOf(base, key);
  if (value === undefined) {
    errors.push(`${path}: missing required field`);
    return undefined;
  }
  if (!Array.isArray(value)) {
    errors.push(`${path}: expected array`);
    return undefined;
  }
  return value;
}

function readStringArray(
  obj: Obj,
  key: string,
  base: string,
  errors: string[],
): void {
  const value = readArray(obj, key, base, errors);
  if (value === undefined) {
    return;
  }
  value.forEach((item, index) => {
    const path = `${pathOf(base, key)}[${index}]`;
    if (typeof item !== "string") {
      errors.push(`${path}: expected string`);
    } else if (item.trim().length === 0) {
      errors.push(`${path}: must not be empty`);
    }
  });
}

function readSegmentIds(
  obj: Obj,
  base: string,
  errors: string[],
): readonly string[] | undefined {
  const value = readArray(obj, "segmentIds", base, errors);
  if (value === undefined) {
    return undefined;
  }
  if (value.length === 0) {
    errors.push(`${pathOf(base, "segmentIds")}: must contain at least one id`);
  }
  const ids: string[] = [];
  value.forEach((item, index) => {
    const path = `${pathOf(base, "segmentIds")}[${index}]`;
    if (typeof item !== "string") {
      errors.push(`${path}: expected string`);
    } else if (item.trim().length === 0) {
      errors.push(`${path}: must not be empty`);
    } else {
      ids.push(item);
    }
  });
  return ids;
}

function validateSession(value: unknown, errors: string[]): void {
  const obj = expectObject(value, "session", errors);
  if (obj === null) {
    return;
  }
  checkKeys(
    obj,
    "session",
    [
      "id",
      "startedAt",
      "endedAt",
      "durationMs",
      "platform",
      "asrEngine",
      "targetLanguage",
    ],
    ["title", "sourceLanguage"],
    errors,
  );
  readString(obj, "id", "session", errors);
  readString(obj, "title", "session", errors, true);
  readNumber(obj, "startedAt", "session", errors);
  readNumber(obj, "endedAt", "session", errors);
  readNumber(obj, "durationMs", "session", errors);
  readEnum(obj, "platform", "session", ["ios", "android", "web"], errors);
  readString(obj, "asrEngine", "session", errors);
  readOptionalEnum(obj, "sourceLanguage", "session", ["zh", "en"], errors);
  readEnum(obj, "targetLanguage", "session", ["en", "es", "zh"], errors);
}

function validateSummary(value: unknown, errors: string[]): void {
  const obj = expectObject(value, "summary", errors);
  if (obj === null) {
    return;
  }
  checkKeys(obj, "summary", ["text", "keyPoints"], [], errors);
  readString(obj, "text", "summary", errors);
  readStringArray(obj, "keyPoints", "summary", errors);
}

function validateGlossary(value: unknown, errors: string[]): void {
  if (value === undefined) {
    return;
  }
  const entries = readArray({ glossary: value }, "glossary", "", errors);
  if (entries === undefined) {
    return;
  }
  entries.forEach((entry, index) => {
    const base = pathOf("glossary", index);
    const obj = expectObject(entry, base, errors);
    if (obj === null) {
      return;
    }
    checkKeys(obj, base, ["term", "zh", "en", "segmentIds"], ["es"], errors);
    readString(obj, "term", base, errors);
    readString(obj, "zh", base, errors);
    readString(obj, "en", base, errors);
    readString(obj, "es", base, errors, true);
    readSegmentIds(obj, base, errors);
  });
}

function validateDates(value: unknown, errors: string[]): void {
  if (value === undefined) {
    return;
  }
  const entries = readArray({ dates: value }, "dates", "", errors);
  if (entries === undefined) {
    return;
  }
  entries.forEach((entry, index) => {
    const base = pathOf("dates", index);
    const obj = expectObject(entry, base, errors);
    if (obj === null) {
      return;
    }
    checkKeys(obj, base, ["label", "value", "kind", "segmentIds"], [], errors);
    readString(obj, "label", base, errors);
    readString(obj, "value", base, errors);
    readEnum(obj, "kind", base, ["exam", "deadline", "other"], errors);
    readSegmentIds(obj, base, errors);
  });
}

function validateFlashcards(value: unknown, errors: string[]): void {
  if (value === undefined) {
    return;
  }
  const entries = readArray({ flashcards: value }, "flashcards", "", errors);
  if (entries === undefined) {
    return;
  }
  if (entries.length < 10 || entries.length > 20) {
    errors.push("flashcards: expected between 10 and 20 entries");
  }
  entries.forEach((entry, index) => {
    const base = pathOf("flashcards", index);
    const obj = expectObject(entry, base, errors);
    if (obj === null) {
      return;
    }
    checkKeys(obj, base, ["id", "front", "back", "segmentIds"], [], errors);
    readString(obj, "id", base, errors);
    readString(obj, "front", base, errors);
    readString(obj, "back", base, errors);
    readSegmentIds(obj, base, errors);
  });
}

function validateQuiz(value: unknown, errors: string[]): void {
  if (value === undefined) {
    return;
  }
  const entries = readArray({ quiz: value }, "quiz", "", errors);
  if (entries === undefined) {
    return;
  }
  if (entries.length !== 5) {
    errors.push("quiz: expected exactly 5 entries");
  }
  entries.forEach((entry, index) => {
    const base = pathOf("quiz", index);
    const obj = expectObject(entry, base, errors);
    if (obj === null) {
      return;
    }
    checkKeys(
      obj,
      base,
      ["id", "question", "options", "answerIndex", "segmentIds"],
      ["explanation"],
      errors,
    );
    readString(obj, "id", base, errors);
    readString(obj, "question", base, errors);
    const options = readArray(obj, "options", base, errors);
    if (options !== undefined) {
      if (options.length !== 4) {
        errors.push(`${pathOf(base, "options")}: expected exactly 4 options`);
      }
      options.forEach((option, optionIndex) => {
        const path = `${pathOf(base, "options")}[${optionIndex}]`;
        if (typeof option !== "string") {
          errors.push(`${path}: expected string`);
        } else if (option.trim().length === 0) {
          errors.push(`${path}: must not be empty`);
        }
      });
    }
    const answerIndex = readInteger(obj, "answerIndex", base, errors);
    if (
      answerIndex !== undefined &&
      (answerIndex < 0 || answerIndex > 3)
    ) {
      errors.push(`${pathOf(base, "answerIndex")}: expected 0, 1, 2 or 3`);
    }
    readString(obj, "explanation", base, errors, true);
    readSegmentIds(obj, base, errors);
  });
}

function validateOffTopic(value: unknown, errors: string[]): void {
  if (value === undefined) {
    return;
  }
  const entries = readArray({ offTopic: value }, "offTopic", "", errors);
  if (entries === undefined) {
    return;
  }
  entries.forEach((entry, index) => {
    const base = pathOf("offTopic", index);
    const obj = expectObject(entry, base, errors);
    if (obj === null) {
      return;
    }
    checkKeys(obj, base, ["id", "text", "segmentIds"], ["reason", "startMs"], errors);
    readString(obj, "id", base, errors);
    readString(obj, "text", base, errors);
    readString(obj, "reason", base, errors, true);
    readNumber(obj, "startMs", base, errors, true);
    readSegmentIds(obj, base, errors);
  });
}

function validateProvenance(value: unknown, errors: string[]): void {
  const obj = expectObject(value, "provenance", errors);
  if (obj === null) {
    return;
  }
  checkKeys(obj, "provenance", ["generator", "generatedAt"], ["model"], errors);
  readEnum(
    obj,
    "generator",
    "provenance",
    ["cloud", "local_extractive"],
    errors,
  );
  readString(obj, "model", "provenance", errors, true);
  readNumber(obj, "generatedAt", "provenance", errors);
}

/**
 * Strictly validates an unknown value as a LecturePack JSON v1 document.
 * Never throws; returns every discovered error with a dotted path.
 */
export function validateLecturePack(value: unknown): LecturePackValidation {
  const errors: string[] = [];
  const root = expectObject(value, "", errors);
  if (root === null) {
    return { ok: false, errors };
  }

  checkKeys(
    root,
    "",
    [
      "schemaVersion",
      "session",
      "summary",
      "glossary",
      "dates",
      "flashcards",
      "quiz",
      "offTopic",
      "provenance",
    ],
    [],
    errors,
  );

  const schemaVersion = readString(root, "schemaVersion", "", errors);
  if (
    schemaVersion !== undefined &&
    schemaVersion !== LECTURE_PACK_SCHEMA_VERSION
  ) {
    errors.push(
      `schemaVersion: expected "${LECTURE_PACK_SCHEMA_VERSION}"`,
    );
  }

  validateSession(root.session, errors);
  validateSummary(root.summary, errors);
  validateGlossary(root.glossary, errors);
  validateDates(root.dates, errors);
  validateFlashcards(root.flashcards, errors);
  validateQuiz(root.quiz, errors);
  validateOffTopic(root.offTopic, errors);
  validateProvenance(root.provenance, errors);

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: value as LecturePackV1 };
}

/** Parses JSON text and validates it as a LecturePack JSON v1 document. */
export function parseLecturePack(json: string): LecturePackValidation {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`value: invalid JSON (${message})`] };
  }
  return validateLecturePack(value);
}

/** Serializes a study pack to deterministic JSON text. */
export function serializeLecturePack(pack: LecturePackV1): string {
  return JSON.stringify(pack);
}
