/**
 * Companion-proxy ASR adapter.
 *
 * The browser captures the shared microphone stream as uncompressed PCM
 * (16-bit, 16 kHz, mono; see `pcm-capture.ts`) and posts it in buffers of
 * `segmentMs` to `POST {baseUrl}/v1/transcribe` on the local companion proxy,
 * with the content type `audio/pcm;rate=16000`. The proxy owns the
 * transcription key; the app never sees it. Only browser APIs are
 * referenced, always through `globalThis` guards, so importing this module
 * in Node or Jest never touches `window` or `fetch`.
 *
 * The stream comes from `acquireMicStream()`: the adapter never opens its
 * own microphone prompt and never stops the stream's tracks, because the
 * recorder may still be using them.
 *
 * Buffers are posted one at a time. A final `RawSegment` is emitted when its
 * response arrives, so transcripts stay in recording order even if the proxy
 * answers out of order. There are no partials: `capabilities.interim` is
 * `false` because a buffer is only transcribed once it is complete.
 */

import { apiBaseUrl } from "../recordit/ai-settings";
import { acquireMicStream } from "../recorder/mic-stream";
import {
  PCM_SAMPLE_RATE,
  pcm16Rms,
  type PcmCapture,
  startPcmCapture,
} from "./pcm-capture";
import type {
  AsrAdapter,
  AsrLanguage,
  AsrStartOptions,
  RawSegment,
} from "./types";

export { pcm16Rms } from "./pcm-capture";

const DEFAULT_SEGMENT_MS = 5000;
const MIN_SEGMENT_MS = 500;
const CONFIDENCE = 0.9;
/**
 * stop() waits this long for the upload queue to drain. It is deliberately
 * patient: the final buffer may still be uploading when Stop is pressed, and
 * cutting the drain short would drop the last transcript segment. Only a hung
 * upload hits this ceiling.
 */
const STOP_TIMEOUT_MS = 12000;

/** Bytes of 16 kHz mono 16-bit PCM in one millisecond of audio. */
const PCM_BYTES_PER_MS = (PCM_SAMPLE_RATE * 2) / 1000;

/**
 * Buffers whose RMS stays below this level are silence and are not
 * uploaded. It is the gate the local Whisper adapter uses.
 */
const SILENCE_RMS = 0.002;

const SECURE_CONTEXT_MESSAGE =
  "Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or on localhost.";
const FETCH_UNAVAILABLE_MESSAGE =
  "Transcription: fetch is not available in this browser.";

/** Container candidates, most preferred first. */
const SEGMENT_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
] as const;

/** The proxy receives raw PCM and wraps it as WAV when a provider needs it. */
const POST_CONTENT_TYPE = `audio/pcm;rate=${PCM_SAMPLE_RATE}`;

interface MediaTrackLike {
  stop(): void;
}

interface MediaStreamLike {
  getTracks(): MediaTrackLike[];
}

interface WindowLike {
  isSecureContext?: boolean;
}

interface DataAvailableEventLike {
  readonly data?: unknown;
}

