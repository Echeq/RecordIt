import {
  validateStudyPackBody,
  ApiError,
  type StudyPackSegmentInput,
} from "./contracts";
import {
  validateLecturePackV3,
  type LecturePackV3,
} from "../domain/lecturepack-v3";
export interface TeachingRequest {
  session: LecturePackV3["session"];
  segments: readonly StudyPackSegmentInput[];
  consent: { cloudSummary: true };
}
export interface TeachingMergeRequest extends TeachingRequest {
  packs: readonly LecturePackV3[];
}
export function readTeachingRequest(raw: unknown): TeachingRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new ApiError(
      400,
      "validation_error",
      "Expected teaching-pack request.",
    );
  const value = raw as Record<string, unknown>;
  for (const k of Object.keys(value))
    if (!["session", "segments", "consent", "packs"].includes(k))
      throw new ApiError(400, "validation_error", `Unknown field: ${k}`);
  if (typeof value.session !== "object" || value.session === null)
    throw new ApiError(400, "validation_error", "Session required.");
  const { studyPackLanguage, ...session } = value.session as Record<
    string,
    unknown
  >;
  if (studyPackLanguage !== "zh" && studyPackLanguage !== "en")
    throw new ApiError(
      400,
      "validation_error",
      "studyPackLanguage must be zh or en.",
    );
  const checked = validateStudyPackBody({
    session: { ...session, targetLanguage: studyPackLanguage },
    segments: value.segments,
    consent: value.consent,
  });
  if (!checked.ok)
    throw new ApiError(
      checked.status,
      checked.code,
      "Invalid teaching-pack request.",
      checked.errors,
    );
  const { targetLanguage: _target, ...validated } = checked.value.session;
  return {
    session: {
      ...validated,
      sourceLanguage: validated.sourceLanguage ?? "zh",
      studyPackLanguage,
    },
    segments: checked.value.segments,
    consent: { cloudSummary: true },
  };
}
export function readTeachingMergeRequest(raw: unknown): TeachingMergeRequest {
  const input = readTeachingRequest(raw),
    packs = (raw as Record<string, unknown>).packs;
  if (!Array.isArray(packs) || packs.length < 2 || packs.length > 50)
    throw new ApiError(400, "validation_error", "Expected 2–50 partial packs.");
  const ids = new Set(input.segments.map((s) => s.id));
  for (const pack of packs) {
    const result = validateLecturePackV3(pack, ids);
    if (!result.ok)
      throw new ApiError(
        400,
        "validation_error",
        "Invalid partial pack.",
        result.errors,
      );
  }
  return { ...input, packs: packs as LecturePackV3[] };
}
