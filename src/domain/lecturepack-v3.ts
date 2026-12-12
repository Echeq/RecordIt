import {
  validateLecturePackV2,
  type LecturePackV2,
  type LecturePackV2Provenance,
} from "./lecturepack-v2";

export const LECTURE_PACK_V3_SCHEMA_VERSION = "LecturePack JSON v3";
export type StudyPackLanguage = "zh" | "en";
export interface Evidence {
  segmentIds: readonly string[];
  basis: "lecture" | "ai_explanation" | "uncertain";
}
export interface TeachingSection extends Evidence {
  id: string;
  title: string;
  explanation: string;
  commonMistakes: readonly string[];
}
export interface KeyConcept extends Evidence {
  id: string;
  term: string;
  explanation: string;
}
export interface Reminder {
  id: string;
  category: "homework" | "exam" | "grading" | "materials" | "administrative";
  title: string;
  details: string;
  date?: string;
  percentage?: number;
  tentative: boolean;
  segmentIds: readonly string[];
}
export interface WorkedStep extends Evidence {
  explanation: string;
  formulaLatex?: string;
}
export interface ClassroomExample extends Evidence {
  id: string;
  kind: "example" | "formula" | "derivation" | "experiment" | "code";
  title: string;
  problem: string;
  given: readonly string[];
  goal: string;
  method: string;
  steps: readonly WorkedStep[];
  formulaLatex?: string;
  finalAnswer?: string;
  commonMistakes: readonly string[];
  uncertaintyNote?: string;
}
export interface LecturePackV3 {
  schemaVersion: "LecturePack JSON v3";
  session: Omit<LecturePackV2["session"], "targetLanguage"> & {
    sourceLanguage: "zh" | "en";
    studyPackLanguage: StudyPackLanguage;
  };
  courseSummary: {
    topic: string;
    overview: string;
    segmentIds: readonly string[];
    sections: readonly TeachingSection[];
    keyConcepts: readonly KeyConcept[];
  };
  reminders: readonly Reminder[];
  classroomExamples: readonly ClassroomExample[];
  provenance: LecturePackV2Provenance;
}
export type LecturePack = LecturePackV2 | LecturePackV3;
type Result<T> =
  { ok: true; value: T } | { ok: false; errors: readonly string[] };
