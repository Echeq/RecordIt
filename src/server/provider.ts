import { teachingLanguageMismatch } from "../domain/teaching-output-language";
import { normalizeTeachingOutput } from "./teaching-output";
import {
  teachingModelPolicy,
  type ReasoningEffort,
} from "./teaching-model-policy";
import {
  deadline,
  TRANSLATION_TIMEOUT_MS,
  CREDENTIAL_TIMEOUT_MS,
} from "../domain/generation-policy";
import {
  serverGenerationPolicy,
  type GenerationContext,
  type GenerationEvent,
} from "./generation-context";
/**
 * Live provider: an OpenAI-compatible chat completion endpoint.
 *
 * The provider owns the API key and never exposes it to callers. Output is
 * forced to JSON and validated with the shared LecturePack validator; any
 * malformed response becomes a typed 502 instead of crashing the server.
 */

import type { CredentialStore } from "./credentials";
import {
  ApiError,
  type TranslateRequestBody,
  type TranslationItem,
} from "./contracts";
import {
  validateLecturePackV3,
  type LecturePackV3,
} from "../domain/lecturepack-v3";
import type {
  TeachingRequest,
  TeachingMergeRequest,
} from "./teaching-contracts";
import {
  loadStudyPackSkill,
  type StudyPackSkill,
} from "./study-pack-skill";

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
  teachingPack?(
    input: TeachingRequest,
    context?: GenerationContext,
  ): Promise<LecturePackV3>;
  teachingMerge?(
    input: TeachingMergeRequest,
    context?: GenerationContext,
  ): Promise<LecturePackV3>;
  translate(input: TranslateRequestBody): Promise<TranslationItem[]>;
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


function languageName(language: string): string {
  if (language === "en") return "English";
  if (language === "es") return "Spanish";
  return "Chinese";
}

/**
 * Read lazily for each generation so prompt edits take effect without keeping
 * stale instructions in memory. Translation and stub mode do not need the skill.
 */
function studyPackSkillDocuments(): StudyPackSkill {
  return loadStudyPackSkill();
}

/** Returns the shared teaching and schema contract for extraction. */
function studyPackExtractionInstructions(): string {
  return studyPackSkillDocuments().extraction;
}

