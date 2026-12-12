/**
 * Wire contracts for the companion proxy API.
 *
 * Bodies are validated by hand so the server has no schema dependency and
 * returns stable, machine-readable errors. Every validator rejects unknown
 * fields, missing fields, empty segment arrays and any audio payload.
 */

import {
  validateLecturePackV2,
  type LecturePackV2,
} from "../domain/lecturepack-v2";

/** Languages a transcript can be written in. */
export type SourceLang = "zh" | "en";

/** Languages the proxy can translate into. */
export type TargetLang = "en" | "es" | "zh";

/** Audio formats accepted by POST /v1/transcribe: containers and raw PCM. */
export const ALLOWED_AUDIO_MIME_TYPES = [
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/pcm",
] as const;

/** One of the MIME types accepted by POST /v1/transcribe. */
export type AudioMimeType = (typeof ALLOWED_AUDIO_MIME_TYPES)[number];

/** Maximum raw audio payload accepted by POST /v1/transcribe: 10 MB. */
export const MAX_TRANSCRIBE_AUDIO_BYTES = 10 * 1024 * 1024;

/** Returns true when `value` is an accepted raw-audio MIME type. */
export function isAllowedAudioMimeType(value: string): value is AudioMimeType {
  return (ALLOWED_AUDIO_MIME_TYPES as readonly string[]).includes(value);
}

/** The media type of a raw PCM body: 16-bit little-endian mono samples. */
export const PCM_MIME_TYPE = "audio/pcm";

/** The only sample rate, in hertz, that a raw PCM body may be recorded at. */
export const PCM_SAMPLE_RATE_HZ = 16_000;

/** The Content-Type of a transcribe body, split up for validation. */
export interface AudioContentType {
  /** The lower-cased media type without parameters, for example `audio/pcm`. */
  readonly mimeType: string;
  /** The value of the `rate` parameter, or undefined when there is none. */
  readonly rate: string | undefined;
}

/** Reads the `rate` parameter from the parameter list of a Content-Type. */
function readRateParameter(parameters: string): string | undefined {
  for (const parameter of parameters.split(";")) {
    const equals = parameter.indexOf("=");
    if (
      equals === -1 ||
      parameter.slice(0, equals).trim().toLowerCase() !== "rate"
    ) {
      continue;
    }
    // A quoted value, as in `rate="16000"`, means the same as a bare one.
    return parameter
      .slice(equals + 1)
      .trim()
      .replace(/^"([^"]*)"$/, "$1");
  }
  return undefined;
}

/**
 * Splits the Content-Type of a transcribe body into its media type and its
 * `rate` parameter.
 *
 * HTTP treats a media type and a parameter name case-insensitively, so both
 * are lower-cased. Parameters other than `rate` are ignored.
 */
export function parseAudioContentType(value: string): AudioContentType {
  const separator = value.indexOf(";");
  const mimeType = (
    separator === -1 ? value : value.slice(0, separator)
  ).trim().toLowerCase();
  return {
    mimeType,
    rate:
      separator === -1
        ? undefined
        : readRateParameter(value.slice(separator + 1)),
  };
}

/**
 * Why a raw PCM body cannot be accepted, or undefined when it can.
 *
 * Raw PCM is only supported at 16000 Hz, and a body must hold whole 16-bit
 * samples, so its length in bytes must be even.
 */
export function pcmUploadError(
  contentType: AudioContentType,
  audioBytes: number,
): string | undefined {
  if (
    contentType.rate !== undefined &&
    contentType.rate !== String(PCM_SAMPLE_RATE_HZ)
  ) {
    return `content-type: only raw PCM at ${PCM_SAMPLE_RATE_HZ} Hz is supported`;
  }
  if (audioBytes % 2 !== 0) {
    return "audio: PCM samples take two bytes each, so the body length must be even";
  }
  return undefined;
}

/**
 * Which API the proxy calls to transcribe audio.
 *
 * `"openai"` is the OpenAI-compatible `POST /audio/transcriptions` multipart
 * endpoint. `"qwen-asr"` is Alibaba Cloud Model Studio (Bailian) Qwen3-ASR,
 * which listens on an OpenAI-compatible chat-completions endpoint and takes
 * the audio as a base64 data URI. Its realtime model is the exception: it
 * transcribes raw PCM over WebSocket.
 */
