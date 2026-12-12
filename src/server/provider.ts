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
 *
 * Audio is transcribed either through the OpenAI-compatible audio endpoint
 * or, when the saved settings select it, through Alibaba Cloud Qwen3-ASR with
 * its native DashScope protocol, its OpenAI-compatible one or, for the
 * realtime model, its WebSocket endpoint.
 */

import type { CredentialStore } from "./credentials";
import {
  ApiError,
  PCM_MIME_TYPE,
  PCM_SAMPLE_RATE_HZ,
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

/** Size of the RIFF/WAVE header `wavHeader` builds, in bytes. */
const WAV_HEADER_BYTES = 44;

/**
 * Builds the RIFF/WAVE header of a mono 16-bit PCM file that holds
 * `dataBytes` of samples recorded at `sampleRate`.
 */
function wavHeader(dataBytes: number, sampleRate: number): Buffer {
  const channels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const header = Buffer.alloc(WAV_HEADER_BYTES);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  header.writeUInt16LE(channels * bytesPerSample, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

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
  const frameCount = Math.max(1, Math.round(sampleRate * durationSeconds));
  // One 16-bit sample on the single channel per frame.
  const dataBytes = frameCount * 2;
  const buffer = Buffer.alloc(WAV_HEADER_BYTES + dataBytes);
  wavHeader(dataBytes, sampleRate).copy(buffer);
  // The sample area stays zero-filled: silence.

  return buffer;
}

/**
 * Wraps raw 16-bit little-endian mono PCM in a WAV file by prepending its
 * 44-byte RIFF/WAVE header. The samples are copied, so the file owns its
 * bytes.
 */
export function pcmToWav(pcm: Buffer, sampleRate = 16_000): Buffer {
  return Buffer.concat([wavHeader(pcm.length, sampleRate), pcm]);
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

/** The typed 502 of a request that ran out of time. */
function providerTimeout(message: string, timeoutMs: number): ApiError {
  return new ApiError(
    502,
    "provider_timeout",
    `${message} The request timed out after ${timeoutMs / 1000} seconds.`,
  );
}

/**
 * Maps a transport failure onto a typed 502 without echoing the key.
 * `timeoutMs` is the deadline the caller gave its request.
 */
function providerUnreachable(
  message: string,
  error: unknown,
  timeoutMs: number = TEST_TIMEOUT_MS,
): ApiError {
  if (errorName(error) === "AbortError") {
    return providerTimeout(message, timeoutMs);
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

/**
 * The provider's own failure message, or undefined when its error body
 * carries none.
 */
async function providerFailureDetail(
  response: Response,
): Promise<string | undefined> {
  let raw = "";
  try {
    raw = await response.text();
  } catch {
    raw = "";
  }

  if (raw.trim().length === 0) {
    return undefined;
  }
  try {
    return readProviderMessage(JSON.parse(raw));
  } catch {
    return raw.trim();
  }
}

/** Extracts the provider's own failure message, capped and fallback-safe. */
async function providerFailureMessage(response: Response): Promise<string> {
  const message =
    (await providerFailureDetail(response)) ??
    `The provider returned HTTP ${response.status}.`;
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

/** Deadline for one Qwen3-ASR request, connecting, sending and reading. */
const QWEN_ASR_TIMEOUT_MS = 20_000;

/** Longest audio Alibaba Cloud accepts from Qwen3-ASR once base64-encoded. */
const QWEN_ASR_MAX_BASE64_BYTES = 10 * 1024 * 1024;

/** Base URL suffix that selects the native DashScope protocol. */
const DASHSCOPE_SUFFIX = "/api/v1";

/** Base URL suffix that selects the OpenAI-compatible protocol. */
const COMPATIBLE_MODE_SUFFIX = "/compatible-mode/v1";

/**
 * The two protocols Alibaba Cloud exposes Qwen3-ASR through. The end of the
 * configured base URL decides which one a request uses.
 */
type QwenAsrProtocol = "dashscope" | "openai-compatible";

/** The protocol and base URL one Qwen3-ASR request is sent to. */
interface QwenAsrEndpoint {
  readonly protocol: QwenAsrProtocol;
  /** The configured base URL without trailing slashes. */
  readonly baseUrl: string;
}

/**
 * Where a Qwen3-ASR request goes, and which secrets must never appear in an
 * error message. It is resolved from the saved credentials on every request,
 * so a runtime change takes effect without a restart.
 */
interface QwenAsrTarget {
  /** The transcription key, or the chat key when no transcription key is set. */
  readonly apiKey: string;
  /** The transcription base URL, or the chat base URL when it is unset. */
  readonly baseUrl: string;
  /** A Qwen3-ASR model, for example `qwen3-asr-flash`. */
  readonly model: string;
  /** Both saved keys, redacted from any provider message. */
  readonly secrets: readonly string[];
}

/** One audio clip and how it is described to the provider. */
interface AudioClip {
  readonly audio: Buffer;
  readonly mimeType: string;
  readonly language: "zh" | "en";
}

/**
 * Resolves the protocol a Qwen3-ASR base URL selects.
 *
 * A base URL ending in `/api/v1` selects the native DashScope protocol, for
 * the generic `https://dashscope.aliyuncs.com/api/v1` and for the
 * workspace-specific hosts of the same form. One ending in
 * `/compatible-mode/v1` selects the OpenAI-compatible protocol. Any other
 * ending is a configuration error.
 */
function qwenAsrEndpoint(baseUrl: string): QwenAsrEndpoint {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith(DASHSCOPE_SUFFIX)) {
    return { protocol: "dashscope", baseUrl: trimmed };
  }
  if (trimmed.endsWith(COMPATIBLE_MODE_SUFFIX)) {
    return { protocol: "openai-compatible", baseUrl: trimmed };
  }
  throw new ApiError(
    502,
    "transcription_provider_error",
    "The transcription base URL for Qwen3-ASR must end in /api/v1 or /compatible-mode/v1.",
  );
}

/**
 * Builds the JSON request one protocol expects. Both carry the audio as a
 * base64 data URI and the request language in `asr_options`.
 */
function qwenAsrRequest(
  clip: AudioClip,
  target: QwenAsrTarget,
  endpoint: QwenAsrEndpoint,
): { readonly url: string; readonly init: RequestInit } {
  const authorization = `Bearer ${target.apiKey}`;
  const data = `data:${clip.mimeType};base64,${clip.audio.toString("base64")}`;
  const asrOptions = { language: clip.language, enable_itn: true };

  if (endpoint.protocol === "dashscope") {
    return {
      url: `${endpoint.baseUrl}/services/aigc/multimodal-generation/generation`,
      init: {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization,
          // Ask for one JSON answer instead of a stream of server events.
          "x-dashscope-sse": "disable",
        },
        body: JSON.stringify({
          model: target.model,
          input: {
            messages: [{ role: "user", content: [{ audio: data }] }],
          },
          parameters: {
            result_format: "message",
            asr_options: asrOptions,
          },
        }),
      },
    };
  }
  return {
    url: `${endpoint.baseUrl}/chat/completions`,
    init: {
      method: "POST",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify({
        model: target.model,
        messages: [
          {
            role: "user",
            content: [{ type: "input_audio", input_audio: { data } }],
          },
        ],
        stream: false,
        asr_options: asrOptions,
      }),
    },
  };
}

/**
 * Sends one audio clip to Alibaba Cloud Qwen3-ASR and returns the raw answer.
 * A request that cannot be completed becomes a typed 502.
 */
async function requestQwenAsr(
  clip: AudioClip,
  target: QwenAsrTarget,
  endpoint: QwenAsrEndpoint,
): Promise<Response> {
  const { url, init } = qwenAsrRequest(clip, target, endpoint);
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(QWEN_ASR_TIMEOUT_MS),
    });
  } catch (error) {
    throw providerUnreachable(
      "The transcription provider could not be reached.",
      error,
      QWEN_ASR_TIMEOUT_MS,
    );
  }
  return response;
}

/**
 * Reads the transcript from a native DashScope answer:
 * `output.choices[0].message.content[0].text`.
 */
function readDashScopeTranscript(payload: unknown): string {
  const output = isPlainObject(payload) ? payload.output : undefined;
  const choices = isPlainObject(output) ? output.choices : undefined;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  if (!isPlainObject(first)) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The transcription provider returned no completion choices.",
    );
  }
  const content = isPlainObject(first.message)
    ? first.message.content
    : undefined;
  const part: unknown = Array.isArray(content) ? content[0] : undefined;
  const text = isPlainObject(part) ? part.text : undefined;
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The transcription provider returned empty completion content.",
    );
  }
  return text;
}