type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Strict, shared Web/Native/server validation. Unknown keys and invented citations fail. */
export function validateLecturePackV3(
  input: unknown,
  knownIds?: ReadonlySet<string>,
): Result<LecturePackV3> {
  const errors: string[] = [],
    ids = new Set<string>();
  function shape(
    v: unknown,
    path: string,
    required: string[],
    optional: string[] = [],
  ): Obj {
    if (!object(v)) {
      errors.push(`${path}: expected object`);
      return {};
    }
    for (const key of required)
      if (!(key in v)) errors.push(`${path}.${key}: required`);
    for (const key of Object.keys(v))
      if (![...required, ...optional].includes(key))
        errors.push(`${path}.${key}: unknown field`);
    return v;
  }
  function text(v: unknown, path: string, max = 20000) {
    if (typeof v !== "string" || !v.trim() || v.length > max)
      errors.push(`${path}: expected non-empty string (max ${max})`);
  }
  function number(v: unknown, path: string) {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0)
      errors.push(`${path}: expected non-negative finite number`);
  }
  function list(v: unknown, path: string): unknown[] {
    if (!Array.isArray(v) || v.length > 1000) {
      errors.push(`${path}: expected array (max 1000)`);
      return [];
    }
    return v;
  }
  function citations(v: unknown, path: string) {
    const values = list(v, path);
    if (!values.length) errors.push(`${path}: at least one source required`);
    const seen = new Set<unknown>();
    for (const id of values) {
      text(id, path, 200);
      if (seen.has(id)) errors.push(`${path}: duplicate source`);
      seen.add(id);
      if (typeof id === "string" && knownIds && !knownIds.has(id))
        errors.push(`${path}: unknown segment ${id}`);
    }
  }
  function evidence(v: Obj, path: string) {
    citations(v.segmentIds, `${path}.segmentIds`);
    if (!["lecture", "ai_explanation", "uncertain"].includes(String(v.basis)))
      errors.push(`${path}.basis: invalid`);
  }
  function unique(v: unknown, path: string) {
    text(v, path, 200);
    if (typeof v === "string") {
      if (ids.has(v)) errors.push(`${path}: duplicate id`);
      ids.add(v);
    }
  }
  function strings(v: unknown, path: string) {
    list(v, path).forEach((s, i) => text(s, `${path}[${i}]`));
  }
  const pack = shape(input, "pack", [
    "schemaVersion",
    "session",
    "courseSummary",
    "reminders",
    "classroomExamples",
    "provenance",
  ]);
  if (pack.schemaVersion !== LECTURE_PACK_V3_SCHEMA_VERSION)
    errors.push("schemaVersion: expected LecturePack JSON v3");
  const session = shape(
    pack.session,
    "session",
    [
      "id",
      "startedAt",
      "endedAt",
      "durationMs",
      "platform",
      "asrEngine",
      "sourceLanguage",
      "studyPackLanguage",
    ],
    ["title"],
  );
  text(session.id, "session.id", 200);
  text(session.asrEngine, "session.asrEngine", 200);
  if (session.title !== undefined) text(session.title, "session.title", 500);
  ["startedAt", "endedAt", "durationMs"].forEach((key) =>
    number(session[key], `session.${key}`),
  );
  if (
    typeof session.startedAt === "number" &&
    typeof session.endedAt === "number" &&
    session.endedAt < session.startedAt
  )
    errors.push("session.endedAt: before startedAt");
  if (!["ios", "android", "web"].includes(String(session.platform)))
    errors.push("session.platform: invalid");
  if (!["zh", "en"].includes(String(session.sourceLanguage)))
    errors.push("session.sourceLanguage: invalid");
  if (!["zh", "en"].includes(String(session.studyPackLanguage)))
    errors.push("session.studyPackLanguage: invalid");
  const summary = shape(pack.courseSummary, "courseSummary", [
    "topic",
    "overview",
    "segmentIds",
    "sections",
    "keyConcepts",
  ]);
  text(summary.topic, "courseSummary.topic", 500);
  text(summary.overview, "courseSummary.overview");
  citations(summary.segmentIds, "courseSummary.segmentIds");
  if (Array.isArray(summary.sections) && summary.sections.length === 0)
    errors.push(
      "courseSummary.sections: at least one teaching section required",
    );
  list(summary.sections, "courseSummary.sections").forEach((value, i) => {
    const path = `courseSummary.sections[${i}]`;
    const v = shape(value, path, [
      "id",
      "title",
      "explanation",
      "commonMistakes",
      "segmentIds",
      "basis",
    ]);
    unique(v.id, `${path}.id`);
    text(v.title, `${path}.title`);
    text(v.explanation, `${path}.explanation`);
    strings(v.commonMistakes, `${path}.commonMistakes`);
    evidence(v, path);
  });
  list(summary.keyConcepts, "courseSummary.keyConcepts").forEach((value, i) => {
    const path = `courseSummary.keyConcepts[${i}]`;
    const v = shape(value, path, [
      "id",
      "term",
      "explanation",
      "segmentIds",
      "basis",
    ]);
    unique(v.id, `${path}.id`);
    text(v.term, `${path}.term`);
    text(v.explanation, `${path}.explanation`);
    evidence(v, path);
  });
  list(pack.reminders, "reminders").forEach((value, i) => {
    const path = `reminders[${i}]`;
    const v = shape(
      value,
      path,
      ["id", "category", "title", "details", "tentative", "segmentIds"],
      ["date", "percentage"],
    );
    unique(v.id, `${path}.id`);
    if (
      !["homework", "exam", "grading", "materials", "administrative"].includes(
        String(v.category),
      )
    )
      errors.push(`${path}.category: invalid`);
    text(v.title, `${path}.title`);
    text(v.details, `${path}.details`);
    if (typeof v.tentative !== "boolean")
      errors.push(`${path}.tentative: expected boolean`);
    if (v.date !== undefined) text(v.date, `${path}.date`, 500);
    if (v.percentage !== undefined) {
      number(v.percentage, `${path}.percentage`);
      if (Number(v.percentage) > 100)
        errors.push(`${path}.percentage: exceeds 100`);
    }
    citations(v.segmentIds, `${path}.segmentIds`);
  });
  list(pack.classroomExamples, "classroomExamples").forEach((value, i) => {
    const path = `classroomExamples[${i}]`;
    const v = shape(
      value,
      path,
      [
        "id",
        "kind",
        "title",
        "problem",
        "given",
        "goal",
        "method",
        "steps",
        "commonMistakes",
        "segmentIds",
        "basis",
      ],
      ["formulaLatex", "finalAnswer", "uncertaintyNote"],
    );
    unique(v.id, `${path}.id`);
    if (
      !["example", "formula", "derivation", "experiment", "code"].includes(
        String(v.kind),
      )
    )
      errors.push(`${path}.kind: invalid`);
    ["title", "problem", "goal", "method"].forEach((k) =>
      text(v[k], `${path}.${k}`),
    );
    ["formulaLatex", "finalAnswer", "uncertaintyNote"].forEach((k) => {
      if (v[k] !== undefined) text(v[k], `${path}.${k}`);
    });
    strings(v.given, `${path}.given`);
    strings(v.commonMistakes, `${path}.commonMistakes`);
    evidence(v, path);
    if (v.basis === "uncertain" && !v.uncertaintyNote)
      errors.push(
        `${path}.uncertaintyNote: required for uncertain formula/example`,
      );
    if (v.kind !== "formula" && Array.isArray(v.steps) && v.steps.length === 0)
      errors.push(`${path}.steps: at least one explained step required`);
    list(v.steps, `${path}.steps`).forEach((step, j) => {
      const sp = `${path}.steps[${j}]`;
      const s = shape(
        step,
        sp,
        ["explanation", "segmentIds", "basis"],
        ["formulaLatex"],
      );
      text(s.explanation, `${sp}.explanation`);
      if (s.formulaLatex !== undefined)
        text(s.formulaLatex, `${sp}.formulaLatex`);
      evidence(s, sp);
    });
  });
  const provenance = shape(
    pack.provenance,
    "provenance",
    ["generator", "generatedAt"],
    ["model"],
  );
  if (!["cloud", "local_extractive"].includes(String(provenance.generator)))
    errors.push("provenance.generator: invalid");
  number(provenance.generatedAt, "provenance.generatedAt");
  if (provenance.model !== undefined)
    text(provenance.model, "provenance.model");
  return errors.length
    ? { ok: false, errors }
    : { ok: true, value: input as LecturePackV3 };
}
export function validateLecturePack(
  input: unknown,
  ids?: ReadonlySet<string>,
): Result<LecturePack> {
  return object(input) && input.schemaVersion === LECTURE_PACK_V3_SCHEMA_VERSION
    ? validateLecturePackV3(input, ids)
    : validateLecturePackV2(input, ids);
}
export function isTeachingPack(pack: LecturePack): pack is LecturePackV3 {
  return pack.schemaVersion === LECTURE_PACK_V3_SCHEMA_VERSION;
}
export function parseLecturePack(text: string): Result<LecturePack> {
  try {
    return validateLecturePack(JSON.parse(text));
  } catch {
    return { ok: false, errors: ["Invalid JSON"] };
  }
}
export function serializeLecturePack(pack: LecturePack): string {
  const result = validateLecturePack(pack);
  if (!result.ok) throw new Error(result.errors.join("; "));
  return JSON.stringify(pack, null, 2) + "\n";
}
