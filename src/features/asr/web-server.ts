/**
 * Companion-proxy ASR adapter.
 *
 * The browser records short WebM/Opus segments with `MediaRecorder` and posts
 * each one to `POST {baseUrl}/v1/transcribe` on the local companion proxy. The
 * proxy owns the transcription key; the app never sees it. Only browser APIs
 * are referenced, always through `globalThis` guards, so importing this module
 * in Node or Jest never touches `window`, `navigator` or `fetch`.
 *
 * Segments are posted one at a time. A final `RawSegment` is emitted when its
 * response arrives, so transcripts stay in recording order even if the proxy
 * answers out of order. There are no partials: `capabilities.interim` is
 * `false` because a WebM segment cannot be transcribed before it is closed.
 */

import { apiBaseUrl } from "../recordit/ai-settings";
import type {
  AsrAdapter,
  AsrLanguage,
  AsrStartOptions,
  RawSegment,
} from "./types";

const DEFAULT_SEGMENT_MS = 5000;
const MIN_SEGMENT_MS = 500;
const CONFIDENCE = 0.9;
/** stop() stops waiting for onstop or the upload queue after this long. */
const STOP_TIMEOUT_MS = 3000;

const SECURE_CONTEXT_MESSAGE =
  "Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or on localhost.";
const UNAVAILABLE_MESSAGE =
  "Microphone recording is not available in this browser.";
const FETCH_UNAVAILABLE_MESSAGE =
  "Transcription: fetch is not available in this browser.";

/** Container candidates, most preferred first. */
const SEGMENT_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
] as const;

/** The proxy always receives a WebM body, even when the browser recorded MP4. */
const POST_CONTENT_TYPE = "audio/webm";

interface MediaTrackLike {
  stop(): void;
}

interface MediaStreamLike {
  getTracks(): MediaTrackLike[];
}

interface MediaDevicesLike {
  getUserMedia(constraints: { audio: true }): Promise<MediaStreamLike>;
}