/** Transcribes one clip with Qwen3-ASR, mapping every failure to a typed error. */
async function transcribeWithQwenAsr(
  clip: AudioClip,
  target: QwenAsrTarget,
): Promise<{ text: string }> {
  const endpoint = qwenAsrEndpoint(target.baseUrl);

  // Base64 writes four characters for every three audio bytes and grows the
  // clip by a third. Stop before encoding or sending anything when the
  // result would not fit the provider's limit.
  if (4 * Math.ceil(clip.audio.length / 3) > QWEN_ASR_MAX_BASE64_BYTES) {
    throw new ApiError(
      413,
      "payload_too_large",
      "Audio for Qwen3-ASR must stay under 7 MB before encoding.",
    );
  }

  const response = await requestQwenAsr(clip, target, endpoint);

  if (!response.ok) {
    const detail = (await providerFailureDetail(response))?.slice(
      0,
      MAX_PROVIDER_MESSAGE_LENGTH,
    );
    const message =
      detail === undefined
        ? `The transcription provider returned HTTP ${response.status}.`
        : `The transcription provider returned HTTP ${response.status}: ${detail}`;
    throw new ApiError(502, "provider_error", redact(message, target.secrets));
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

  return {
    text:
      endpoint.protocol === "dashscope"
        ? readDashScopeTranscript(payload)
        : extractContent(payload),
  };
}

/** Verifies the Qwen3-ASR credentials by sending a short silence. */
async function testQwenAsrCredentials(
  target: QwenAsrTarget,
): Promise<CredentialTestResult> {
  const endpoint = qwenAsrEndpoint(target.baseUrl);
  const response = await requestQwenAsr(
    { audio: createSilentWav(), mimeType: "audio/wav", language: "zh" },
    target,
    endpoint,
  );

  if (!response.ok) {
    const detail = await providerFailureMessage(response);
    throw new ApiError(502, "provider_error", redact(detail, target.secrets));
  }

  return {
    ok: true,
    detail: "Transcription endpoint responded.",
    model: target.model,
    baseUrl: target.baseUrl,
  };
}

/** The Qwen3-ASR model that transcribes over WebSocket instead of HTTP. */
const QWEN_REALTIME_MODEL = "qwen3-asr-flash-realtime";

/**
 * Path of the realtime WebSocket endpoint. It listens on the host of the
 * transcription base URL, whatever protocol suffix that URL ends in.
 */
const QWEN_REALTIME_PATH = "/api-ws/v1/realtime";

/**
 * PCM bytes sent in one `input_audio_buffer.append` event: one second of
 * 16 kHz 16-bit mono audio, far below the 15 MiB the endpoint allows per
 * event.
 */
const QWEN_REALTIME_CHUNK_BYTES = 32_000;

/** Returns true when a Qwen3-ASR model transcribes over WebSocket. */
function isQwenRealtimeModel(model: string): boolean {
  return model === QWEN_REALTIME_MODEL;
}

/** The fields of a WebSocket event that a realtime session reads. */
export interface RealtimeSocketEvent {
  /** The text of a message event. */
  readonly data?: unknown;
  /** The close code of a close event. */
  readonly code?: unknown;
}

/**
 * The part of the WebSocket client API a realtime session uses.
 *
 * Node's built-in client satisfies it. It is declared here because this
 * project also loads the DOM `WebSocket` type, which does not know the
 * connection headers Node's client accepts.
 */
export interface RealtimeSocket {
  addEventListener(
    type: "open" | "message" | "error" | "close",
    listener: (event: RealtimeSocketEvent) => void,
  ): void;
  /** Queues one text message. Allowed once the connection is open. */
  send(data: string): void;
  /** Starts closing the connection. */
  close(code?: number, reason?: string): void;
}

/** Opens the authenticated WebSocket connection of one realtime session. */
export type RealtimeSocketFactory = (
  url: string,
  headers: Readonly<Record<string, string>>,
) => RealtimeSocket;

/** The connection options of Node's WebSocket client that the proxy sets. */
interface RealtimeSocketOptions {
  readonly headers: Readonly<Record<string, string>>;
}

/** The part of the global WebSocket constructor that the proxy calls. */
interface RealtimeSocketConstructor {
  new (url: string, options: RealtimeSocketOptions): RealtimeSocket;
}

/** Failure of a realtime session that the provider gave no reason for. */
const REALTIME_UNREACHABLE_MESSAGE =
  "The transcription provider could not be reached.";

/** Why a realtime session ended early: the provider dropped its connection. */
const REALTIME_CLOSED_MESSAGE =
  "The transcription provider closed the connection before finishing the session";

/** Connects with the WebSocket client built into Node.js 22.4 and newer. */
function connectRealtimeSocket(
  url: string,
  headers: Readonly<Record<string, string>>,
): RealtimeSocket {
  const Client = globalThis.WebSocket as unknown as RealtimeSocketConstructor;
  return new Client(url, { headers });
}

/** The WebSocket client in use. Only tests replace it. */
let realtimeSocketFactory: RealtimeSocketFactory = connectRealtimeSocket;

/**
 * Replaces the WebSocket client of the realtime transcription, and restores
 * the built-in client when called without an argument. Only tests call it.
 */
export function setRealtimeSocketFactory(
  factory: RealtimeSocketFactory | undefined,
): void {
  realtimeSocketFactory = factory ?? connectRealtimeSocket;
}

/**
 * The WebSocket endpoint of the realtime model for a Qwen3-ASR base URL.
 *
 * Returns undefined when the base URL is not an absolute http(s) URL.
 */
function qwenRealtimeUrl(baseUrl: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return undefined;
  }
  const scheme = parsed.protocol === "https:" ? "wss:" : "ws:";
  const model = encodeURIComponent(QWEN_REALTIME_MODEL);
  return `${scheme}//${parsed.host}${QWEN_REALTIME_PATH}?model=${model}`;
}

