/**
 * Live provider: an OpenAI-compatible chat completion endpoint.
 *
 * The provider owns the API key and never exposes it to callers. Output is
 * forced to JSON and validated with the shared LecturePack validator; any
 * malformed response becomes a typed 502 instead of crashing the server.
 */

import {
  validateLecturePackV2,
  type LecturePackV2,
} from "../domain/lecturepack-v2";
import type { CredentialStore } from "./credentials";
import {
  ApiError,
  citedSegmentIds,
  type StudyPackMergeRequestBody,
  type StudyPackRequestBody,
  type TranslateRequestBody,
  type TranslationItem,
} from "./contracts";
import { loadStudyPackSkill, type StudyPackSkill } from "./study-pack-skill";

/** Which saved credential set POST /v1/settings/test checks. */
export type CredentialTestTarget = "chat" | "transcription";

/** Successful credential test result. It never contains an API key. */
export interface CredentialTestResult {
  readonly ok: true;
  readonly detail: string;
  readonly model: string;
  readonly baseUrl: string;
}

/** Provider abstraction used by handlers so tests can inject a fake. */
export interface Provider {
  translate(input: TranslateRequestBody): Promise<TranslationItem[]>;
  studyPack(input: StudyPackRequestBody): Promise<LecturePackV2>;
  mergeStudyPacks(input: StudyPackMergeRequestBody): Promise<LecturePackV2>;
  transcribe(
    audio: Buffer,
    mimeType: string,
    language: "zh" | "en",
  ): Promise<{ text: string }>;
  testCredentials(target: CredentialTestTarget): Promise<CredentialTestResult>;
}

interface ChatCompletionChoice {
  readonly message?: { readonly content?: unknown };
  /** Why the model stopped writing, for example `"stop"` or `"length"`. */
  readonly finish_reason?: unknown;
}

interface ChatCompletionResponse {
  readonly choices?: readonly ChatCompletionChoice[];
}

const TRANSLATE_SYSTEM_PROMPT = (
  sourceLang: string,
  targetLang: string,
): string =>
  [
    `You are a professional ${languageName(sourceLang)} to ${languageName(
      targetLang,
    )} translator for lecture transcripts.`,
    `Translate each ${languageName(
      sourceLang,
    )} segment faithfully and return only JSON.`,
    'The JSON shape is {"translations":[{"id":"<segment id>","text":"<translation>","confidence":<0..1>}]}.',
    "Return exactly one entry per input segment, preserving the input ids and order.",
    "Do not add commentary, explanations or extra keys.",
  ].join(" ");

/**
 * Token budget for one study pack answer. The extraction instructions ask for
 * a single JSON document, so the budget stays at 4000 tokens and must never
 * drop below 2000 or the answer is cut off before the JSON closes.
 */
const STUDY_PACK_MAX_TOKENS = 4000;

/**
 * The study-pack skill documents, read on first use.
 *
 * Loading them lazily keeps translation and stub mode working when the skill
 * directory is missing, and surfaces the loader's error the first time a live
 * study pack is requested instead of at import time.
 */
let studyPackSkill: StudyPackSkill | undefined;

function languageName(language: string): string {
  if (language === "en") return "English";
  if (language === "es") return "Spanish";
  return "Chinese";
}

/** The study-pack skill documents, read on first use. */
function studyPackSkillDocuments(): StudyPackSkill {
  if (studyPackSkill === undefined) {
    studyPackSkill = loadStudyPackSkill();
  }
  return studyPackSkill;
}

/** Returns the skill's extraction instructions, loading the skill once. */
function studyPackExtractionInstructions(): string {
  return studyPackSkillDocuments().extraction;
}

