/**
 * LecturePack JSON v2: the post-class study pack in three sections.
 *
 * v2 drops the flashcards and the quiz of v1 and grounds every study note in
 * the transcript segments it comes from. The three sections are:
 *
 * - `important`: information that matters for the student, such as homework,
 *   exams and the topics the lecturer signalled.
 * - `classContent`: what was explained in class, with its glossary.
 * - `extra`: remarks that are not important for study.
 *
 * Validation is hand-written so the same code runs on device and in tests
 * without a schema library. It is deliberately strict: unknown fields, missing
 * fields and out-of-range counts are rejected with human-readable paths. The
 * file is self-contained on purpose and shares no code with any other module.
 */

/** The only supported schema version string. */
export const LECTURE_PACK_V2_SCHEMA_VERSION = "LecturePack JSON v2";

/** Platform that recorded the session. */
export type LecturePackV2Platform = "ios" | "android" | "web";

/**
 * Study pack session header.
 *
 * `title` and `sourceLanguage` are optional because not every recorder stores
 * them.
 */
export interface LecturePackV2Session {
  /** Identifier of the recording session. */
  id: string;
  /** User-facing title of the session. */
  title?: string;
  /** Epoch milliseconds at which the session started. */
  startedAt: number;
  /** Epoch milliseconds at which the session ended. */
  endedAt: number;
  /** Length of the session in milliseconds. */
  durationMs: number;
  /** Platform the session was recorded on. */
  platform: LecturePackV2Platform;
  /** Speech recognition engine that produced the transcript. */
  asrEngine: string;
  /** Language the lecture was spoken in. */
  sourceLanguage?: "zh" | "en";
  /** Language the study pack is written for. */
  targetLanguage: "en" | "es" | "zh";
}

/** A study note that cites the transcript segments it comes from. */
export interface LecturePackV2Note {
  id: string;
  text: string;
  /** Date as the lecturer gave it, such as "2026-01-08" or "next Friday". */
  date?: string;
  /** Ids of the transcript segments the note is grounded in. */
  segmentIds: readonly string[];
}

/** A term from the lecture with its translations. */
export interface LecturePackV2GlossaryEntry {
  id: string;
  /** The term as it was said in the lecture. */
  term: string;
  /** The term in Chinese. */
  zh: string;
  /** The term in English; absent when it is not available. */
  en?: string;
  /** The term in Spanish; absent when it is not available. */
  es?: string;
  /** Ids of the transcript segments the entry comes from. */
  segmentIds: readonly string[];
}

/** Section `important`: the information a student must not miss. */
export interface LecturePackV2Important {
  /** Homework assigned during the lecture. */
  homework: readonly LecturePackV2Note[];
  /** Exams and other graded events announced during the lecture. */
  exams: readonly LecturePackV2Note[];
  /** Topics the lecturer signalled as important. */
  highlighted: readonly LecturePackV2Note[];
}

/** Section `classContent`: what was explained in class. */
export interface LecturePackV2ClassContent {
  /** Short title of the main subject of the lecture. */
  topic: string;
  /** Prose summary of the lecture. */
  summary: string;
  /** The ideas a student should remember, each tied to its segments. */
  keyPoints: readonly LecturePackV2Note[];
  /** Technical terms explained during the lecture. */
  glossary: readonly LecturePackV2GlossaryEntry[];
}

/** Generator metadata. */
export interface LecturePackV2Provenance {
  generator: "cloud" | "local_extractive";
  /** Model that produced the pack, when it has a name. */
  model?: string;
  /** Epoch milliseconds at which the pack was generated. */
  generatedAt: number;
}

/** Generator that produced a pack: the cloud or the on-device provider. */
export type LecturePackGenerator = LecturePackV2Provenance["generator"];

/**
 * Canonical LecturePack JSON v2 document.
 *
 * Next to the three sections it carries `extra`: remarks that are not
 * important for study, kept apart so the study screens can leave them out.
 */
export interface LecturePackV2 {
  schemaVersion: typeof LECTURE_PACK_V2_SCHEMA_VERSION;
  session: LecturePackV2Session;
  important: LecturePackV2Important;
  classContent: LecturePackV2ClassContent;
  extra: readonly LecturePackV2Note[];
  provenance: LecturePackV2Provenance;
}

/** Result of validating an unknown value. */
export type LecturePackV2Validation =
  | { readonly ok: true; readonly value: LecturePackV2 }
  | { readonly ok: false; readonly errors: readonly string[] };

/** Most notes a list may hold when the list is allowed to be empty. */
const MAX_NOTES = 40;
/** Fewest key points a pack must hold. */
const MIN_KEY_POINTS = 1;
/** Most key points a pack may hold. */
const MAX_KEY_POINTS = 8;
/** Longest allowed note text, in characters. */
const MAX_NOTE_TEXT_LENGTH = 600;
/** Longest allowed note date, in characters. */
const MAX_NOTE_DATE_LENGTH = 80;
/** Longest allowed class topic, in characters. */
const MAX_TOPIC_LENGTH = 300;
/** Longest allowed class summary, in characters. */
const MAX_SUMMARY_LENGTH = 4000;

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

