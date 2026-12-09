/**
 * Live provider: an OpenAI-compatible chat completion endpoint.
 *
 * The provider owns the API key and never exposes it to callers. Output is
 * forced to JSON and validated with the shared LecturePack validator; any
 * malformed response becomes a typed 502 instead of crashing the server.
 */

import { validateLecturePack, type LecturePackV1 } from "../domain/lecturepack";
import type { CredentialStore } from "./credentials";
import {
  ApiError,
  type StudyPackRequestBody,
  type TranslateRequestBody,
  type TranslationItem,
} from "./contracts";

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
  studyPack(input: StudyPackRequestBody): Promise<LecturePackV1>;
  transcribe(
    audio: Buffer,
    mimeType: string,
    language: "zh" | "en",
  ): Promise<{ text: string }>;
  testCredentials(target: CredentialTestTarget): Promise<CredentialTestResult>;
}

interface ChatCompletionChoice {
  readonly message?: { readonly content?: unknown };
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

const STUDY_PACK_SYSTEM_PROMPT = [
  "You are a study-pack generator for lecture transcripts in the request's source language.",
  "Return only one JSON object matching LecturePack JSON v1 exactly.",
  'Top-level keys: "schemaVersion" (always "LecturePack JSON v1"), "session", "summary", "glossary", "dates", "flashcards", "quiz", "offTopic", "provenance".',
  '"session" must copy the provided session, including its "sourceLanguage" (default "zh") and "targetLanguage".',
  '"summary" has "text" and 3-5 "keyPoints".',
  '"glossary" has 5 entries with "term","zh","en", optional "es", and non-empty "segmentIds".',
  '"dates" has 0-2 entries with "label","value","kind" ("exam"|"deadline"|"other") and non-empty "segmentIds".',
  '"flashcards" has exactly 12 entries with "id","front","back" and non-empty "segmentIds".',
  '"quiz" has exactly 5 entries with "id","question","options" (exactly 4 strings), "answerIndex" (0-3) and non-empty "segmentIds".',
  '"offTopic" has 0-1 entries with "id","text" and non-empty "segmentIds".',
  '"provenance" is {"generator":"cloud","model":"<model name>","generatedAt":<epoch ms>}.',
  "Every segmentIds value must reference ids that exist in the provided segments.",
  "Do not add commentary or extra keys.",
].join(" ");

function languageName(language: string): string {
  if (language === "en") return "English";
  if (language === "es") return "Spanish";
  return "Chinese";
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
        "The translation provider could not be reached.",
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
              `The translation provider returned HTTP ${response.status}: ${message}`,
              secrets,
            ),
          );
        }
      } else {
        throw new ApiError(
          502,
          "provider_error",
          redact(
            `The translation provider returned HTTP ${response.status}: ${firstMessage}`,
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

    return parseJsonContent(extractContent(payload), secrets);
  }

  async translate(input: TranslateRequestBody): Promise<TranslationItem[]> {
    const sourceLang = input.sourceLang ?? "zh";
    const content = await this.complete(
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

  async studyPack(input: StudyPackRequestBody): Promise<LecturePackV1> {
    const content = await this.complete(
      STUDY_PACK_SYSTEM_PROMPT,
      JSON.stringify({
        session: input.session,
        segments: input.segments,
        model: this.credentials.get().chatModel,
      }),
      4000,
    );

    const validation = validateLecturePack(content);
    if (!validation.ok) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The provider study pack failed schema validation.",
        validation.errors,
      );
    }
    return validation.value;
  }
}