/** Returns the skill's merge instructions, loading the skill once. */
function studyPackMergeInstructions(): string {
  return studyPackSkillDocuments().merge;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The kind of request behind a chat completion. The label names the request
 * in the messages of a failure, so a study pack or merge failure is never
 * reported as a translation failure.
 */
type CompletionLabel = "translation" | "study pack" | "merge";

/** Why the model stopped writing the first choice, when the answer says so. */
function firstChoiceFinishReason(payload: unknown): unknown {
  const choices = isPlainObject(payload) ? payload.choices : undefined;
  if (!Array.isArray(choices)) {
    return undefined;
  }
  const first: unknown = choices[0];
  return isPlainObject(first) ? first.finish_reason : undefined;
}

function extractContent(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider returned a non-object response.",
    );
  }
  const choices = (payload as ChatCompletionResponse).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider returned no completion choices.",
    );
  }
  const content = choices[0].message?.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider returned empty completion content.",
    );
  }
  return content;
}

function stripJsonWrapping(content: string): string {
  const trimmed = content.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const body = fenced !== null ? fenced[1].trim() : trimmed;
  const firstObject = body.indexOf("{");
  const firstArray = body.indexOf("[");
  const starts = [firstObject, firstArray].filter((index) => index >= 0);
  if (starts.length === 0) {
    return body;
  }
  const start = Math.min(...starts);
  const closing = body[start] === "{" ? "}" : "]";
  const end = body.lastIndexOf(closing);
  return end > start ? body.slice(start, end + 1) : body.slice(start);
}

function parseJsonContent(
  content: string,
  secrets: readonly string[],
): unknown {
  try {
    return JSON.parse(stripJsonWrapping(content));
  } catch {
    const snippet = redact(
      content.trim().slice(0, MAX_PROVIDER_MESSAGE_LENGTH),
      secrets,
    );
    throw new ApiError(
      502,
      "invalid_provider_response",
      `The provider returned content that is not valid JSON. Snippet: ${snippet}`,
    );
  }
}

/** Credential probes must not hang Settings, so give them a hard deadline. */
const TEST_TIMEOUT_MS = 10_000;

/** Longest provider error message echoed back to Settings. */
const MAX_PROVIDER_MESSAGE_LENGTH = 300;

/**
 * Builds a tiny silent mono 16-bit PCM WAV in memory.
 *
 * Some transcription endpoints reject an empty upload, so the credential test
 * sends 0.25 s of silence instead of a zero-byte file.
 */
export function createSilentWav(
  durationSeconds = 0.25,
  sampleRate = 16_000,
): Buffer {
  const channels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.max(1, Math.round(sampleRate * durationSeconds));
  const dataBytes = frameCount * channels * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  buffer.writeUInt16LE(channels * bytesPerSample, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataBytes, 40);
  // The sample area stays zero-filled: silence.

  return buffer;
}

/** Fetches with the credential-test deadline wired to an AbortController. */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function errorName(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string") {
      return name;
    }
  }
  return "";
}

/** Maps a transport failure onto a typed 502 without echoing the key. */
function providerUnreachable(
  message: string,
  error: unknown,
): ApiError {
  if (errorName(error) === "AbortError") {
    return new ApiError(
      502,
      "provider_timeout",
      `${message} The request timed out after 10 seconds.`,
    );
  }
  return new ApiError(502, "provider_unavailable", message);
}

function readProviderMessage(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }
  const record = payload as Record<string, unknown>;
  const error = record.error;
  if (typeof error === "object" && error !== null) {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return message.trim();
    }
  }
  if (typeof record.message === "string" && record.message.trim().length > 0) {
    return record.message.trim();
  }
  return undefined;
}

/** Extracts the provider's own failure message, capped and fallback-safe. */
async function providerFailureMessage(response: Response): Promise<string> {
  let raw = "";
  try {
    raw = await response.text();
  } catch {
    raw = "";
  }

  let message: string | undefined;
  if (raw.trim().length > 0) {
    try {
      message = readProviderMessage(JSON.parse(raw));
    } catch {
      message = raw.trim();
    }
  }
  if (message === undefined) {
    message = `The provider returned HTTP ${response.status}.`;
  }
  return message.slice(0, MAX_PROVIDER_MESSAGE_LENGTH);
}

