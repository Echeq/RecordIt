/**
 * In-browser Whisper ASR adapter (Transformers.js, no server, no API key).
 *
 * The adapter loads the Transformers.js engine from a CDN at runtime (never a
 * static import, so Metro never bundles it), builds an
 * `automatic-speech-recognition` pipeline for a multilingual Whisper model,
 * and captures the microphone as Float32 PCM through an `AudioWorklet`
 * processor. Audio is resampled to 16 kHz, buffered into `segmentMs` slices
 * and transcribed one slice at a time; each slice produces one final
 * `RawSegment`. There is no `MediaRecorder` and no network upload of audio:
 * the model itself is the only download (~40-100 MB on first use, cached by
 * the browser afterwards).
 *
 * Every browser API is reached through `globalThis` guards, so importing this
 * module in Node or Jest never touches `window`, `navigator` or `document`.
 *
 * Inference runs on the main thread (a WASM device cannot easily be moved off
 * it without a worker); the serial queue keeps at most one segment in flight
 * so the UI thread is blocked once per segment, never continuously.
 */

import type {
  AsrAdapter,
  AsrLanguage,
  AsrStartOptions,
  RawSegment,
} from "./types";

const TARGET_SAMPLE_RATE = 16_000;
export const DEFAULT_WEB_WHISPER_SEGMENT_MS = 5_000;
const MIN_SEGMENT_MS = 500;
const CONFIDENCE = 0.85;
const DEFAULT_LOAD_TIMEOUT_MS = 20_000;
const CDN_POLL_INTERVAL_MS = 50;
/** A partial buffer shorter than this is dropped instead of transcribed. */
const MIN_FLUSH_SAMPLES = 8_000;

export const TARGET_AUDIO_SAMPLE_RATE = TARGET_SAMPLE_RATE;
export const DEFAULT_WEB_WHISPER_MODEL = "Xenova/whisper-base";
export const DEFAULT_TRANSFORMERS_CDN =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
export const CDN_LOAD_FAILURE_MESSAGE =
  "Could not load the local Whisper engine (CDN). Check your connection.";

/** Options accepted by `createWebWhisperAdapter`. */
export interface WebWhisperOptions {
  /** Length of one transcribed buffer. Defaults to 5000 ms. */
  readonly segmentMs?: number;
  /** Transformers.js model id. Defaults to `EXPO_PUBLIC_WEB_WHISPER_MODEL`. */
  readonly modelId?: string;
  /** Preferred ONNX runtime device. Defaults to auto-detection. */
  readonly device?: "auto" | "wasm" | "webgpu";
  /** CDN URL for the Transformers.js bundle. */
  readonly cdnUrl?: string;
  /** Internal: CDN readiness timeout for tests. Defaults to 20000 ms. */
  readonly loadTimeoutMs?: number;
}

export interface WhisperPipelineLike {
  (
    audio: Float32Array,
    options?: {
      readonly language?: string;
      readonly task?: string;
      readonly return_timestamps?: boolean;
    },
  ): Promise<unknown>;
}

export interface TransformersModuleLike {
  pipeline(
    task: string,
    modelId: string,
    options?: { readonly dtype?: string; readonly device?: string },
  ): Promise<WhisperPipelineLike>;
}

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
  gpu?: unknown;
}

interface WindowLike {
  isSecureContext?: boolean;
}

interface ScriptElementLike {
  type?: string;
  textContent?: string;
  remove?(): void;
}

interface HeadLike {
  appendChild(node: unknown): unknown;
}

interface DocumentLike {
  createElement(tag: string): ScriptElementLike;
  head?: HeadLike | null;
}

interface WorkletPortLike {
  onmessage: ((event: { readonly data?: unknown }) => void) | null;
}

interface WorkletNodeLike {
  readonly port: WorkletPortLike;
  connect(node: unknown): void;
  disconnect(): void;
}

interface GainNodeLike {
  readonly gain: { value: number };
  connect(node: unknown): void;
  disconnect(): void;
}

interface SourceNodeLike {
  connect(node: unknown): void;
  disconnect(): void;
}

interface AudioWorkletLike {
  addModule(url: string): Promise<void>;
}

interface AudioContextLike {
  readonly sampleRate: number;
  readonly destination: unknown;
  readonly audioWorklet: AudioWorkletLike;
  resume?(): Promise<void>;
  close(): Promise<void>;
  createMediaStreamSource(stream: MediaStreamLike): SourceNodeLike;
  createGain(): GainNodeLike;
}