/** Numbers the client events of the proxy, so every event_id is unique. */
let realtimeEventCounter = 0;

/**
 * The client events of one manual-mode session, in order: the session
 * settings, the audio in one-second pieces, the commit that asks for the
 * transcription of the whole buffer, and the finish that ends the session.
 */
function qwenRealtimeEvents(pcm: Buffer, language: "zh" | "en"): string[] {
  const event = (type: string, fields: Record<string, unknown>): string =>
    JSON.stringify({
      event_id: `proxy_${++realtimeEventCounter}`,
      type,
      ...fields,
    });

  const events = [
    event("session.update", {
      session: {
        modalities: ["text"],
        input_audio_format: "pcm",
        sample_rate: PCM_SAMPLE_RATE_HZ,
        input_audio_transcription: { language },
        // Manual mode: nothing is transcribed until the buffer is committed.
        turn_detection: null,
      },
    }),
  ];
  for (
    let offset = 0;
    offset < pcm.length;
    offset += QWEN_REALTIME_CHUNK_BYTES
  ) {
    events.push(
      event("input_audio_buffer.append", {
        audio: pcm
          .subarray(offset, offset + QWEN_REALTIME_CHUNK_BYTES)
          .toString("base64"),
      }),
    );
  }
  events.push(event("input_audio_buffer.commit", {}));
  events.push(event("session.finish", {}));
  return events;
}