/** Replaces any accidental secret echo with a fixed marker. */
function redact(message: string, secrets: readonly string[]): string {
  let output = message;
  for (const secret of secrets) {
    if (secret.length > 0) {
      output = output.split(secret).join("[redacted]");
    }
  }
  return output;
}

/** Live OpenAI-compatible provider. */
export class OpenAiProvider implements Provider {
  private readonly credentials: CredentialStore;

  constructor(credentials: CredentialStore) {
    this.credentials = credentials;
  }

  private async complete(
    label: CompletionLabel,
    system: string,
    user: string,
    maxTokens: number,
  ): Promise<unknown> {
    // Read on every request so a runtime key set through Settings takes
    // effect without restarting the proxy.
    const credentials = this.credentials.get();
    if (credentials.apiKey.length === 0) {
      throw new ApiError(
        500,
        "provider_not_configured",
        "The live provider is not configured with an API key.",
      );
    }

    const secrets = [credentials.apiKey, credentials.transcriptionApiKey];
    const send = (jsonMode: boolean): Promise<Response> =>
      fetch(`${credentials.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${credentials.apiKey}`,
        },
        body: JSON.stringify({
          model: credentials.chatModel,
          temperature: 0,
          max_tokens: maxTokens,
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });

    const unavailable = (): ApiError =>
      new ApiError(
        502,
        "provider_unavailable",
        `The ${label} provider could not be reached.`,
      );

    let response: Response;
    try {
      response = await send(true);
    } catch {
      throw unavailable();
    }

    if (!response.ok) {
      const firstMessage = await providerFailureMessage(response);
      const rejectsJsonMode =
        (response.status === 400 || response.status === 422) &&
        /response_format|json/i.test(firstMessage);
      if (rejectsJsonMode) {
        // Some OpenAI-compatible providers reject `response_format`; retry
        // exactly once without it and let the JSON parser below cope with
        // fenced or prose-wrapped output.
        try {
          response = await send(false);
        } catch {
          throw unavailable();
        }
        if (!response.ok) {
          const message = await providerFailureMessage(response);
          throw new ApiError(
            502,
            "provider_error",
            redact(
              `The ${label} provider returned HTTP ${response.status}: ${message}`,
              secrets,
            ),
          );
        }
      } else {
        throw new ApiError(
          502,
          "provider_error",
          redact(
            `The ${label} provider returned HTTP ${response.status}: ${firstMessage}`,
            secrets,
          ),
        );
      }
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The provider returned a response that is not valid JSON.",
      );
    }

    // An answer that ran out of tokens holds truncated JSON. The real cause
    // is reported here, before parsing turns it into a less clear error.
    if (firstChoiceFinishReason(payload) === "length") {
      throw new ApiError(
        502,
        "invalid_provider_response",
        `The ${label} answer was cut off.`,
      );
    }