/** Merge inherits the same teaching/schema contract, then adds synthesis rules. */
function studyPackMergeInstructions(): string {
  const documents = studyPackSkillDocuments();
  return [documents.extraction, documents.merge].join("\n\n");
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
const TEST_TIMEOUT_MS = CREDENTIAL_TIMEOUT_MS;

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
function providerUnreachable(message: string, error: unknown): ApiError {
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
    context?: GenerationContext,
    controls: { reasoningEffort?: ReasoningEffort } = {},
  ): Promise<unknown> {
    const credentials = this.credentials.get();
    if (!credentials.apiKey)
      throw new ApiError(
        503,
        "provider_not_configured",
        "Configure a Cloud AI provider first.",
      );
    const policy = serverGenerationPolicy();
    const limit =
      context?.timeoutMs ??
      (label === "translation"
        ? TRANSLATION_TIMEOUT_MS
        : label === "merge"
          ? policy.mergeMs
          : policy.extractMs);
    const bound = deadline(limit, context?.signal),
      started = Date.now();
    const emit = (event: GenerationEvent) =>
      context?.onEvent?.({ ...event, elapsedMs: Date.now() - started });
    const interrupted = () => {
      const cancelled =
        context?.signal?.aborted === true &&
        context.signal.reason?.name !== "TimeoutError";
      emit({
        stage: cancelled ? "client_cancelled" : "server_timeout",
        code: cancelled ? "client_cancelled" : "provider_timeout",
      });
      return new ApiError(
        cancelled ? 499 : 504,
        cancelled ? "client_cancelled" : "provider_timeout",
        cancelled
          ? "Generation cancelled. Your transcript is saved."
          : "The AI provider did not finish within the generation window. Your transcript is saved; retry manually.",
      );
    };
    const secrets = [credentials.apiKey, credentials.transcriptionApiKey];
    try {
      let attempt = 0;
      const send = async (jsonMode: boolean) => {
        bound.signal.throwIfAborted();
        attempt++;
        const sent = Date.now();
        emit({
          stage: "upstream_request",
          attempt,
          maxTokens,
          jsonMode,
          reasoningEffort: controls.reasoningEffort,
        });
        const response = await fetch(
          `${credentials.baseUrl}/chat/completions`,
          {
            method: "POST",
            signal: bound.signal,
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${credentials.apiKey}`,
            },
            body: JSON.stringify({
              model: credentials.chatModel,
              temperature: 0,
              max_tokens: maxTokens,
              stream: false,
              ...(controls.reasoningEffort
                ? { reasoning_effort: controls.reasoningEffort }
                : {}),
              ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
              messages: [
                { role: "system", content: system },
                { role: "user", content: user },
              ],
            }),
          },
        );
        emit({
          stage: "upstream_headers",
          attempt,
          httpStatus: response.status,
          headersMs: Date.now() - sent,
        });
        return response;
      };
      let response = await send(true);
      if (!response.ok) {
        const firstMessage = await providerFailureMessage(response);
        bound.signal.throwIfAborted();
        if (
          controls.reasoningEffort &&
          (response.status === 400 || response.status === 422) &&
          /reasoning_effort/i.test(firstMessage)
        ) {
          throw new ApiError(
            502,
            "reasoning_parameter_unsupported",
            "The provider rejected reasoning_effort. No automatic retry was made. The app operator must check the provider parameter support.",
          );
        }
        const rejectsJson =
          (response.status === 400 || response.status === 422) &&
          /response_format/i.test(firstMessage) &&
          /unsupported|not support|invalid|unknown|不支持/i.test(firstMessage);
        if (rejectsJson) {
          emit({ stage: "json_mode_rejected", httpStatus: response.status });
          response = await send(false);
        } else
          throw new ApiError(
            502,
            "provider_error",
            redact(
              `The ${label} provider returned HTTP ${response.status}: ${firstMessage}`,
              secrets,
            ),
          );
        if (!response.ok)
          throw new ApiError(
            502,
            "provider_error",
            redact(
              `The ${label} provider returned HTTP ${response.status}: ${await providerFailureMessage(response)}`,
              secrets,
            ),
          );
      }
      const bodyStart = Date.now();
      emit({ stage: "upstream_body_started" });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        if (bound.signal.aborted) throw interrupted();
        emit({ stage: "response_json", ok: false });
        throw new ApiError(
          502,
          "invalid_provider_response",
          "The provider response was not valid JSON.",
        );
      }
      bound.signal.throwIfAborted();
      const usage =
        isPlainObject(payload) && isPlainObject(payload.usage)
          ? payload.usage
          : {};
      const details = isPlainObject(usage.completion_tokens_details)
        ? usage.completion_tokens_details
        : {};
      const token = (value: unknown) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0
          ? value
          : undefined;
      const reason = firstChoiceFinishReason(payload);
      const finish =
        typeof reason === "string" &&
        ["stop", "length", "content_filter", "tool_calls"].includes(reason)
          ? reason
          : undefined;
      const choices =
        isPlainObject(payload) && Array.isArray(payload.choices)
          ? payload.choices
          : [];
      const first = isPlainObject(choices[0]) ? choices[0] : {};
      const message = isPlainObject(first.message) ? first.message : {};
      const responseCharacters =
        typeof message.content === "string" ? message.content.length : 0;
      const outputTokens = token(usage.completion_tokens),
        reasoningTokens = token(details.reasoning_tokens);
      const answerTokens =
        outputTokens !== undefined &&
        reasoningTokens !== undefined &&
        reasoningTokens <= outputTokens
          ? outputTokens - reasoningTokens
          : undefined;
      emit({
        stage: "upstream_body",
        bodyMs: Date.now() - bodyStart,
        inputTokens: token(usage.prompt_tokens),
        outputTokens,
        reasoningTokens,
        answerTokens,
        responseCharacters,
        finishReason: finish,
      });
      if (
        reason === "length" &&
        responseCharacters === 0 &&
        reasoningTokens !== undefined &&
        reasoningTokens > 0
      )
        throw new ApiError(
          502,
          "reasoning_budget_exhausted",
          `The model used ${reasoningTokens} tokens on reasoning and reached its output limit before returning a study pack. No automatic retry was made. The combined reasoning/answer budget and effort need adjustment.`,
        );
      if (reason === "length")
        throw new ApiError(
          502,
          "invalid_provider_response",
          `The ${label} answer was cut off (output/reasoning token limit). Retry manually with an appropriate model or budget.`,
        );
      const content = extractContent(payload);
      try {
        const result = parseJsonContent(content, secrets);
        emit({
          stage: "json_parsed",
          ok: true,
          responseCharacters: content.length,
        });
        return result;
      } catch (error) {
        emit({ stage: "json_parsed", ok: false });
        throw error;
      }
    } catch (error) {
      if (bound.signal.aborted) {
        if (
          error instanceof ApiError &&
          (error.code === "client_cancelled" ||
            error.code === "provider_timeout")
        )
          throw error;
        throw interrupted();
      }
      if (error instanceof ApiError) {
        emit({ stage: "provider_error", code: error.code });
        throw error;
      }
      emit({ stage: "transport_error", code: "provider_unavailable" });
      throw new ApiError(
        502,
        "provider_unavailable",
        `The ${label} provider could not be reached. Retry manually.`,
      );
    } finally {
      bound.dispose();
    }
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
      if (
        typeof candidate.id !== "string" ||
        typeof candidate.text !== "string"
      ) {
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
      response = await fetch(`${baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
      });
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
        redact(detail, [
          apiKey,
          credentials.apiKey,
          credentials.transcriptionApiKey,
        ]),
      );
    }

    return {
      ok: true,
      detail: "Transcription endpoint responded.",
      model: credentials.transcribeModel,
      baseUrl,
    };
  }

  async teachingPack(
    input: TeachingRequest,
    context?: GenerationContext,
  ): Promise<LecturePackV3> {
    return this.teachingCompletion(input, false, context);
  }
  async teachingMerge(
    input: TeachingMergeRequest,
    context?: GenerationContext,
  ): Promise<LecturePackV3> {
    return this.teachingCompletion(input, true, context);
  }
  private async teachingCompletion(
    input: TeachingRequest | TeachingMergeRequest,
    merge: boolean,
    context?: GenerationContext,
  ): Promise<LecturePackV3> {
    const credentials = this.credentials.get();
    const modelPolicy = teachingModelPolicy(
      input.segments.reduce((n, s) => n + s.zh.length, 0),
      merge,
      credentials.chatModel,
      credentials.baseUrl,
      process.env.STUDY_PACK_GLM_REASONING_EFFORT,
    );
    const content = await this.complete(
      merge ? "merge" : "study pack",
      [merge ? studyPackMergeInstructions() : studyPackExtractionInstructions(),
        input.session.studyPackLanguage === 'en'
          ? 'Write every teaching title, explanation, reminder and example in English. The transcript may be Chinese; translate its meaning into English. Preserve only necessary original names, source quotations and mathematical notation. Do not copy Chinese teaching prose into an English pack.'
          : 'Write every teaching title, explanation, reminder and example in Chinese (简体中文). Translate English source teaching prose; retain useful technical names and mathematical notation.',
        'All required keys must be present. Every section and example needs commonMistakes (use [] if none). Every example needs given and steps arrays. Every reminder needs tentative: true for unconfirmed or conditional announcements, otherwise false. Omit optional fields with no value; never emit null. Never omit top-level content groups or citations.'
      ].join('\n\n'),
      JSON.stringify(
        merge ? input : { session: input.session, segments: input.segments },
      ),
      modelPolicy.maxTokens,
      context,
      { reasoningEffort: modelPolicy.reasoningEffort },
    );
    const normalized = normalizeTeachingOutput(content);
    if (normalized.defaulted)
      context?.onEvent?.({
        stage: "output_normalized",
        ok: true,
        normalizationCount: normalized.changes.length,
      });
    const normalizedContent = normalized.value;
    const candidate = isPlainObject(normalizedContent)
      ? {
          ...normalizedContent,
          session: input.session,
          provenance: {
            generator: "cloud",
            model: credentials.chatModel,
            generatedAt: Date.now(),
          },
        }
      : normalizedContent;
    const result = validateLecturePackV3(
      candidate,
      new Set(input.segments.map((s) => s.id)),
    );
    context?.onEvent?.({ stage: "schema_validated", ok: result.ok });
    if (!result.ok)
      throw new ApiError(
        502,
        "invalid_provider_response",
        "Teaching pack failed schema validation.",
        result.errors,
      );
    const languageMismatch = teachingLanguageMismatch(result.value);
    context?.onEvent?.({ stage: "output_language_checked", ok: !languageMismatch });
    if (languageMismatch) throw new ApiError(502, "output_language_mismatch",
      `The AI returned teaching content in the wrong language. Requested ${input.session.studyPackLanguage === 'en' ? 'English' : 'Chinese'}. Your transcript is saved; retry manually. No automatic paid retry was made.`);
    return result.value;
  }
}