/**
 * Reads one server event for a running session.
 *
 * Returns `"finished"` when the session is over, and the error to fail with
 * when the server reports one. The transcript of every completed recognition
 * is appended to `transcripts`. Any other message is ignored: the endpoint
 * also announces the session, and an unknown event type must not end it.
 */
function applyRealtimeEvent(
  data: unknown,
  transcripts: string[],
  secrets: readonly string[],
): ApiError | "finished" | undefined {
  if (typeof data !== "string") {
    return undefined;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (!isPlainObject(payload)) {
    return undefined;
  }
  if (payload.type === "session.finished") {
    return "finished";
  }
  if (
    payload.type === "conversation.item.input_audio_transcription.completed"
  ) {
    const transcript = payload.transcript;
    if (typeof transcript === "string" && transcript.trim().length > 0) {
      transcripts.push(transcript.trim());
    }
    return undefined;
  }
  if (payload.type === "error") {
    const message =
      readProviderMessage(payload) ??
      "The transcription provider reported an error without a message.";
    return new ApiError(
      502,
      "provider_error",
      redact(
        `The transcription provider returned an error: ${message}`,
        secrets,
      ).slice(0, MAX_PROVIDER_MESSAGE_LENGTH),
    );
  }
  return undefined;
}

/**
 * Runs one realtime session on a fresh WebSocket connection.
 *
 * `events` are sent as soon as the connection is open. The promise resolves
 * with the transcripts joined by a space, an empty string for silence, once
 * the server finishes the session. It rejects with a typed 502 when the
 * server reports an error, the connection fails or closes before the session
 * finishes, or the session misses its deadline.
 */
function runRealtimeSession(
  url: string,
  headers: Readonly<Record<string, string>>,
  events: readonly string[],
  secrets: readonly string[],
): Promise<{ text: string }> {
  let socket: RealtimeSocket;
  try {
    socket = realtimeSocketFactory(url, headers);
  } catch (error) {
    return Promise.reject(
      providerUnreachable(
        REALTIME_UNREACHABLE_MESSAGE,
        error,
        QWEN_ASR_TIMEOUT_MS,
      ),
    );
  }

  return new Promise((resolve, reject) => {
    const transcripts: string[] = [];
    // The server, the connection and the deadline can all end the session.
    // The first one to do so decides its outcome.
    let settled = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;

    const settle = (error: ApiError | undefined): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      // Releases a connection the session no longer needs, or gave up on.
      socket.close();
      if (error === undefined) {
        resolve({ text: transcripts.join(" ") });
      } else {
        reject(error);
      }
    };

    deadline = setTimeout(() => {
      settle(
        providerTimeout(REALTIME_UNREACHABLE_MESSAGE, QWEN_ASR_TIMEOUT_MS),
      );
    }, QWEN_ASR_TIMEOUT_MS);

    socket.addEventListener("open", () => {
      try {
        for (const event of events) {
          socket.send(event);
        }
      } catch (error) {
        settle(
          providerUnreachable(
            REALTIME_UNREACHABLE_MESSAGE,
            error,
            QWEN_ASR_TIMEOUT_MS,
          ),
        );
      }
    });

    // An ignored event leaves the session running; only a finished session
    // settles it without an error.
    socket.addEventListener("message", (event) => {
      const outcome = applyRealtimeEvent(event.data, transcripts, secrets);
      if (outcome === "finished") {
        settle(undefined);
      } else if (outcome !== undefined) {
        settle(outcome);
      }
    });

    // A failed connection is reported as an error event, then a close event.
    socket.addEventListener("error", () => {
      settle(providerUnreachable(REALTIME_UNREACHABLE_MESSAGE, undefined));
    });

    socket.addEventListener("close", (event) => {
      const code =
        typeof event.code === "number" ? ` (close code ${event.code})` : "";
      settle(
        new ApiError(
          502,
          "provider_unavailable",
          `${REALTIME_CLOSED_MESSAGE}${code}.`,
        ),
      );
    });
  });
}

