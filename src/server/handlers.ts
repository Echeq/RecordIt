/**
 * Pure request handlers.
 *
 * These functions contain no node:http import so Jest can exercise the whole
 * request/response contract without sockets. All transport concerns (CORS,
 * body limits, status mapping) live in main.ts.
 */

import {
  validateLecturePackV2,
  type LecturePackV2,
} from "../domain/lecturepack-v2";
import {
  ApiError,
  citedSegmentIds,
  errorBody,
  isAllowedAudioMimeType,
  MAX_TRANSCRIBE_AUDIO_BYTES,
  parseAudioContentType,
  pcmUploadError,
  PCM_MIME_TYPE,
  validateStudyPackBody,
  validateStudyPackMergeBody,
  validateTranslateBody,
  type StudyPackMergeRequestBody,
  type StudyPackRequestBody,
  type TranscribeRequestBody,
  type TranscribeResponseBody,
  type TranslateRequestBody,
  type TranslationItem,
} from "./contracts";
import type { CredentialStore } from "./credentials";
import { stubMergePacks, stubStudyPack, stubTranslate } from "./stub";
import type { Provider } from "./provider";

/** Which provider implementation the handlers must use. */
export type ServerMode = "stub" | "live";

/** Injected handler dependencies. */
export interface HandlerDeps {
  /** Runtime credential store, used by the transport settings endpoints. */
  readonly credentials: CredentialStore;
  /** Resolves the current mode; a runtime key can switch it to live. */
  readonly getMode: () => ServerMode;
  readonly provider: Provider;
  /**
   * Optional directory of an exported Expo web build, served by the transport
   * layer for non-API GET/HEAD requests before falling back to a JSON 404.
   */
  readonly webRoot?: string;
}

/** A fully resolved HTTP result. */
export interface HandlerResult {
  readonly status: number;
  readonly body: unknown;
}

function failure(error: unknown): HandlerResult {
  if (error instanceof ApiError) {
    return { status: error.status, body: error.toBody() };
  }
  return {
    status: 500,
    body: errorBody("internal_error", "The server failed to process the request."),
  };
}

function assertTranslations(
  candidate: unknown,
  input: TranslateRequestBody,
): TranslationItem[] {
  if (!Array.isArray(candidate)) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider did not return a translations array.",
    );
  }
  const byId = new Map<string, TranslationItem>();
  for (const entry of candidate) {
    if (typeof entry !== "object" || entry === null) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "A provider translation entry is not an object.",
      );
    }
    const item = entry as {
      id?: unknown;
      text?: unknown;
      lane?: unknown;
      confidence?: unknown;
    };
    if (typeof item.id !== "string" || typeof item.text !== "string") {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "A provider translation entry is missing id or text.",
      );
    }
    if (
      item.lane !== undefined &&
      item.lane !== "cloud" &&
      item.lane !== "mock"
    ) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "A provider translation entry has an unexpected lane.",
      );
    }
    const confidence =
      typeof item.confidence === "number" &&
      item.confidence >= 0 &&
      item.confidence <= 1
        ? item.confidence
        : 1;
    byId.set(item.id, {
      id: item.id,
      text: item.text,
      lane: item.lane === "mock" ? "mock" : "cloud",
      confidence,
    });
  }
  return input.segments.map((segment) => {
    const match = byId.get(segment.id);
    if (match === undefined) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        `The provider omitted translation for segment ${segment.id}.`,
      );
    }
    return match;
  });
}

/** Handles POST /v1/translate. */
export async function handleTranslate(
  body: unknown,
  deps: HandlerDeps,
): Promise<HandlerResult> {
  const parsed = validateTranslateBody(body);
  if (!parsed.ok) {
    return {
      status: parsed.status,
      body: errorBody(
        parsed.code,
        parsed.status === 403
          ? "Cloud translation consent is required."
          : "Invalid translate request body.",
        parsed.errors,
      ),
    };
  }

  try {
    const input = parsed.value;
    const translations =
      deps.getMode() === "stub"
        ? stubTranslate(input)
        : assertTranslations(await deps.provider.translate(input), input);
    return { status: 200, body: { translations } };
  } catch (error) {
    return failure(error);
  }
}

/**
 * Handles POST /v1/transcribe.
 *
 * Raw audio arrives from the transport layer, which has already enforced the
 * 10 MB read limit. Consent, language, emptiness, size and MIME type are
 * validated here so the provider only ever sees an accepted payload. Raw PCM
 * must also be 16 kHz and hold whole samples; the audio itself is passed on
 * unchanged and the provider decides how each transcription API handles it.
 */