export type TranscriptionApi = "openai" | "qwen-asr";

/** Every value the `transcriptionApi` setting accepts. */
export const ALLOWED_TRANSCRIPTION_APIS: readonly TranscriptionApi[] = [
  "openai",
  "qwen-asr",
];

/** Returns true when `value` is an accepted `transcriptionApi` setting. */
export function isTranscriptionApi(
  value: unknown,
): value is TranscriptionApi {
  return (
    typeof value === "string" &&
    (ALLOWED_TRANSCRIPTION_APIS as readonly string[]).includes(value)
  );
}

/** Request body for POST /v1/transcribe, assembled from headers and raw bytes. */
export interface TranscribeRequestBody {
  readonly audio: Buffer;
  /** The Content-Type header of the body, parameters included. */
  readonly mimeType: string;
  readonly language: string;
  readonly consent: boolean;
}

/** Response body for POST /v1/transcribe. */
export interface TranscribeResponseBody {
  readonly text: string;
}

/** One Chinese transcript segment sent for translation. */
export interface TranslateSegmentInput {
  readonly id: string;
  readonly zh: string;
}

/** Request body for POST /v1/translate. */
export interface TranslateRequestBody {
  /** Source language of `segments`. Defaults to `"zh"`. */
  readonly sourceLang?: SourceLang;
  readonly targetLang: TargetLang;
  readonly segments: readonly TranslateSegmentInput[];
  readonly consent: { readonly cloudTranslation: true };
}

/** One translated segment returned by the proxy. */
export interface TranslationItem {
  readonly id: string;
  readonly text: string;
  readonly lane: "cloud" | "mock";
  readonly confidence: number;
}

/** Response body for POST /v1/translate. */
export interface TranslateResponseBody {
  readonly translations: readonly TranslationItem[];
}

/** Session header sent with a study-pack request. */
export interface StudyPackSessionInput {
  readonly id: string;
  readonly title?: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly platform: "ios" | "android" | "web";
  readonly asrEngine: string;
  /** Source transcript language. Defaults to `"zh"`. */
  readonly sourceLanguage?: SourceLang;
  readonly targetLanguage: TargetLang;
}

/** Transcript segment sent with a study-pack request. */
export interface StudyPackSegmentInput {
  readonly id: string;
  readonly index: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly zh: string;
  readonly confidence: number;
}

/** Request body for POST /v1/study-pack. */
export interface StudyPackRequestBody {
  readonly session: StudyPackSessionInput;
  readonly segments: readonly StudyPackSegmentInput[];
  readonly consent: { readonly cloudSummary: true };
}

/** Response body for POST /v1/study-pack. */
export type StudyPackResponseBody = LecturePackV2;

/**
 * Request body for POST /v1/study-pack/merge.
 *
 * `packs` holds the partial study packs of consecutive parts of one lecture,
 * in lecture order: the pack of the first part comes first.
 */
export interface StudyPackMergeRequestBody {
  readonly session: StudyPackSessionInput;
  readonly packs: readonly LecturePackV2[];
  readonly consent: { readonly cloudSummary: true };
}

/** Stable error envelope returned by every endpoint. */
export interface ApiErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: readonly string[];
  };
}