/** Reads a string that must also stay within `maxLength` characters. */
function readBoundedString(
  obj: Obj,
  key: string,
  base: string,
  maxLength: number,
  errors: string[],
  optional = false,
): void {
  const value = readString(obj, key, base, errors, optional);
  if (value !== undefined && value.length > maxLength) {
    errors.push(`${pathOf(base, key)}: expected at most ${maxLength} characters`);
  }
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

/** Reports when a list of `length` items falls outside `min` to `max`. */
function checkListLength(
  length: number,
  min: number,
  max: number,
  path: string,
  errors: string[],
): void {
  if (min === 0) {
    if (length > max) {
      errors.push(`${path}: expected at most ${max} entries`);
    }
    return;
  }
  if (length < min || length > max) {
    errors.push(`${path}: expected between ${min} and ${max} entries`);
  }
}

function readSegmentIds(
  obj: Obj,
  base: string,
  knownSegmentIds: ReadonlySet<string> | undefined,
  errors: string[],
): void {
  const value = readArray(obj, "segmentIds", base, errors);
  if (value === undefined) {
    return;
  }
  const path = pathOf(base, "segmentIds");
  if (value.length === 0) {
    errors.push(`${path}: must contain at least one id`);
  }
  value.forEach((item, index) => {
    const itemPath = `${path}[${index}]`;
    if (typeof item !== "string") {
      errors.push(`${itemPath}: expected string`);
    } else if (item.trim().length === 0) {
      errors.push(`${itemPath}: must not be empty`);
    } else if (knownSegmentIds !== undefined && !knownSegmentIds.has(item)) {
      errors.push(`${path}: unknown segment ${item}`);
    }
  });
}

function validateNote(
  value: unknown,
  base: string,
  knownSegmentIds: ReadonlySet<string> | undefined,
  errors: string[],
): void {
  const obj = expectObject(value, base, errors);
  if (obj === null) {
    return;
  }
  checkKeys(obj, base, ["id", "text", "segmentIds"], ["date"], errors);
  readString(obj, "id", base, errors);
  readBoundedString(obj, "text", base, MAX_NOTE_TEXT_LENGTH, errors);
  readBoundedString(obj, "date", base, MAX_NOTE_DATE_LENGTH, errors, true);
  readSegmentIds(obj, base, knownSegmentIds, errors);
}

function readNoteList(
  obj: Obj,
  key: string,
  base: string,
  min: number,
  max: number,
  knownSegmentIds: ReadonlySet<string> | undefined,
  errors: string[],
): void {
  const notes = readArray(obj, key, base, errors);
  if (notes === undefined) {
    return;
  }
  const path = pathOf(base, key);
  checkListLength(notes.length, min, max, path, errors);
  notes.forEach((note, index) => {
    validateNote(note, `${path}[${index}]`, knownSegmentIds, errors);
  });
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

function validateImportant(
  value: unknown,
  knownSegmentIds: ReadonlySet<string> | undefined,
  errors: string[],
): void {
  const obj = expectObject(value, "important", errors);
  if (obj === null) {
    return;
  }
  const lists = ["homework", "exams", "highlighted"];
  checkKeys(obj, "important", lists, [], errors);
  for (const key of lists) {
    readNoteList(obj, key, "important", 0, MAX_NOTES, knownSegmentIds, errors);
  }
}

function validateClassContent(
  value: unknown,
  knownSegmentIds: ReadonlySet<string> | undefined,
  errors: string[],
): void {
  const obj = expectObject(value, "classContent", errors);
  if (obj === null) {
    return;
  }
  checkKeys(
    obj,
    "classContent",
    ["topic", "summary", "keyPoints", "glossary"],
    [],
    errors,
  );
  readBoundedString(obj, "topic", "classContent", MAX_TOPIC_LENGTH, errors);
  readBoundedString(obj, "summary", "classContent", MAX_SUMMARY_LENGTH, errors);
  readNoteList(
    obj,
    "keyPoints",
    "classContent",
    MIN_KEY_POINTS,
    MAX_KEY_POINTS,
    knownSegmentIds,
    errors,
  );
  readGlossary(obj, knownSegmentIds, errors);
}

function readGlossary(
  obj: Obj,
  knownSegmentIds: ReadonlySet<string> | undefined,
  errors: string[],
): void {
  const entries = readArray(obj, "glossary", "classContent", errors);
  if (entries === undefined) {
    return;
  }
  const path = pathOf("classContent", "glossary");
  checkListLength(entries.length, 0, MAX_NOTES, path, errors);
  entries.forEach((entry, index) => {
    const base = `${path}[${index}]`;
    const entryObj = expectObject(entry, base, errors);
    if (entryObj === null) {
      return;
    }
    checkKeys(
      entryObj,
      base,
      ["id", "term", "zh", "segmentIds"],
      ["en", "es"],
      errors,
    );
    readString(entryObj, "id", base, errors);
    readString(entryObj, "term", base, errors);
    readString(entryObj, "zh", base, errors);
    readString(entryObj, "en", base, errors, true);
    readString(entryObj, "es", base, errors, true);
    readSegmentIds(entryObj, base, knownSegmentIds, errors);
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
  const generatedAt = readNumber(obj, "generatedAt", "provenance", errors);
  if (generatedAt !== undefined && generatedAt < 0) {
    errors.push("provenance.generatedAt: expected a number of at least 0");
  }
}

/**
 * Strictly validates an unknown value as a LecturePack JSON v2 document.
 *
 * Never throws; returns every discovered error with a dotted path, each
 * distinct message once. When `segmentIds` is given, every segment a note or
 * glossary entry cites must belong to it.
 */
export function validateLecturePackV2(
  candidate: unknown,
  segmentIds?: ReadonlySet<string>,
): LecturePackV2Validation {
  const errors: string[] = [];
  const root = expectObject(candidate, "", errors);
  if (root === null) {
    return { ok: false, errors };
  }

  checkKeys(
    root,
    "",
    ["schemaVersion", "session", "important", "classContent", "extra", "provenance"],
    [],
    errors,
  );

  const schemaVersion = readString(root, "schemaVersion", "", errors);
  if (
    schemaVersion !== undefined &&
    schemaVersion !== LECTURE_PACK_V2_SCHEMA_VERSION
  ) {
    errors.push(`schemaVersion: expected "${LECTURE_PACK_V2_SCHEMA_VERSION}"`);
  }

  validateSession(root.session, errors);
  validateImportant(root.important, segmentIds, errors);
  validateClassContent(root.classContent, segmentIds, errors);
  readNoteList(root, "extra", "", 0, MAX_NOTES, segmentIds, errors);
  validateProvenance(root.provenance, errors);

  // A missing key is reported by `checkKeys` and again by the reader of its
  // field; each distinct message is kept once.
  const distinct = [...new Set(errors)];
  if (distinct.length > 0) {
    return { ok: false, errors: distinct };
  }
  return { ok: true, value: candidate as LecturePackV2 };
}

/** Parses JSON text and validates it as a LecturePack JSON v2 document. */
export function parseLecturePackV2(
  raw: string,
  segmentIds?: ReadonlySet<string>,
): LecturePackV2Validation {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, errors: ["pack: not valid JSON"] };
  }
  return validateLecturePackV2(value, segmentIds);
}

/**
 * Copy of `value` that holds `keys` in that order.
 *
 * A key without a value (`undefined`) is left out, like JSON leaves out an
 * optional key that is not set.
 */
function pickKeys<T extends object>(
  value: T,
  keys: readonly (keyof T & string)[],
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    const item: unknown = value[key];
    if (item !== undefined) {
      picked[key] = item;
    }
  }
  return picked;
}

/** `note` as a plain object with its keys in schema order. */
function noteInSchemaOrder(note: LecturePackV2Note): Record<string, unknown> {
  return pickKeys(note, ["id", "text", "date", "segmentIds"]);
}

/** `entry` as a plain object with its keys in schema order. */
function glossaryEntryInSchemaOrder(
  entry: LecturePackV2GlossaryEntry,
): Record<string, unknown> {
  return pickKeys(entry, ["id", "term", "zh", "en", "es", "segmentIds"]);
}

/** `pack` as plain objects with every key in schema order. */
function packInSchemaOrder(pack: LecturePackV2): Record<string, unknown> {
  const { classContent, important } = pack;
  return {
    schemaVersion: pack.schemaVersion,
    session: pickKeys(pack.session, [
      "id",
      "title",
      "startedAt",
      "endedAt",
      "durationMs",
      "platform",
      "asrEngine",
      "sourceLanguage",
      "targetLanguage",
    ]),
    important: {
      homework: important.homework.map(noteInSchemaOrder),
      exams: important.exams.map(noteInSchemaOrder),
      highlighted: important.highlighted.map(noteInSchemaOrder),
    },
    classContent: {
      topic: classContent.topic,
      summary: classContent.summary,
      keyPoints: classContent.keyPoints.map(noteInSchemaOrder),
      glossary: classContent.glossary.map(glossaryEntryInSchemaOrder),
    },
    extra: pack.extra.map(noteInSchemaOrder),
    provenance: pickKeys(pack.provenance, [
      "generator",
      "model",
      "generatedAt",
    ]),
  };
}

/**
 * Serializes a pack to deterministic LecturePack JSON v2 text.
 *
 * The text is indented by two spaces and ends with a newline. Every object
 * key is written in schema order whatever its order in memory, an optional
 * key is written only when it has a value and arrays keep their order, so
 * packs with the same content always produce the same text.
 */
export function serializeLecturePackV2(pack: LecturePackV2): string {
  return `${JSON.stringify(packInSchemaOrder(pack), null, 2)}\n`;
}