export async function handleTranscribe(
  input: TranscribeRequestBody,
  deps: HandlerDeps,
): Promise<HandlerResult> {
  if (input.consent !== true) {
    return {
      status: 403,
      body: errorBody(
        "consent_required",
        "Cloud transcription consent is required.",
      ),
    };
  }

  if (input.language !== "zh" && input.language !== "en") {
    return {
      status: 400,
      body: errorBody("validation_error", "Invalid transcribe request.", [
        "x-language: expected zh or en",
      ]),
    };
  }

  if (input.audio.length === 0) {
    return {
      status: 400,
      body: errorBody("validation_error", "Invalid transcribe request.", [
        "audio: body must not be empty",
      ]),
    };
  }

  if (input.audio.length > MAX_TRANSCRIBE_AUDIO_BYTES) {
    return {
      status: 400,
      body: errorBody("validation_error", "Invalid transcribe request.", [
        "audio: body must not exceed 10 MB",
      ]),
    };
  }

  const contentType = parseAudioContentType(input.mimeType);

  if (!isAllowedAudioMimeType(contentType.mimeType)) {
    return {
      status: 400,
      body: errorBody("validation_error", "Invalid transcribe request.", [
        "content-type: expected audio/webm, audio/mp4, audio/ogg, audio/wav or audio/pcm",
      ]),
    };
  }

  if (contentType.mimeType === PCM_MIME_TYPE) {
    const problem = pcmUploadError(contentType, input.audio.length);
    if (problem !== undefined) {
      return {
        status: 400,
        body: errorBody("validation_error", "Invalid transcribe request.", [
          problem,
        ]),
      };
    }
  }

  try {
    const result = await deps.provider.transcribe(
      input.audio,
      contentType.mimeType,
      input.language,
    );
    const body: TranscribeResponseBody = { text: result.text };
    return { status: 200, body };
  } catch (error) {
    return failure(error);
  }
}

/** Handles POST /v1/study-pack. */
export async function handleStudyPack(
  body: unknown,
  deps: HandlerDeps,
): Promise<HandlerResult> {
  const parsed = validateStudyPackBody(body);
  if (!parsed.ok) {
    return {
      status: parsed.status,
      body: errorBody(
        parsed.code,
        parsed.status === 403
          ? "Cloud summary consent is required."
          : "Invalid study-pack request body.",
        parsed.errors,
      ),
    };
  }

  try {
    const input: StudyPackRequestBody = parsed.value;
    const candidate: unknown =
      deps.getMode() === "stub"
        ? stubStudyPack(input)
        : await deps.provider.studyPack(input);

    // The known segment ids also turn every citation of a segment that was
    // not part of the request into a validation error.
    const validation = validateLecturePackV2(
      candidate,
      new Set(input.segments.map((segment) => segment.id)),
    );
    if (!validation.ok) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The study pack failed schema validation.",
        validation.errors,
      );
    }
    const pack: LecturePackV2 = validation.value;

    return { status: 200, body: pack };
  } catch (error) {
    return failure(error);
  }
}

/** Handles POST /v1/study-pack/merge. */
export async function handleStudyPackMerge(
  body: unknown,
  deps: HandlerDeps,
): Promise<HandlerResult> {
  const parsed = validateStudyPackMergeBody(body);
  if (!parsed.ok) {
    return {
      status: parsed.status,
      body: errorBody(
        parsed.code,
        parsed.status === 403
          ? "Cloud summary consent is required."
          : "Invalid study-pack merge request body.",
        parsed.errors,
      ),
    };
  }

  try {
    const input: StudyPackMergeRequestBody = parsed.value;
    const candidate: unknown =
      deps.getMode() === "stub"
        ? stubMergePacks(input)
        : await deps.provider.mergeStudyPacks(input);

    // A merge recombines the notes of the partial packs and never reads the
    // transcript, so a citation of any other segment is a validation error.
    const validation = validateLecturePackV2(
      candidate,
      citedSegmentIds(input.packs),
    );
    if (!validation.ok) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The merged study pack failed schema validation.",
        validation.errors,
      );
    }
    const pack: LecturePackV2 = validation.value;

    return { status: 200, body: pack };
  } catch (error) {
    return failure(error);
  }
}