interface AudioContextConstructorLike {
  new (): AudioContextLike;
}

interface AudioWorkletNodeConstructorLike {
  new (context: AudioContextLike, name: string): WorkletNodeLike;
}

interface BlobConstructorLike {
  new (parts: unknown[], options?: { type?: string }): unknown;
}

interface UrlHolderLike {
  createObjectURL?(blob: unknown): string;
  revokeObjectURL?(url: string): void;
}

function browserWindow(): WindowLike | null {
  const scope = globalThis as unknown as { window?: WindowLike };
  return scope.window ?? null;
}

function browserNavigator(): NavigatorLike | null {
  const scope = globalThis as unknown as { navigator?: NavigatorLike };
  return scope.navigator ?? null;
}

function browserDocument(): DocumentLike | null {
  const scope = globalThis as unknown as { document?: DocumentLike };
  return scope.document ?? null;
}

function transformersModule(): TransformersModuleLike | null {
  const value = (globalThis as { transformers?: unknown }).transformers;
  if (value === null || typeof value !== "object") {
    return null;
  }
  const candidate = value as { pipeline?: unknown };
  return typeof candidate.pipeline === "function"
    ? (value as TransformersModuleLike)
    : null;
}

function audioContextConstructor(): AudioContextConstructorLike | null {
  const scope = globalThis as unknown as {
    AudioContext?: AudioContextConstructorLike;
  };
  return scope.AudioContext ?? null;
}

function audioWorkletNodeConstructor(): AudioWorkletNodeConstructorLike | null {
  const scope = globalThis as unknown as {
    AudioWorkletNode?: AudioWorkletNodeConstructorLike;
  };
  return scope.AudioWorkletNode ?? null;
}

function blobConstructor(): BlobConstructorLike | null {
  const scope = globalThis as unknown as { Blob?: BlobConstructorLike };
  return scope.Blob ?? null;
}