/**
 * Transcribes raw PCM with Qwen3-ASR-Realtime over WebSocket.
 *
 * The whole clip is appended to the session's buffer, committed once and
 * followed by `session.finish`, so the server transcribes it as one
 * utterance and then ends the session.
 */
async function transcribeQwenRealtime(
  clip: AudioClip,
  target: QwenAsrTarget,
): Promise<{ text: string }> {
  if (clip.mimeType !== PCM_MIME_TYPE) {
    throw new ApiError(
      400,
      "validation_error",
      "Realtime transcription only accepts raw PCM audio, sent as audio/pcm.",
    );
  }
  // Checks the protocol suffix of the base URL before anything is sent.
  const endpoint = qwenAsrEndpoint(target.baseUrl);
  const url = qwenRealtimeUrl(endpoint.baseUrl);
  if (url === undefined) {
    throw new ApiError(
      502,
      "transcription_provider_error",
      "The transcription base URL for Qwen3-ASR must be an absolute URL.",
    );
  }
  if (typeof globalThis.WebSocket !== "function") {
    throw new ApiError(
      503,
      "transcription_unavailable",
      "Realtime transcription needs Node.js 22.4 or newer.",
    );
  }

  return runRealtimeSession(
    url,
    {
      authorization: `Bearer ${target.apiKey}`,
      "openai-beta": "realtime=v1",
    },
    qwenRealtimeEvents(clip.audio, clip.language),
    target.secrets,
  );
}