/** A typed API failure that handlers map straight onto a response. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: readonly string[] | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: readonly string[],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toBody(): ApiErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

/** Builds an error envelope without constructing an ApiError. */
export function errorBody(
  code: string,
  message: string,
  details?: readonly string[],
): ApiErrorBody {
  return {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

/** Parsed value or a rejection with the status the handler must return. */
export type ParsedBody<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly status: 400 | 403;
      readonly code: string;
      readonly errors: readonly string[];
    };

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

function rejectUnknown(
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
): number | undefined {
  const value = obj[key];
  const path = pathOf(base, key);
  if (value === undefined) {
    errors.push(`${path}: missing required field`);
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
): number | undefined {
  const value = readNumber(obj, key, base, errors);
  if (value !== undefined && !Number.isInteger(value)) {
    errors.push(`${pathOf(base, key)}: expected integer`);
    return undefined;
  }
  return value;
}

function readUnitInterval(
  obj: Obj,
  key: string,
  base: string,
  errors: string[],
): number | undefined {
  const value = readNumber(obj, key, base, errors);
  if (value !== undefined && (value < 0 || value > 1)) {
    errors.push(`${pathOf(base, key)}: expected a number between 0 and 1`);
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

const SUPPORTED_PAIRS: ReadonlySet<string> = new Set([
  "zh:en",
  "zh:es",
  "en:zh",
]);

function isSupportedPair(source: SourceLang, target: TargetLang): boolean {
  return SUPPORTED_PAIRS.has(`${source}:${target}`);
}

/** Course metadata also supports same-language study packs. Translation keeps its own rules. */
const STUDY_PACK_PAIRS: ReadonlySet<string> = new Set([
  ...SUPPORTED_PAIRS,
  "zh:zh",
  "en:en",
]);
function isSupportedStudyPackPair(
  source: SourceLang,
  target: TargetLang,
): boolean {
  return STUDY_PACK_PAIRS.has(`${source}:${target}`);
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

function readConsent(
  value: unknown,
  key: string,
  errors: string[],
): "granted" | "denied" | "invalid" {
  if (value === undefined) {
    return "denied";
  }
  if (!isPlainObject(value)) {
    errors.push("consent: expected object");
    return "invalid";
  }
  rejectUnknown(value, "consent", [key], [], errors);
  const flag = value[key];
  if (flag === undefined) {
    return "denied";
  }
  if (typeof flag !== "boolean") {
    errors.push(`consent.${key}: expected boolean`);
    return "invalid";
  }
  return flag ? "granted" : "denied";
}

/**
 * Returns true when any object in the payload has an audio or PCM field.
 * Raw audio must never reach this proxy.
 */
export function containsForbiddenAudioField(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => containsForbiddenAudioField(item));
  }
  if (isPlainObject(value)) {
    for (const [key, nested] of Object.entries(value)) {
      const lower = key.toLowerCase();
      if (lower === "audio" || lower === "pcm") {
        return true;
      }
      if (containsForbiddenAudioField(nested)) {
        return true;
      }
    }
  }
  return false;
}

function fail(
  status: 400 | 403,
  code: string,
  errors: readonly string[],
): ParsedBody<never> {
  return { ok: false, status, code, errors };
}

/** Validates a POST /v1/translate body. */
export function validateTranslateBody(
  body: unknown,
): ParsedBody<TranslateRequestBody> {
  if (containsForbiddenAudioField(body)) {
    return fail(400, "audio_not_allowed", [
      "audio: raw audio payloads are not accepted by this endpoint",
    ]);
  }
  if (!isPlainObject(body)) {
    return fail(400, "validation_error", ["body: expected object"]);
  }

  const errors: string[] = [];
  rejectUnknown(
    body,
    "",
    ["targetLang", "segments"],
    ["consent", "sourceLang"],
    errors,
  );

  const sourceLang =
    readOptionalEnum(body, "sourceLang", "", ["zh", "en"] as const, errors) ??
    "zh";
  const targetLang = readEnum(
    body,
    "targetLang",
    "",
    ["en", "es", "zh"] as const,
    errors,
  );

  const rawSegments = readArray(body, "segments", "", errors);
  const segments: TranslateSegmentInput[] = [];
  if (rawSegments !== undefined) {
    if (rawSegments.length === 0) {
      errors.push("segments: must contain at least one segment");
    }
    rawSegments.forEach((entry, index) => {
      const base = pathOf("segments", index);
      if (!isPlainObject(entry)) {
        errors.push(`${base}: expected object`);
        return;
      }
      rejectUnknown(entry, base, ["id", "zh"], [], errors);
      const id = readString(entry, "id", base, errors);
      const zh = readString(entry, "zh", base, errors);
      if (id !== undefined && zh !== undefined) {
        segments.push({ id, zh });
      }
    });
  }

  const consentState = readConsent(body.consent, "cloudTranslation", errors);
  if (targetLang !== undefined && !isSupportedPair(sourceLang, targetLang)) {
    errors.push(
      `sourceLang: unsupported language pair ${sourceLang}->${targetLang}`,
    );
  }
  if (errors.length > 0) {
    return fail(400, "validation_error", errors);
  }
  if (consentState !== "granted") {
    return fail(403, "consent_required", [
      "consent.cloudTranslation: cloud translation consent is required",
    ]);
  }
  if (targetLang === undefined) {
    return fail(400, "validation_error", ["targetLang: missing"]);
  }

  return {
    ok: true,
    value: {
      sourceLang,
      targetLang,
      segments,
      consent: { cloudTranslation: true },
    },
  };
}

function readSession(
  value: unknown,
  errors: string[],
): StudyPackSessionInput | undefined {
  if (value === undefined) {
    errors.push("session: missing required field");
    return undefined;
  }
  if (!isPlainObject(value)) {
    errors.push("session: expected object");
    return undefined;
  }
  rejectUnknown(
    value,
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
  const id = readString(value, "id", "session", errors);
  const title = readString(value, "title", "session", errors, true);
  const startedAt = readNumber(value, "startedAt", "session", errors);
  const endedAt = readNumber(value, "endedAt", "session", errors);
  const durationMs = readNumber(value, "durationMs", "session", errors);
  const platform = readEnum(
    value,
    "platform",
    "session",
    ["ios", "android", "web"] as const,
    errors,
  );
  const asrEngine = readString(value, "asrEngine", "session", errors);
  const sourceLanguage = readOptionalEnum(
    value,
    "sourceLanguage",
    "session",
    ["zh", "en"] as const,
    errors,
  );
  const targetLanguage = readEnum(
    value,
    "targetLanguage",
    "session",
    ["en", "es", "zh"] as const,
    errors,
  );

  if (
    targetLanguage !== undefined &&
    !isSupportedStudyPackPair(sourceLanguage ?? "zh", targetLanguage)
  ) {
    errors.push(
      `session.sourceLanguage: unsupported language pair ${
        sourceLanguage ?? "zh"
      }->${targetLanguage}`,
    );
  }

  if (startedAt !== undefined && endedAt !== undefined && endedAt < startedAt) {
    errors.push("session.endedAt: must not be before startedAt");
  }

  if (
    id === undefined ||
    startedAt === undefined ||
    endedAt === undefined ||
    durationMs === undefined ||
    platform === undefined ||
    asrEngine === undefined ||
    targetLanguage === undefined
  ) {
    return undefined;
  }

  return {
    id,
    ...(title !== undefined ? { title } : {}),
    startedAt,
    endedAt,
    durationMs,
    platform,
    asrEngine,
    ...(sourceLanguage !== undefined ? { sourceLanguage } : {}),
    targetLanguage,
  };
}

/** Validates a POST /v1/study-pack body. */
export function validateStudyPackBody(
  body: unknown,
): ParsedBody<StudyPackRequestBody> {
  if (containsForbiddenAudioField(body)) {
    return fail(400, "audio_not_allowed", [
      "audio: raw audio payloads are not accepted by this endpoint",
    ]);
  }
  if (!isPlainObject(body)) {
    return fail(400, "validation_error", ["body: expected object"]);
  }

  const errors: string[] = [];
  rejectUnknown(body, "", ["session", "segments"], ["consent"], errors);

  const session = readSession(body.session, errors);

  const rawSegments = readArray(body, "segments", "", errors);
  const segments: StudyPackSegmentInput[] = [];
  if (rawSegments !== undefined) {
    if (rawSegments.length === 0) {
      errors.push("segments: must contain at least one segment");
    }
    rawSegments.forEach((entry, index) => {
      const base = pathOf("segments", index);
      if (!isPlainObject(entry)) {
        errors.push(`${base}: expected object`);
        return;
      }
      rejectUnknown(
        entry,
        base,
        ["id", "index", "startMs", "endMs", "zh", "confidence"],
        [],
        errors,
      );
      const id = readString(entry, "id", base, errors);
      const segmentIndex = readInteger(entry, "index", base, errors);
      const startMs = readNumber(entry, "startMs", base, errors);
      const endMs = readNumber(entry, "endMs", base, errors);
      const zh = readString(entry, "zh", base, errors);
      const confidence = readUnitInterval(entry, "confidence", base, errors);
      if (startMs !== undefined && endMs !== undefined && endMs < startMs) {
        errors.push(`${base}.endMs: must not be before startMs`);
      }
      if (segmentIndex !== undefined && segmentIndex < 0) {
        errors.push(`${base}.index: must not be negative`);
      }
      if (
        id !== undefined &&
        segmentIndex !== undefined &&
        startMs !== undefined &&
        endMs !== undefined &&
        zh !== undefined &&
        confidence !== undefined
      ) {
        segments.push({
          id,
          index: segmentIndex,
          startMs,
          endMs,
          zh,
          confidence,
        });
      }
    });
  }

  const consentState = readConsent(body.consent, "cloudSummary", errors);
  if (errors.length > 0) {
    return fail(400, "validation_error", errors);
  }
  if (consentState !== "granted") {
    return fail(403, "consent_required", [
      "consent.cloudSummary: cloud summary consent is required",
    ]);
  }
  if (session === undefined) {
    return fail(400, "validation_error", ["session: invalid"]);
  }

  return {
    ok: true,
    value: {
      session,
      segments,
      consent: { cloudSummary: true },
    },
  };
}

/** Fewest partial packs a merge request carries. */
const MIN_MERGE_PACKS = 1;
/** Most partial packs a merge request carries. */
const MAX_MERGE_PACKS = 50;

/**
 * Every segment id any of `packs` cites.
 *
 * A merged pack may cite no other segment: merging recombines the notes of the
 * partial packs and never reads the transcript itself.
 */
export function citedSegmentIds(
  packs: readonly LecturePackV2[],
): ReadonlySet<string> {
  const ids = new Set<string>();
  const collect = (
    entries: readonly { readonly segmentIds: readonly string[] }[],
  ): void => {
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

/**
 * Validates a POST /v1/study-pack/merge body.
 *
 * Each partial pack is validated on its own, without a segment set: the
 * transcript is not part of the request, so its citations cannot be checked
 * here. They are checked when the packs are merged.
 */
export function validateStudyPackMergeBody(
  body: unknown,
): ParsedBody<StudyPackMergeRequestBody> {
  if (containsForbiddenAudioField(body)) {
    return fail(400, "audio_not_allowed", [
      "audio: raw audio payloads are not accepted by this endpoint",
    ]);
  }
  if (!isPlainObject(body)) {
    return fail(400, "validation_error", ["body: expected object"]);
  }

  const errors: string[] = [];
  rejectUnknown(body, "", ["session", "packs"], ["consent"], errors);

  const session = readSession(body.session, errors);

  const packs: LecturePackV2[] = [];
  const rawPacks = readArray(body, "packs", "", errors);
  if (rawPacks !== undefined) {
    if (
      rawPacks.length < MIN_MERGE_PACKS ||
      rawPacks.length > MAX_MERGE_PACKS
    ) {
      errors.push(
        `packs: expected between ${MIN_MERGE_PACKS} and ${MAX_MERGE_PACKS} entries`,
      );
    }
    rawPacks.forEach((entry, index) => {
      const validation = validateLecturePackV2(entry);
      if (!validation.ok) {
        errors.push(
          ...validation.errors.map((error) => `packs[${index}]: ${error}`),
        );
        return;
      }
      packs.push(validation.value);
    });
  }

  // Consent is judged on its own: a consent object that is not exactly
  // `{ cloudSummary: true }` withholds consent (403); it is never reported as
  // part of a malformed body (400).
  const consentErrors: string[] = [];
  const consentState = readConsent(body.consent, "cloudSummary", consentErrors);

  if (errors.length > 0) {
    return fail(400, "validation_error", errors);
  }
  // A consent object with an unexpected key is not exactly the granted
  // consent, even when its flag is true.
  if (consentState !== "granted" || consentErrors.length > 0) {
    return fail(
      403,
      "consent_required",
      consentErrors.length > 0
        ? consentErrors
        : ["consent.cloudSummary: cloud summary consent is required"],
    );
  }
  if (session === undefined) {
    return fail(400, "validation_error", ["session: invalid"]);
  }

  return {
    ok: true,
    value: {
      session,
      packs,
      consent: { cloudSummary: true },
    },
  };
}