function urlHolder(): UrlHolderLike | null {
  const scope = globalThis as unknown as { URL?: UrlHolderLike };
  return scope.URL ?? null;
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

function isFloat32Array(value: unknown): value is Float32Array {
  return value instanceof Float32Array;
}

function concatFloat32(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/**
 * Naive index-floor decimation from any sample rate to 16 kHz.
 *
 * Output sample `i` copies input sample `floor(i * sampleRate / 16000)`, so
 * the mapping is deterministic and monotonic. Pure and exported for tests.
 */
export function downsampleTo16k(
  samples: Float32Array,
  sampleRate: number,
): Float32Array {
  if (samples.length === 0) {
    return new Float32Array(0);
  }
  if (sampleRate === TARGET_SAMPLE_RATE) {
    return samples.slice();
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    return samples.slice();
  }
  const ratio = sampleRate / TARGET_SAMPLE_RATE;
  const outLength = Math.floor(samples.length / ratio);
  if (outLength <= 0) {
    return new Float32Array(0);
  }
  const out = new Float32Array(outLength);
  for (let index = 0; index < outLength; index += 1) {
    out[index] =
      samples[Math.min(samples.length - 1, Math.floor(index * ratio))];
  }
  return out;
}

export interface DecimatedChunk {
  /** Resampled 16 kHz audio for this chunk. */
  readonly out16k: Float32Array;
  /**
   * Native-rate samples held back so the next chunk continues exactly where
   * this one stopped: no duplicated and no dropped boundary samples.
   */
  readonly holdSamples: Float32Array;
}

/**
 * Decimates one mic chunk while preserving continuity across chunks.
 *
 * Feed `holdSamples` back in front of the next chunk. With 48 kHz input the
 * ratio is an exact integer; with 44.1 kHz the floor mapping keeps every
 * output index anchored to the running native-rate position.
 */
export function decimateChunk(
  samples: Float32Array,
  sampleRate: number,
): DecimatedChunk {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length === 0) {
    return { out16k: new Float32Array(0), holdSamples: samples };
  }
  if (sampleRate === TARGET_SAMPLE_RATE) {
    return { out16k: samples.slice(), holdSamples: new Float32Array(0) };
  }
  const ratio = sampleRate / TARGET_SAMPLE_RATE;
  const outLength = Math.floor(samples.length / ratio);
  if (outLength <= 0) {
    return { out16k: new Float32Array(0), holdSamples: samples.slice() };
  }
  const out = new Float32Array(outLength);
  let consumed = 0;
  for (let index = 0; index < outLength; index += 1) {
    const source = Math.min(samples.length - 1, Math.floor(index * ratio));
    out[index] = samples[source];
    consumed = Math.max(consumed, source + 1);
  }
  return { out16k: out, holdSamples: samples.slice(consumed) };
}

export interface SegmentBufferSplit {
  /** Complete segment-sized buffers, oldest first. */
  readonly full: Float32Array[];
  /** Samples that stay buffered until the segment fills or stop flushes. */
  readonly tail: Float32Array;
}

/**
 * Appends 16 kHz samples and splits off complete `segmentMs` buffers.
 * Pure and exported for tests.
 */
export function appendSegmentBuffer(
  current: Float32Array | null,
  samples: Float32Array,
  segmentMs: number,
): SegmentBufferSplit {
  const maxSamples = Math.max(
    1,
    Math.round((TARGET_SAMPLE_RATE * Math.max(0, segmentMs)) / 1000),
  );
  const combined =
    current === null || current.length === 0
      ? samples.slice()
      : concatFloat32(current, samples);
  const full: Float32Array[] = [];
  let start = 0;
  while (combined.length - start >= maxSamples) {
    full.push(combined.slice(start, start + maxSamples));
    start += maxSamples;
  }
  return { full, tail: combined.slice(start) };
}

/** Maps the session language onto the Whisper language token. */
export function whisperLanguage(language?: AsrLanguage): "zh" | "en" {
  return language === "en" ? "en" : "zh";
}

/**
 * Picks the ONNX runtime device: WebGPU when the browser exposes
 * `navigator.gpu`, otherwise WASM.
 */
export function detectWhisperDevice(): "webgpu" | "wasm" {
  return browserNavigator()?.gpu !== undefined ? "webgpu" : "wasm";
}

function injectTransformersScript(cdnUrl: string): void {
  const doc = browserDocument();
  const head = doc?.head;
  if (doc === null || head === undefined || head === null) {
    throw new Error(CDN_LOAD_FAILURE_MESSAGE);
  }
  const script = doc.createElement("script");
  script.type = "module";
  script.textContent = `import * as transformers from ${JSON.stringify(
    cdnUrl,
  )}; globalThis.transformers = transformers;`;
  head.appendChild(script);
}

/**
 * Loads Transformers.js from the CDN and resolves once `globalThis.transformers`
 * is populated. Fails fast when there is no document, and times out after
 * `timeoutMs` with the exact `CDN_LOAD_FAILURE_MESSAGE` otherwise.
 */
function loadTransformersModule(
  cdnUrl: string,
  timeoutMs: number,
): Promise<TransformersModuleLike> {
  const existing = transformersModule();
  if (existing !== null) {
    return Promise.resolve(existing);
  }
  try {
    injectTransformersScript(cdnUrl);
  } catch {
    return Promise.reject(new Error(CDN_LOAD_FAILURE_MESSAGE));
  }
  return new Promise<TransformersModuleLike>((resolve, reject) => {
    const poll = setInterval(() => {
      const ready = transformersModule();
      if (ready !== null) {
        clearInterval(poll);
        clearTimeout(timeout);
        resolve(ready);
      }
    }, CDN_POLL_INTERVAL_MS);
    const timeout = setTimeout(() => {
      clearInterval(poll);
      reject(new Error(CDN_LOAD_FAILURE_MESSAGE));
    }, Math.max(1, timeoutMs));
  });
}

/** Source of the AudioWorklet processor posted into the page as a Blob URL. */
const WORKLET_PROCESSOR_SOURCE = `
class RecordItPcmTapProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0] instanceof Float32Array) {
      this.port.postMessage(input[0].slice(0));
    }
    return true;
  }
}
registerProcessor("recordit-pcm-tap", RecordItPcmTapProcessor);
`;

function createWorkletModuleUrl(source: string): string | null {
  const BlobCtor = blobConstructor();
  const url = urlHolder();
  if (BlobCtor === null || typeof url?.createObjectURL !== "function") {
    return null;
  }
  try {
    return url.createObjectURL(new BlobCtor([source], { type: "text/javascript" }));
  } catch {
    return null;
  }
}

function segmentDurationMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_WEB_WHISPER_SEGMENT_MS;
  }
  return Math.max(MIN_SEGMENT_MS, Math.round(value));
}