    return parseJsonContent(extractContent(payload), secrets);
  }

  async translate(input: TranslateRequestBody): Promise<TranslationItem[]> {
    const sourceLang = input.sourceLang ?? "zh";
    const content = await this.complete(
      "translation",
      TRANSLATE_SYSTEM_PROMPT(sourceLang, input.targetLang),
      JSON.stringify({
        sourceLang,
        targetLang: input.targetLang,
        segments: input.segments,
      }),
      2000,
    );

    if (
      typeof content !== "object" ||
      content === null ||
      !Array.isArray((content as { translations?: unknown }).translations)
    ) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The provider translation payload has no translations array.",
      );
    }

    const raw = (content as { translations: unknown[] }).translations;
    const byId = new Map<string, TranslationItem>();
    for (const entry of raw) {
      if (typeof entry !== "object" || entry === null) {
        throw new ApiError(
          502,
          "invalid_provider_response",
          "A provider translation entry is not an object.",
        );
      }
      const candidate = entry as {
        id?: unknown;
        text?: unknown;
        confidence?: unknown;
      };
      if (typeof candidate.id !== "string" || typeof candidate.text !== "string") {
        throw new ApiError(
          502,
          "invalid_provider_response",
          "A provider translation entry is missing id or text.",
        );
      }
      const confidence =
        typeof candidate.confidence === "number" &&
        candidate.confidence >= 0 &&
        candidate.confidence <= 1
          ? candidate.confidence
          : 1;
      byId.set(candidate.id, {
        id: candidate.id,
        text: candidate.text,
        lane: "cloud",
        confidence,
      });
    }

    const translations = input.segments.map((segment) => {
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

    return translations;
  }

  async transcribe(
    audio: Buffer,
    mimeType: string,
    language: "zh" | "en",
  ): Promise<{ text: string }> {
    const credentials = this.credentials.get();
    // Transcription can have its own key/base URL, independent of the chat
    // provider. When unset it falls back to the chat key and base URL so an
    // existing OpenAI-only setup keeps working.
    const apiKey =
      credentials.transcriptionApiKey.length > 0
        ? credentials.transcriptionApiKey
        : credentials.apiKey;
    if (apiKey.length === 0) {
      throw new ApiError(
        503,
        "transcription_unavailable",
        "Server transcription requires an API key. Set it in the proxy settings.",
      );
    }
    const baseUrl =
      credentials.transcriptionBaseUrl.length > 0
        ? credentials.transcriptionBaseUrl
        : credentials.baseUrl;

    const form = new FormData();
    // Copy into a fresh Uint8Array so the Blob owns an ArrayBuffer-backed view.
    const audioPart = new Uint8Array(audio);
    form.append(
      "file",
      new Blob([audioPart], { type: mimeType }),
      "segment.webm",
    );
    form.append("model", credentials.transcribeModel);
    form.append("language", language);
    form.append("response_format", "json");

    let response: Response;
    try {
      response = await fetch(
        `${baseUrl}/audio/transcriptions`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}` },
          body: form,
        },
      );
    } catch {
      throw new ApiError(
        502,
        "provider_unavailable",
        "The transcription provider could not be reached.",
      );
    }

    if (!response.ok) {
      throw new ApiError(
        502,
        "provider_error",
        `The transcription provider returned HTTP ${response.status}.`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The transcription provider returned a response that is not valid JSON.",
      );
    }

    const text =
      typeof payload === "object" && payload !== null
        ? (payload as { text?: unknown }).text
        : undefined;
    if (typeof text !== "string" || text.trim().length === 0) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The transcription provider returned no text.",
      );
    }
    return { text };
  }

  /**
   * Verifies the saved credentials against the provider.
   *
   * Chat sends one "ping" completion; transcription uploads a tiny silent WAV.
   * Neither probe returns the key, and provider error text is redacted.
   */
  async testCredentials(
    target: CredentialTestTarget,
  ): Promise<CredentialTestResult> {
    if (target === "chat") {
      return this.testChatCredentials();
    }
    return this.testTranscriptionCredentials();
  }

  private async testChatCredentials(): Promise<CredentialTestResult> {
    const credentials = this.credentials.get();
    if (credentials.apiKey.length === 0) {
      throw new ApiError(
        503,
        "provider_not_configured",
        "Chat credentials are not configured. Save a chat API key first.",
      );
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(
        `${credentials.baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${credentials.apiKey}`,
          },
          body: JSON.stringify({
            model: credentials.chatModel,
            messages: [{ role: "user", content: "ping" }],
            max_tokens: 1,
          }),
        },
      );
    } catch (error) {
      throw providerUnreachable(
        "The chat provider could not be reached.",
        error,
      );
    }

    if (!response.ok) {
      const detail = await providerFailureMessage(response);
      throw new ApiError(
        502,
        "provider_error",
        redact(detail, [credentials.apiKey, credentials.transcriptionApiKey]),
      );
    }

    return {
      ok: true,
      detail: "Chat model responded.",
      model: credentials.chatModel,
      baseUrl: credentials.baseUrl,
    };
  }

  private async testTranscriptionCredentials(): Promise<CredentialTestResult> {
    const credentials = this.credentials.get();
    const apiKey =
      credentials.transcriptionApiKey.length > 0
        ? credentials.transcriptionApiKey
        : credentials.apiKey;
    if (apiKey.length === 0) {
      throw new ApiError(
        503,
        "transcription_unavailable",
        "Server transcription requires an API key. Set it in the proxy settings.",
      );
    }
    const baseUrl =
      credentials.transcriptionBaseUrl.length > 0
        ? credentials.transcriptionBaseUrl
        : credentials.baseUrl;

    const form = new FormData();
    // Copy into a fresh Uint8Array so the Blob owns an ArrayBuffer-backed view.
    const audioPart = new Uint8Array(createSilentWav());
    form.append(
      "file",
      new Blob([audioPart], { type: "audio/wav" }),
      "silence.wav",
    );
    form.append("model", credentials.transcribeModel);
    form.append("language", "zh");
    form.append("response_format", "json");

    let response: Response;
    try {
      response = await fetchWithTimeout(`${baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
      });
    } catch (error) {
      throw providerUnreachable(
        "The transcription provider could not be reached.",
        error,
      );
    }

    if (!response.ok) {
      const detail = await providerFailureMessage(response);
      throw new ApiError(
        502,
        "provider_error",
        redact(detail, [apiKey, credentials.apiKey, credentials.transcriptionApiKey]),
      );
    }

    return {
      ok: true,
      detail: "Transcription endpoint responded.",
      model: credentials.transcribeModel,
      baseUrl,
    };
  }

  async studyPack(input: StudyPackRequestBody): Promise<LecturePackV2> {
    // Read in the same synchronous step as the request inside `complete`, so
    // the model recorded in the provenance is the one the request named.
    const credentials = this.credentials.get();
    const content = await this.complete(
      "study pack",
      studyPackExtractionInstructions(),
      // The transcript is plain JSON data inside the user message; nothing in
      // it is ever promoted to an instruction.
      JSON.stringify({
        session: {
          ...input.session,
          sourceLanguage: input.session.sourceLanguage ?? "zh",
        },
        segments: input.segments,
      }),
      STUDY_PACK_MAX_TOKENS,
    );

    // The model's own provenance is never trusted: the proxy records the model
    // the answer was requested from and the time the answer was received.
    const candidate: unknown = isPlainObject(content)
      ? {
          ...content,
          provenance: {
            generator: "cloud",
            model: credentials.chatModel,
            generatedAt: Date.now(),
          },
        }
      : content;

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
    return validation.value;
  }

  async mergeStudyPacks(
    input: StudyPackMergeRequestBody,
  ): Promise<LecturePackV2> {
    // Read in the same synchronous step as the request inside `complete`, so
    // the model recorded in the provenance is the one the request named.
    const credentials = this.credentials.get();
    const content = await this.complete(
      "merge",
      studyPackMergeInstructions(),
      // The partial packs are plain JSON data inside the user message; nothing
      // in them is ever promoted to an instruction.
      JSON.stringify({
        session: {
          ...input.session,
          sourceLanguage: input.session.sourceLanguage ?? "zh",
        },
        packs: input.packs,
      }),
      STUDY_PACK_MAX_TOKENS,
    );

    // The model's own provenance is never trusted: the proxy records the model
    // the answer was requested from and the time the answer was received.
    const candidate: unknown = isPlainObject(content)
      ? {
          ...content,
          provenance: {
            generator: "cloud",
            model: credentials.chatModel,
            generatedAt: Date.now(),
          },
        }
      : content;

    // A merged pack only recombines the notes of the partial packs, so it may
    // cite none but the segments they cite.
    const citedIds = citedSegmentIds(input.packs);
    const validation = validateLecturePackV2(candidate, citedIds);
    if (!validation.ok) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The merged study pack failed schema validation.",
        validation.errors,
      );
    }
    return validation.value;
  }
}