interface MediaRecorderLike {
  readonly state: string;
  ondataavailable: ((event: DataAvailableEventLike) => void) | null;
  onstop: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

interface MediaRecorderConstructorLike {
  new (
    stream: MediaStreamLike,
    options?: { mimeType?: string },
  ): MediaRecorderLike;
  isTypeSupported?(mimeType: string): boolean;
}

interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

type FetchLike = (
  input: string,
  init: {
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body: unknown;
  },
) => Promise<FetchResponseLike>;

/** Options accepted by `createWebServerAsrAdapter`. */
export interface WebServerAsrOptions {
  /**
   * Origin of the companion proxy. Empty means same-origin. When omitted,
   * `apiBaseUrl()` decides.
   */
  readonly baseUrl?: string;
  /** Length of one uploaded audio buffer. Defaults to 5000 ms. */
  readonly segmentMs?: number;
}

function browserWindow(): WindowLike | null {
  const scope = globalThis as unknown as { window?: WindowLike };
  return scope.window ?? null;
}

function browserFetch(): FetchLike | null {
  const scope = globalThis as unknown as { fetch?: unknown };
  return typeof scope.fetch === "function" ? (scope.fetch as FetchLike) : null;
}

function nowMs(): number {
  const scope = globalThis as unknown as {
    performance?: { now(): number };
  };
  const performance = scope.performance;
  return performance !== undefined && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/** Picks the first segment container the browser can actually encode. */
export function pickSegmentMime(
  constructor: MediaRecorderConstructorLike | null,
): string {
  if (constructor === null) {
    return SEGMENT_MIME_CANDIDATES[0];
  }
  if (typeof constructor.isTypeSupported !== "function") {
    return SEGMENT_MIME_CANDIDATES[0];
  }
  for (const mimeType of SEGMENT_MIME_CANDIDATES) {
    try {
      if (constructor.isTypeSupported(mimeType)) {
        return mimeType;
      }
    } catch {
      // Treat a throwing probe as unsupported and try the next candidate.
    }
  }
  return SEGMENT_MIME_CANDIDATES[1];
}

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

/**
 * The endpoint used for every segment. Without an argument it uses
 * `apiBaseUrl()`.
 */
export function transcribeEndpoint(baseUrl = apiBaseUrl()): string {
  return `${trimBase(baseUrl)}/v1/transcribe`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readErrorMessage(
  response: FetchResponseLike,
): Promise<string> {
  try {
    const body = await response.json();
    if (isRecord(body)) {
      const error = body.error;
      if (typeof error === "string" && error.trim() !== "") {
        return error.trim();
      }
      if (isRecord(error) && typeof error.message === "string") {
        const message = error.message.trim();
        if (message !== "") return message;
      }
      if (typeof body.message === "string" && body.message.trim() !== "") {
        return body.message.trim();
      }
    }
  } catch {
    // Non-JSON error body: fall back to text, then to the status code.
  }

  if (typeof response.text === "function") {
    try {
      const text = (await response.text()).trim();
      if (text !== "") return text;
    } catch {
      // Ignore and use the status fallback.
    }
  }
  return `request failed with status ${response.status}`;
}

/** Options for a single buffer upload. */
export interface PostSegmentOptions {
  /**
   * Origin of the companion proxy. Empty means same-origin. When omitted,
   * `apiBaseUrl()` decides.
   */
  readonly baseUrl?: string;
  /** Audio body: 16 kHz mono 16-bit little-endian PCM bytes. */
  readonly blob: unknown;
  /** Language the segment is transcribed in. */
  readonly language: AsrLanguage;
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: FetchLike;
}

/**
 * Posts one audio buffer and resolves to the proxy's transcript text.
 *
 * Throws an `Error` whose message starts with `"Transcription: "` for network,
 * non-2xx and malformed-response failures so the session UI can surface it
 * verbatim.
 */
export async function postSegment(
  options: PostSegmentOptions,
): Promise<string> {
  const fetchImpl = options.fetchImpl ?? browserFetch();
  if (fetchImpl === null) {
    throw new Error(FETCH_UNAVAILABLE_MESSAGE);
  }

  let response: FetchResponseLike;
  try {
    response = await fetchImpl(transcribeEndpoint(options.baseUrl), {
      method: "POST",
      headers: {
        "content-type": POST_CONTENT_TYPE,
        "x-language": options.language,
        "x-consent": "true",
      },
      body: options.blob,
    });
  } catch (error) {
    const detail =
      error instanceof Error && error.message.trim() !== ""
        ? `: ${error.message.trim()}`
        : "";
    throw new Error(`Transcription: network request failed${detail}`);
  }

  if (!response.ok) {
    const message = await readErrorMessage(response);
    throw new Error(`Transcription: ${message}`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Transcription: the proxy returned an unreadable response.");
  }
  if (!isRecord(payload) || typeof payload.text !== "string") {
    throw new Error("Transcription: the proxy returned no transcript text.");
  }
  return payload.text.trim();
}

function segmentDurationMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_SEGMENT_MS;
  }
  return Math.max(MIN_SEGMENT_MS, Math.round(value));
}

/** Joins the chunks of one buffer into a single, independent byte array. */
function concatPcm(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const pcm = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    pcm.set(chunk, offset);
    offset += chunk.length;
  }
  return pcm;
}

/**
 * Creates an adapter that captures the shared microphone stream as PCM and
 * transcribes it through the companion proxy. No native module and no
 * provider key is involved.
 */
export function createWebServerAsrAdapter(
  options: WebServerAsrOptions = {},
): AsrAdapter {
  const baseUrl = options.baseUrl ?? apiBaseUrl();
  const segmentMs = segmentDurationMs(options.segmentMs);
  /** Size of one complete buffer, in bytes. */
  const segmentBytes = Math.round(segmentMs * PCM_BYTES_PER_MS);
  /** Shortest buffer worth an upload: the partial one left by `stop()`. */
  const minPartialBytes = Math.round(MIN_SEGMENT_MS * PCM_BYTES_PER_MS);

  let active = false;
  let capture: PcmCapture | null = null;
  let callbacks: AsrStartOptions | null = null;
  let sessionStartMs = 0;
  let lastEndMs = 0;
  let queue: Promise<void> = Promise.resolve();
  /** True between `pause()` and `resume()`: incoming PCM is dropped. */
  let paused = false;
  /** Chunks of the buffer being filled, and their total size in bytes. */
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  /** Wall clock (ms) at which the buffer being filled received its first byte. */
  let pendingStartedAtMs = 0;

  function stopCapture(): void {
    const current = capture;
    capture = null;
    if (current !== null) {
      try {
        current.stop();
      } catch {
        // Stopping an already-stopped capture must stay idempotent.
      }
    }
  }

  function reportError(error: unknown): void {
    const current = callbacks;
    if (current === null) {
      return;
    }
    current.onError(
      error instanceof Error ? error : new Error(String(error)),
    );
  }

  function enqueueSegment(
    pcm: Uint8Array,
    startedAtMs: number,
    endedAtMs: number,
    startOptions: AsrStartOptions,
  ): void {
    const rawStartMs = Math.round(startedAtMs - sessionStartMs);
    const rawEndMs = Math.round(endedAtMs - sessionStartMs);
    queue = queue.then(async () => {
      try {
        const text = await postSegment({
          baseUrl,
          blob: pcm,
          language: startOptions.language ?? "zh",
        });
        if (text === "") {
          return;
        }
        const startMs = Math.max(lastEndMs, Math.max(0, rawStartMs));
        const endMs = Math.max(startMs + 1, Math.max(0, rawEndMs));
        const segment: RawSegment = {
          startMs,
          endMs,
          text,
          confidence: CONFIDENCE,
          isFinal: true,
        };
        lastEndMs = endMs;
        startOptions.onFinal(segment);
      } catch (error) {
        startOptions.onError(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    });
  }

  /**
   * Uploads the buffer being filled unless it is silent, then starts a new
   * one. Silence is skipped rather than transcribed: room noise is what
   * makes ASR models hallucinate filler text.
   */
  function completeBuffer(startOptions: AsrStartOptions): void {
    const pcm = concatPcm(pending, pendingBytes);
    const startedAtMs = pendingStartedAtMs;
    const endedAtMs = nowMs();
    pending = [];
    pendingBytes = 0;
    if (pcm16Rms(pcm) < SILENCE_RMS) {
      return;
    }
    enqueueSegment(pcm, startedAtMs, endedAtMs, startOptions);
  }

  /**
   * Ends the buffer being filled: it is uploaded when it holds at least
   * `MIN_SEGMENT_MS` of audio and is not silent, and dropped otherwise.
   */
  function flushPartial(): void {
    const startOptions = callbacks;
    if (startOptions !== null && pendingBytes >= minPartialBytes) {
      completeBuffer(startOptions);
    }
    pending = [];
    pendingBytes = 0;
  }

  /** Fills buffers of `segmentMs` from the captured PCM. */
  function appendPcm(chunk: Uint8Array): void {
    const startOptions = callbacks;
    if (!active || paused || startOptions === null) {
      return;
    }
    let rest = chunk;
    while (rest.length > 0) {
      if (pendingBytes === 0) {
        pendingStartedAtMs = nowMs();
      }
      // A chunk that crosses the buffer boundary is split, so every
      // complete buffer holds exactly `segmentMs` of audio.
      const taken = Math.min(segmentBytes - pendingBytes, rest.length);
      pending.push(rest.subarray(0, taken));
      pendingBytes += taken;
      rest = rest.subarray(taken);
      if (pendingBytes >= segmentBytes) {
        completeBuffer(startOptions);
      }
    }
  }

  return {
    name: "web-server",
    source: "cloud",
    capabilities() {
      return {
        interim: false,
        continuous: true,
        onDevice: false,
        language: "zh",
        languages: ["zh", "en"],
      };
    },
    async start(startOptions) {
      callbacks = startOptions;
      active = true;
      paused = false;
      sessionStartMs = nowMs();
      lastEndMs = 0;
      queue = Promise.resolve();
      pending = [];
      pendingBytes = 0;

      const win = browserWindow();
      if (win === null || win.isSecureContext !== true) {
        active = false;
        reportError(new Error(SECURE_CONTEXT_MESSAGE));
        return;
      }

      let nextStream: Awaited<ReturnType<typeof acquireMicStream>>;
      try {
        nextStream = await acquireMicStream();
      } catch (error) {
        active = false;
        const detail =
          error instanceof Error && error.message.trim() !== ""
            ? `: ${error.message.trim()}`
            : "";
        reportError(new Error(`Microphone access failed${detail}`));
        return;
      }

      if (!active) {
        // `stop()` or `dispose()` ran while the stream was pending.
        return;
      }

      let nextCapture: PcmCapture;
      try {
        nextCapture = await startPcmCapture({
          stream: nextStream,
          sampleRate: PCM_SAMPLE_RATE,
          onChunk: appendPcm,
        });
      } catch (error) {
        active = false;
        reportError(error);
        return;
      }

      if (!active) {
        // `stop()` or `dispose()` ran while the audio graph was starting.
        nextCapture.stop();
        return;
      }
      capture = nextCapture;
    },
    push() {
      // The adapter captures PCM through its own AudioWorklet; recorder PCM
      // is ignored.
    },
    pause() {
      if (!active || paused) {
        return;
      }
      paused = true;
      // Audio recorded so far is uploaded now. Chunks that arrive while
      // paused are dropped, so a resume cannot fill a buffer with audio from
      // both sides of the pause.
      flushPartial();
    },
    resume() {
      if (!active || !paused) {
        return;
      }
      // The capture kept running; only the buffering was suspended.
      paused = false;
    },
    async stop() {
      active = false;
      paused = false;
      flushPartial();
      stopCapture();
      // In-flight buffer uploads drain through the queue; a hung fetch must
      // not keep the session in "stopping", so race the drain with a timer.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          resolve();
        }, STOP_TIMEOUT_MS);
        void queue.then(
          () => {
            clearTimeout(timer);
            resolve();
          },
          () => {
            clearTimeout(timer);
            resolve();
          },
        );
      });
      callbacks = null;
    },
    dispose() {
      active = false;
      paused = false;
      // Audio not uploaded yet is dropped: nothing may be posted after the
      // adapter is disposed.
      pending = [];
      pendingBytes = 0;
      stopCapture();
      callbacks = null;
    },
  };
}