function extractTranscript(output: unknown): string {
  if (output === null || typeof output !== "object") {
    return "";
  }
  const text = (output as { text?: unknown }).text;
  if (typeof text === "string") {
    return text.trim();
  }
  if (Array.isArray(text)) {
    for (const part of text) {
      if (typeof part === "string" && part.trim() !== "") {
        return part.trim();
      }
    }
  }
  return "";
}

function describeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Creates the on-device Whisper adapter. `push()` is a no-op by design: the
 * adapter taps the microphone itself through the AudioWorklet.
 */
export function createWebWhisperAdapter(
  options: WebWhisperOptions = {},
): AsrAdapter {
  const segmentMs = segmentDurationMs(options.segmentMs);
  const cdnUrl = options.cdnUrl ?? DEFAULT_TRANSFORMERS_CDN;
  const loadTimeoutMs = options.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
  const modelId =
    options.modelId ??
    process.env.EXPO_PUBLIC_WEB_WHISPER_MODEL ??
    DEFAULT_WEB_WHISPER_MODEL;

  let active = false;
  let callbacks: AsrStartOptions | null = null;
  let pipeline: WhisperPipelineLike | null = null;
  let stream: MediaStreamLike | null = null;
  let context: AudioContextLike | null = null;
  let source: SourceNodeLike | null = null;
  let worklet: WorkletNodeLike | null = null;
  let gain: GainNodeLike | null = null;
  let workletUrl: string | null = null;
  let pendingNative: Float32Array | null = null;
  let buffer: Float32Array | null = null;
  let segmentIndex = 0;
  let lastEndMs = 0;
  let queue: Promise<void> = Promise.resolve();

  function teardownAudio(): void {
    for (const node of [worklet, source, gain]) {
      if (node !== null) {
        try {
          node.disconnect();
        } catch {
          // Disconnecting twice must stay idempotent.
        }
      }
    }
    worklet = null;
    source = null;
    gain = null;

    const url = workletUrl;
    workletUrl = null;
    if (url !== null) {
      try {
        urlHolder()?.revokeObjectURL?.(url);
      } catch {
        // Revoking an already-released URL must stay idempotent.
      }
    }

    const currentContext = context;
    context = null;
    if (currentContext !== null) {
      try {
        void currentContext.close();
      } catch {
        // Closing a closed context must stay idempotent.
      }
    }

    const currentStream = stream;
    stream = null;
    if (currentStream !== null) {
      stopTracks(currentStream);
    }
  }

  function transcribeBuffer(
    audio: Float32Array,
    startOptions: AsrStartOptions,
    rawStartMs: number,
    rawEndMs: number,
  ): void {
    queue = queue.then(async () => {
      try {
        const current = pipeline;
        if (current === null) {
          throw new Error("Whisper pipeline is not ready.");
        }
        const output = await current(audio, {
          language: whisperLanguage(startOptions.language),
          task: "transcribe",
          return_timestamps: false,
        });
        const text = extractTranscript(output);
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
        startOptions.onError(describeError(error));
      }
    });
  }

  function enqueueBuffer(audio: Float32Array, durationMs: number): void {
    const startOptions = callbacks;
    if (startOptions === null) {
      return;
    }
    const rawStartMs = segmentIndex * segmentMs;
    segmentIndex += 1;
    transcribeBuffer(audio, startOptions, rawStartMs, rawStartMs + durationMs);
  }

  function handleWorkletMessage(event: { readonly data?: unknown }): void {
    if (!active || callbacks === null) {
      return;
    }
    const chunk = event.data;
    if (!isFloat32Array(chunk) || chunk.length === 0) {
      return;
    }
    const sampleRate = context?.sampleRate ?? 0;
    if (sampleRate <= 0) {
      return;
    }
    const combined =
      pendingNative === null || pendingNative.length === 0
        ? chunk
        : concatFloat32(pendingNative, chunk);
    const { out16k, holdSamples } = decimateChunk(combined, sampleRate);
    pendingNative = holdSamples;
    if (out16k.length === 0) {
      return;
    }
    const split = appendSegmentBuffer(buffer, out16k, segmentMs);
    buffer = split.tail;
    for (const full of split.full) {
      enqueueBuffer(full, segmentMs);
    }
  }

  return {
    name: "web-whisper",
    source: "on_device",
    capabilities() {
      return {
        interim: false,
        continuous: true,
        onDevice: true,
        language: "zh",
        languages: ["zh", "en"],
      };
    },
    async start(startOptions) {
      callbacks = startOptions;
      active = true;
      segmentIndex = 0;
      lastEndMs = 0;
      pendingNative = null;
      buffer = null;
      queue = Promise.resolve();

      const win = browserWindow();
      if (win === null || win.isSecureContext !== true) {
        active = false;
        startOptions.onError(
          new Error(
            "Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or on localhost.",
          ),
        );
        return;
      }

      const devices = browserNavigator()?.mediaDevices;
      if (devices === undefined) {
        active = false;
        startOptions.onError(
          new Error(
            "Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or on localhost.",
          ),
        );
        return;
      }

      // First run downloads the model (~40-100 MB) and caches it in the
      // browser; afterwards the pipeline is built from the local cache.
      try {
        const transformers = await loadTransformersModule(cdnUrl, loadTimeoutMs);
        if (!active) {
          return;
        }
        const device =
          options.device === undefined || options.device === "auto"
            ? detectWhisperDevice()
            : options.device;
        pipeline = await transformers.pipeline(
          "automatic-speech-recognition",
          modelId,
          { dtype: "q8", device },
        );
      } catch (error) {
        active = false;
        startOptions.onError(
          error instanceof Error &&
            error.message === CDN_LOAD_FAILURE_MESSAGE
            ? error
            : new Error(CDN_LOAD_FAILURE_MESSAGE),
        );
        return;
      }
      if (!active) {
        return;
      }

      let nextStream: MediaStreamLike;
      try {
        nextStream = await devices.getUserMedia({ audio: true });
      } catch (error) {
        active = false;
        const detail =
          error instanceof Error && error.message.trim() !== ""
            ? `: ${error.message.trim()}`
            : "";
        startOptions.onError(new Error(`Microphone access failed${detail}`));
        return;
      }
      if (!active) {
        stopTracks(nextStream);
        return;
      }
      stream = nextStream;

      const ContextCtor = audioContextConstructor();
      const WorkletNodeCtor = audioWorkletNodeConstructor();
      if (ContextCtor === null) {
        active = false;
        teardownAudio();
        startOptions.onError(
          new Error("Web Audio is not available in this browser."),
        );
        return;
      }
      // The ScriptProcessor fallback is deliberately skipped: AudioWorkletNode
      // is available in every browser that can run Transformers.js WASM, and
      // ScriptProcessor is deprecated.
      if (WorkletNodeCtor === null) {
        active = false;
        teardownAudio();
        startOptions.onError(
          new Error("AudioWorklet is not available in this browser."),
        );
        return;
      }

      try {
        const nextContext = new ContextCtor();
        context = nextContext;
        workletUrl = createWorkletModuleUrl(WORKLET_PROCESSOR_SOURCE);
        if (workletUrl === null) {
          throw new Error("AudioWorklet module could not be created.");
        }
        await nextContext.audioWorklet.addModule(workletUrl);
        const nextWorklet = new WorkletNodeCtor(nextContext, "recordit-pcm-tap");
        nextWorklet.port.onmessage = handleWorkletMessage;
        worklet = nextWorklet;
        gain = nextContext.createGain();
        gain.gain.value = 0;
        source = nextContext.createMediaStreamSource(nextStream);
        source.connect(nextWorklet);
        nextWorklet.connect(gain);
        gain.connect(nextContext.destination);
        // Some browsers start an AudioContext suspended until a user gesture;
        // start() always runs behind a button press.
        await nextContext.resume?.();
      } catch (error) {
        active = false;
        teardownAudio();
        startOptions.onError(describeError(error));
        return;
      }
    },
    push() {
      // The adapter reads the microphone directly; recorder PCM is ignored.
    },
    async stop() {
      const wasActive = active;
      active = false;

      const partial = buffer;
      buffer = null;
      pendingNative = null;
      if (wasActive && partial !== null && partial.length >= MIN_FLUSH_SAMPLES) {
        enqueueBuffer(partial, Math.round((partial.length / TARGET_SAMPLE_RATE) * 1000));
      }

      teardownAudio();
      await queue;
      callbacks = null;
    },
    dispose() {
      active = false;
      teardownAudio();
      callbacks = null;
    },
  };
}