interface NavigatorLike {
  mediaDevices?: MediaDevicesLike;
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

interface BlobConstructorLike {
  new (parts: unknown[], options?: { type?: string }): unknown;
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
  /** Length of one recorded segment. Defaults to 5000 ms. */
  readonly segmentMs?: number;
}

function browserWindow(): WindowLike | null {
  const scope = globalThis as unknown as { window?: WindowLike };
  return scope.window ?? null;
}

function browserNavigator(): NavigatorLike | null {
  const scope = globalThis as unknown as { navigator?: NavigatorLike };
  return scope.navigator ?? null;
}

function mediaRecorderConstructor(): MediaRecorderConstructorLike | null {
  const scope = globalThis as unknown as {
    MediaRecorder?: MediaRecorderConstructorLike;
  };
  return scope.MediaRecorder ?? null;
}

function blobConstructor(): BlobConstructorLike | null {
  const scope = globalThis as unknown as { Blob?: BlobConstructorLike };
  return scope.Blob ?? null;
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

function stopTracks(stream: MediaStreamLike): void {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Stopping an already-stopped track must stay idempotent.
    }
  }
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

/** Options for a single segment upload. */
export interface PostSegmentOptions {
  /**
   * Origin of the companion proxy. Empty means same-origin. When omitted,
   * `apiBaseUrl()` decides.
   */
  readonly baseUrl?: string;
  /** Recorded audio. */
  readonly blob: unknown;
  /** Language the segment is transcribed in. */
  readonly language: AsrLanguage;
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: FetchLike;
}

/**
 * Posts one audio segment and resolves to the proxy's transcript text.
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

/**
 * Creates a `MediaRecorder`-backed adapter that transcribes through the
 * companion proxy. No native module and no provider key is involved.
 */
export function createWebServerAsrAdapter(
  options: WebServerAsrOptions = {},
): AsrAdapter {
  const baseUrl = options.baseUrl ?? apiBaseUrl();
  const segmentMs = segmentDurationMs(options.segmentMs);

  let active = false;
  let disposed = false;
  let stream: MediaStreamLike | null = null;
  let recorder: MediaRecorderLike | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let callbacks: AsrStartOptions | null = null;
  let mimeType: string = SEGMENT_MIME_CANDIDATES[0];
  let sessionStartMs = 0;
  let lastEndMs = 0;
  let queue: Promise<void> = Promise.resolve();
  /** True between `pause()` and `resume()`: segments are not recorded. */
  let paused = false;
  /** Recorder constructor and stream kept so `resume()` can restart capture. */
  let activeConstructor: MediaRecorderConstructorLike | null = null;

  function clearTimer(): void {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function releaseStream(): void {
    if (stream !== null) {
      stopTracks(stream);
      stream = null;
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
    blob: unknown,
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
          blob,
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

  function startSegment(
    constructor: MediaRecorderConstructorLike,
    currentStream: MediaStreamLike,
    startOptions: AsrStartOptions,
  ): void {
    const BlobCtor = blobConstructor();
    const chunks: unknown[] = [];
    const segmentStartMs = nowMs();

    let next: MediaRecorderLike;
    try {
      next = new constructor(currentStream, { mimeType });
    } catch (error) {
      active = false;
      clearTimer();
      reportError(error);
      return;
    }

    next.ondataavailable = (event) => {
      if (event.data !== undefined && event.data !== null) {
        chunks.push(event.data);
      }
    };
    next.onstop = () => {
      const segmentEndMs = nowMs();
      if (recorder === next) {
        recorder = null;
      }

      if (!disposed && chunks.length > 0 && BlobCtor !== null) {
        let blob: unknown = null;
        try {
          blob = new BlobCtor(chunks, { type: mimeType });
        } catch {
          blob = null;
        }
        if (blob !== null) {
          enqueueSegment(blob, segmentStartMs, segmentEndMs, startOptions);
        }
      }

      if (active && !paused) {
        startSegment(constructor, currentStream, startOptions);
      }
    };

    recorder = next;
    try {
      next.start();
    } catch (error) {
      if (recorder === next) {
        recorder = null;
      }
      active = false;
      clearTimer();
      reportError(error);
    }
  }

  function rotate(
    constructor: MediaRecorderConstructorLike,
    currentStream: MediaStreamLike,
    startOptions: AsrStartOptions,
  ): void {
    const current = recorder;
    if (current === null) {
      return;
    }
    if (current.state === "inactive") {
      recorder = null;
      if (active && !paused) {
        startSegment(constructor, currentStream, startOptions);
      }
      return;
    }
    try {
      current.stop();
    } catch {
      if (recorder === current) {
        recorder = null;
      }
      if (active && !paused) {
        startSegment(constructor, currentStream, startOptions);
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
      disposed = false;
      active = true;
      paused = false;
      sessionStartMs = nowMs();
      lastEndMs = 0;
      queue = Promise.resolve();

      const win = browserWindow();
      if (win === null || win.isSecureContext !== true) {
        active = false;
        reportError(new Error(SECURE_CONTEXT_MESSAGE));
        return;
      }

      const devices = browserNavigator()?.mediaDevices;
      if (devices === undefined) {
        active = false;
        reportError(new Error(SECURE_CONTEXT_MESSAGE));
        return;
      }

      const constructor = mediaRecorderConstructor();
      if (constructor === null) {
        active = false;
        reportError(new Error(UNAVAILABLE_MESSAGE));
        return;
      }

      mimeType = pickSegmentMime(constructor);
      activeConstructor = constructor;

      let nextStream: MediaStreamLike;
      try {
        nextStream = await devices.getUserMedia({ audio: true });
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
        // `stop()` or `dispose()` ran while permission was pending.
        stopTracks(nextStream);
        return;
      }

      stream = nextStream;
      startSegment(constructor, nextStream, startOptions);
      if (!active) {
        releaseStream();
        return;
      }

      timer = setInterval(() => {
        rotate(constructor, nextStream, startOptions);
      }, segmentMs);
    },
    push() {
      // MediaRecorder reads the microphone directly; recorder PCM is ignored.
    },
    pause() {
      if (!active || paused) {
        return;
      }
      paused = true;
      clearTimer();
      // Stop the open segment: its `onstop` enqueues the partial segment but
      // the restart is guarded by `!paused`, so capture stays suspended.
      const current = recorder;
      if (current !== null && current.state !== "inactive") {
        try {
          current.stop();
        } catch {
          // Stopping an already-stopped recorder must stay idempotent.
        }
      }
      recorder = null;
    },
    resume() {
      if (!active || !paused) {
        return;
      }
      paused = false;
      const constructor = activeConstructor;
      const currentStream = stream;
      const startOptions = callbacks;
      if (constructor === null || currentStream === null || startOptions === null) {
        return;
      }
      startSegment(constructor, currentStream, startOptions);
      if (!active) {
        return;
      }
      timer = setInterval(() => {
        rotate(constructor, currentStream, startOptions);
      }, segmentMs);
    },
    async stop() {
      active = false;
      paused = false;
      clearTimer();

      const current = recorder;
      recorder = null;
      if (current !== null && current.state !== "inactive") {
        // MediaRecorder's onstop is not guaranteed to fire; race it with a
        // timer so a wedged recorder cannot keep the session stopping.
        await new Promise<void>((resolve) => {
          const previous = current.onstop;
          let settled = false;
          const done = (): void => {
            if (settled) {
              return;
            }
            settled = true;
            resolve();
          };
          const timer = setTimeout(done, STOP_TIMEOUT_MS);
          current.onstop = () => {
            clearTimeout(timer);
            previous?.();
            done();
          };
          try {
            current.stop();
          } catch {
            clearTimeout(timer);
            done();
          }
        });
      }

      releaseStream();
      // In-flight segment uploads drain through the queue; a hung fetch must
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
      disposed = true;
      active = false;
      paused = false;
      clearTimer();
      const current = recorder;
      recorder = null;
      if (current !== null && current.state !== "inactive") {
        try {
          current.stop();
        } catch {
          // Disposing an already-dead recorder must stay idempotent.
        }
      }
      releaseStream();
      callbacks = null;
    },
  };
}