/**
 * Verifies the Qwen3-ASR-Realtime credentials with a short silence.
 *
 * The session succeeds when the server finishes it, whether or not it
 * transcribed anything: silence normally yields no transcript.
 */
async function testQwenRealtimeCredentials(
  target: QwenAsrTarget,
): Promise<CredentialTestResult> {
  // The samples of the silent WAV start right after its 44-byte header.
  await transcribeQwenRealtime(
    {
      audio: createSilentWav().subarray(WAV_HEADER_BYTES),
      mimeType: PCM_MIME_TYPE,
      language: "zh",
    },
    target,
  );
  return {
    ok: true,
    detail: "Transcription endpoint responded.",
    model: target.model,
    baseUrl: target.baseUrl,
  };
}

/**
 * Prepares one clip for an HTTP transcription.
 *
 * Raw PCM has no header, so an endpoint cannot tell its format from the
 * bytes alone. It is wrapped in a WAV file, which every HTTP path already
 * accepts.
 */
function httpClip(
  audio: Buffer,
  mimeType: string,
  language: "zh" | "en",
): AudioClip {
  if (mimeType !== PCM_MIME_TYPE) {
    return { audio, mimeType, language };
  }
  return { audio: pcmToWav(audio), mimeType: "audio/wav", language };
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

    if (credentials.transcriptionApi === "qwen-asr") {
      const target: QwenAsrTarget = {
        apiKey,
        baseUrl,
        model: credentials.transcribeModel,
        secrets: [credentials.apiKey, credentials.transcriptionApiKey],
      };
      if (isQwenRealtimeModel(target.model)) {
        return transcribeQwenRealtime({ audio, mimeType, language }, target);
      }
      return transcribeWithQwenAsr(httpClip(audio, mimeType, language), target);
    }

    // Raw PCM becomes a WAV file, so this endpoint keeps receiving audio it
    // can identify.
    const clip = httpClip(audio, mimeType, language);
    const form = new FormData();
    // Copy into a fresh Uint8Array so the Blob owns an ArrayBuffer-backed view.
    const audioPart = new Uint8Array(clip.audio);
    form.append(
      "file",
      new Blob([audioPart], { type: clip.mimeType }),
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
   * Chat sends one "ping" completion; transcription uploads a tiny silent WAV,
   * or streams its samples to the realtime endpoint when that model is saved.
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

    if (credentials.transcriptionApi === "qwen-asr") {
      const target: QwenAsrTarget = {
        apiKey,
        baseUrl,
        model: credentials.transcribeModel,
        secrets: [
          apiKey,
          credentials.apiKey,
          credentials.transcriptionApiKey,
        ],
      };
      if (isQwenRealtimeModel(target.model)) {
        return testQwenRealtimeCredentials(target);
      }
      return testQwenAsrCredentials(target);
    }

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
    const baseInstructions = [
      merge ? studyPackMergeInstructions() : studyPackExtractionInstructions(),
      input.session.studyPackLanguage === 'en'
        ? 'Write every teaching title, explanation, reminder and example in English. The transcript may be Chinese; translate its meaning into English. Preserve only necessary original names, source quotations and mathematical notation. Do not copy Chinese teaching prose into an English pack.'
        : 'Write every teaching title, explanation, reminder and example in Chinese (简体中文). Translate English source teaching prose; retain useful technical names and mathematical notation.',
      'All required keys must be present. Every section and example needs commonMistakes (use [] if none). Every example needs given and steps arrays. Every reminder needs tentative: true for unconfirmed or conditional announcements, otherwise false. Omit optional fields with no value; never emit null. Never omit top-level content groups or citations.',
      'courseSummary.sections must contain at least one section. Never return an empty sections array, even for a very short transcript; summarize what the transcript says in one section.',
    ].join('\n\n');
    const userContent = JSON.stringify(
      merge ? input : { session: input.session, segments: input.segments },
    );
    const knownIds = new Set(input.segments.map((s) => s.id));
    const prepare = (content: unknown) => {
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
      const result = validateLecturePackV3(candidate, knownIds);
      context?.onEvent?.({ stage: "schema_validated", ok: result.ok });
      return result;
    };
    const sectionsRejected = (errors: readonly string[]) =>
      errors.some(
        (error) =>
          error === "courseSummary.sections: required" ||
          error ===
            "courseSummary.sections: at least one teaching section required",
      );
    let result = prepare(
      await this.complete(
        merge ? "merge" : "study pack",
        baseInstructions,
        userContent,
        modelPolicy.maxTokens,
        context,
        { reasoningEffort: modelPolicy.reasoningEffort },
      ),
    );
    if (!result.ok && sectionsRejected(result.errors)) {
      context?.onEvent?.({ stage: "schema_retry", ok: false });
      result = prepare(
        await this.complete(
          merge ? "merge" : "study pack",
          baseInstructions +
            '\n\nREPAIR: The previous answer was rejected because courseSummary.sections was empty. Return the complete corrected JSON object with at least one teaching section built only from the transcript. Do not return an empty array and do not change unrelated fields.',
          userContent,
          modelPolicy.maxTokens,
          context,
          { reasoningEffort: modelPolicy.reasoningEffort },
        ),
      );
    }
    if (!result.ok)
      throw new ApiError(
        502,
        "invalid_provider_response",
        sectionsRejected(result.errors)
          ? "The AI returned a study pack with no sections. Your transcript is saved; retry, or choose On-device Basic."
          : "Teaching pack failed schema validation.",
        result.errors,
      );
    const languageMismatch = teachingLanguageMismatch(result.value);
    context?.onEvent?.({ stage: "output_language_checked", ok: !languageMismatch });
    if (languageMismatch) throw new ApiError(502, "output_language_mismatch",
      `The AI returned teaching content in the wrong language. Requested ${input.session.studyPackLanguage === 'en' ? 'English' : 'Chinese'}. Your transcript is saved; retry manually. No automatic paid retry was made.`);
    return result.value;
  }
}
