/**
 * In-browser Whisper ASR adapter (Transformers.js, no server, no API key).
 *
 * The adapter loads the Transformers.js engine at runtime (never a static
 * import, so Metro never bundles it). It prefers the engine and model vendored
 * into this app's own origin (`/vendor/…`, shipped by the container image), so
 * first use needs no CDN and no API key; public CDNs stay as offline fallbacks.
 * It builds an
 * `automatic-speech-recognition` pipeline for a multilingual Whisper model,
 * and captures the microphone as Float32 PCM through an `AudioWorklet`
 * processor. The AudioContext is created with a forced 16 kHz sample rate
 * when the browser honours it, so the worklet delivers 16 kHz PCM directly
 * with no resampling at all; browsers that ignore the forced rate fall back
 * to their default rate and the legacy decimation path. Audio is buffered
 * into `segmentMs` slices
 * and transcribed one slice at a time; each slice produces one final
 * `RawSegment`. There is no `MediaRecorder` and no network upload of audio:
 * Every browser API is reached through `globalThis` guards, so importing this
 * module in Node or Jest never touches `window`, `navigator` or `document`.
 *
 * Session creation and WASM inference run off the main thread through ONNX
 * Runtime Web's proxy (worker) mode (`env.backends.onnx.wasm.proxy`), so
 * loading and transcribing never freeze the UI. Multithreaded WASM is enabled
 * only under cross-origin isolation (COOP/COEP), the only context where
 * SharedArrayBuffer — and therefore ORT worker threads — can exist.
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
/** stop() stops waiting for in-flight inference after this long. */
const STOP_QUEUE_TIMEOUT_MS = 8_000;
/** Segments whose RMS is below this count as silence and are not transcribed. */
export const DEFAULT_SILENCE_RMS = 0.002;
/** Repetition guard passed to the Whisper generation config. */
const NO_REPEAT_NGRAM_SIZE = 3;

/**
 * Prompt prefix passed to Whisper for `zh` sessions. Naming Mandarin and the
 * writing system in the prompt biases the decoder toward Simplified Chinese
 * output instead of Traditional characters.
 */
export const ZH_SIMPLIFIED_INITIAL_PROMPT = "以下是普通话的句子。";

/**
 * Prompt passed to Whisper for `en` sessions. A lecture-style sentence biases
 * the decoder toward complete, correctly-cased English sentences.
 */
export const EN_INITIAL_PROMPT =
  "The following is an English lecture sentence.";

export const TARGET_AUDIO_SAMPLE_RATE = TARGET_SAMPLE_RATE;
export const DEFAULT_WEB_WHISPER_MODEL = "Xenova/whisper-base";

/** Same-origin engine bundle vendored into this app (`npm run web:vendor`). */
export const LOCAL_TRANSFORMERS_URL = "/vendor/transformers.min.js";
export const DEFAULT_TRANSFORMERS_CDN =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
/** Last-resort public CDN used when jsdelivr is unreachable. */
export const FALLBACK_TRANSFORMERS_CDN =
  "https://unpkg.com/@huggingface/transformers@3.8.1/dist/transformers.min.js";

/** Vendor paths served from this app's own origin. */
const VENDOR_MODEL_PATH = "/vendor/models/";
const VENDOR_WASM_PATH = "/vendor/dist/";

export const VENDOR_FILES_MISSING_MESSAGE =
  "Local Whisper engine is missing vendor model files on this origin.";

/** Final loader error: the exact list of engine URLs that were tried. */
export function cdnLoadFailureMessage(urls: readonly string[]): string {
  return `Could not load the local Whisper engine. Tried: ${urls.join(
    ", ",
  )}. Check your connection.`;
}

/** Options accepted by `createWebWhisperAdapter`. */
export interface WebWhisperOptions {
  /** Length of one transcribed buffer. Defaults to 5000 ms. */
  readonly segmentMs?: number;
  /** Transformers.js model id. Defaults to `EXPO_PUBLIC_WEB_WHISPER_MODEL`. */
  readonly modelId?: string;
  /** Preferred ONNX runtime device. Defaults to auto-detection. */
  readonly device?: "auto" | "wasm" | "webgpu";
  /** Extra engine URL tried before every built-in candidate. */
  readonly cdnUrl?: string;
  /** Internal: engine-load budget for tests. Defaults to 20000 ms total. */
  readonly loadTimeoutMs?: number;
  /**
   * RMS below which a segment counts as silence and is skipped instead of
   * transcribed (silence is what makes Whisper loop). Defaults to 0.002.
   */
  readonly silenceRms?: number;
}

export interface WhisperPipelineLike {
  (
    audio: Float32Array,
    options?: {
      readonly language?: string;
      readonly task?: string;
      readonly initial_prompt?: string;
      readonly return_timestamps?: boolean;
      readonly no_repeat_ngram_size?: number;
      readonly do_sample?: boolean;
    },
  ): Promise<unknown>;
}

/**
 * Options forwarded to the engine's `pipeline()` factory. `progress_callback`
 * receives Transformers.js loader events while the model downloads — entries
 * shaped `{ status: "progress", file, progress }` — so the pre-flight loading
 * screen can show a live percentage.
 */
export interface WhisperPipelineOptions {
  readonly dtype?: string;
  readonly device?: string;
  readonly progress_callback?: (data: unknown) => void;
}

export interface TransformersModuleLike {
  pipeline(
    task: string,
    modelId: string,
    options?: WhisperPipelineOptions,
  ): Promise<WhisperPipelineLike>;
}

interface MediaTrackLike {
  stop(): void;
}

interface MediaStreamLike {
  getTracks(): MediaTrackLike[];
}

interface AudioTrackConstraintsLike {
  readonly echoCancellation?: boolean;
  readonly noiseSuppression?: boolean;
  readonly autoGainControl?: boolean;
}

interface MediaDevicesLike {
  getUserMedia(constraints: {
    audio: boolean | AudioTrackConstraintsLike;
  }): Promise<MediaStreamLike>;
}

/**
 * Mic constraints applied to every capture in this app: the browser's own
 * echo cancellation, noise suppression and automatic gain control strip the
 * background noise that otherwise pushes Whisper into repetition loops.
 */
const MIC_CONSTRAINTS: { readonly audio: AudioTrackConstraintsLike } = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
};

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
  onerror?: (() => void) | null;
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
  new (options?: { readonly sampleRate?: number }): AudioContextLike;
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
 * Legacy index-floor decimation from any sample rate to 16 kHz.
 *
 * Only used when the browser ignores the forced 16 kHz AudioContext rate.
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
 * At the target rate this is a passthrough — the normal case now, because the
 * AudioContext is created with a forced 16 kHz rate. Only browsers that
 * ignore the forced rate reach the index-floor mapping; feed `holdSamples`
 * back in front of the next chunk so no boundary sample is lost or doubled.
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
 * Root-mean-square level of one 16 kHz PCM segment. Silence and room noise
 * sit far below 0.002; speech is well above. Pure and exported for tests.
 */
export function segmentRms(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]!;
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / samples.length);
}

/** RMS window length for edge trimming: 10 ms at the 16 kHz target rate. */
const TRIM_WINDOW_MS = 10;

/**
 * Trims leading and trailing samples below the RMS-window threshold while
 * keeping `padMs` of context around the loud region, so Whisper sees tight
 * audio instead of long silent run-ups that invite hallucinated filler.
 *
 * The scan is windowed (10 ms RMS at 16 kHz) so one noise spike at an edge
 * cannot anchor the trim alone. Interior quiet passages are never cut: only
 * the first and last loud windows matter. When every window is below the
 * threshold the original array is returned untouched. Pure and exported for
 * tests.
 */
export function trimSilenceEdges(
  samples: Float32Array,
  threshold: number = DEFAULT_SILENCE_RMS,
  padMs: number = 120,
): Float32Array {
  if (samples.length === 0) {
    return samples;
  }
  const windowSamples = Math.max(
    1,
    Math.round((TARGET_SAMPLE_RATE * TRIM_WINDOW_MS) / 1000),
  );
  const padSamples = Math.max(
    0,
    Math.round((TARGET_SAMPLE_RATE * Math.max(0, padMs)) / 1000),
  );
  let firstLoudStart = -1;
  let lastLoudEnd = -1;
  for (let start = 0; start < samples.length; start += windowSamples) {
    const end = Math.min(samples.length, start + windowSamples);
    let sumSquares = 0;
    for (let index = start; index < end; index += 1) {
      const sample = samples[index]!;
      sumSquares += sample * sample;
    }
    if (Math.sqrt(sumSquares / (end - start)) >= threshold) {
      if (firstLoudStart === -1) {
        firstLoudStart = start;
      }
      lastLoudEnd = end;
    }
  }
  // Everything is below the threshold: keep the original.
  if (firstLoudStart === -1) {
    return samples;
  }
  const from = Math.max(0, firstLoudStart - padSamples);
  const to = Math.min(samples.length, lastLoudEnd + padSamples);
  return samples.slice(from, to);
}

/**
 * Collapses Whisper hallucination loops: a run where a short substring
 * (1-6 characters) repeats 4+ extra times — back to back or separated by
 * whitespace — shrinks to a single occurrence, so `先去 先去 先去 …` becomes
 * `先去`. Anything shorter stays untouched. Pure and exported for tests.
 */
export function collapseRepeats(text: string): string {
  const contiguous = text.replace(/(.{1,6})\1{4,}/g, "$1");
  return contiguous.replace(/(.{1,6})(?:\s+\1){4,}/g, "$1");
}

/** Detects engine builds that reject the repetition guard option. */
function mentionsNoRepeatNgram(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("no_repeat_ngram_size");
}

/** Minimal shape of `navigator.gpu` used by the device probe. */
interface NavigatorGpuLike {
  requestAdapter?(): Promise<unknown>;
}

/**
 * Picks the ONNX runtime device by actually probing for a usable GPU adapter.
 *
 * `navigator.gpu` can exist while no adapter is available (driver without
 * WebGPU, software fallback disabled), so the mere presence of the API is not
 * enough: `requestAdapter()` must resolve a non-null adapter to prefer
 * WebGPU. When the probe is skipped (no browser, no `navigator.gpu`, no
 * `requestAdapter`) or fails, WASM is the safe default.
 */
export async function detectWhisperDevice(): Promise<"webgpu" | "wasm"> {
  const gpu = browserNavigator()?.gpu as NavigatorGpuLike | null | undefined;
  if (gpu === undefined || gpu === null) {
    return "wasm";
  }
  if (typeof gpu.requestAdapter !== "function") {
    return "wasm";
  }
  try {
    const adapter = await gpu.requestAdapter();
    return adapter !== null && adapter !== undefined ? "webgpu" : "wasm";
  } catch {
    return "wasm";
  }
}

function injectTransformersScript(
  url: string,
  onError: () => void,
): ScriptElementLike | null {
  const doc = browserDocument();
  const head = doc?.head;
  if (doc === null || head === undefined || head === null) {
    return null;
  }
  const script = doc.createElement("script");
  script.type = "module";
  script.textContent = `import * as transformers from ${JSON.stringify(
    url,
  )}; globalThis.transformers = transformers;`;
  script.onerror = onError;
  head.appendChild(script);
  return script;
}

/**
 * Ordered engine candidates: the `EXPO_PUBLIC_TRANSFORMERS_CDN` override (when
 * set), then the same-origin vendored engine, then the pinned public CDNs.
 */
function engineCandidates(extraOverride?: string): string[] {
  const candidates: string[] = [];
  const add = (url: string | undefined): void => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    if (trimmed !== "" && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };
  add(extraOverride);
  add(process.env.EXPO_PUBLIC_TRANSFORMERS_CDN);
  add(LOCAL_TRANSFORMERS_URL);
  add(DEFAULT_TRANSFORMERS_CDN);
  add(FALLBACK_TRANSFORMERS_CDN);
  return candidates;
}

/**
 * Waits for one candidate: polls `globalThis.transformers` and lets the
 * script's `onerror` (or the per-candidate slice of the total budget) move on
 * to the next URL. Resolves `null` when this candidate failed.
 */
function loadCandidate(
  url: string,
  timeoutMs: number,
  failed: string[],
): Promise<TransformersModuleLike | null> {
  return new Promise<TransformersModuleLike | null>((resolve) => {
    let settled = false;
    let poll: ReturnType<typeof setInterval> | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (result: TransformersModuleLike | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (poll !== null) {
        clearInterval(poll);
      }
      if (timer !== null) {
        clearTimeout(timer);
      }
      resolve(result);
    };
    const fail = (): void => {
      if (!failed.includes(url)) {
        failed.push(url);
      }
      finish(null);
    };
    const script = injectTransformersScript(url, fail);
    if (script === null) {
      fail();
      return;
    }
    poll = setInterval(() => {
      const ready = transformersModule();
      if (ready !== null) {
        finish(ready);
      }
    }, CDN_POLL_INTERVAL_MS);
    timer = setTimeout(fail, Math.max(1, timeoutMs));
  });
}

/** Result of loading the engine: the module plus the URL it came from. */
export interface LoadedTransformers {
  readonly module: TransformersModuleLike;
  /** URL of the winning candidate, or null when already loaded globally. */
  readonly url: string | null;
}

/**
 * Loads Transformers.js and resolves once `globalThis.transformers` is
 * populated. Tries each candidate in order, then fails with the exact list of
 * tried URLs; fails fast when there is no document to inject scripts into.
 * Reports which candidate URL won so a later retry can import a fresh engine
 * module from it.
 */
async function loadTransformersModule(
  candidates: readonly string[],
  timeoutMs: number,
): Promise<LoadedTransformers> {
  const existing = transformersModule();
  if (existing !== null) {
    return { module: existing, url: null };
  }
  const doc = browserDocument();
  if (doc === null || doc.head === undefined || doc.head === null) {
    throw new Error(cdnLoadFailureMessage(candidates));
  }
  const failed: string[] = [];
  // The whole budget is shared across candidates so the worst case stays
  // around `timeoutMs`, not `timeoutMs * candidates.length`.
  const perCandidateMs = Math.max(1, Math.ceil(timeoutMs / candidates.length));
  for (const url of candidates) {
    const loaded = await loadCandidate(url, perCandidateMs, failed);
    if (loaded !== null) {
      return { module: loaded, url };
    }
  }
  throw new Error(
    cdnLoadFailureMessage(failed.length > 0 ? failed : candidates),
  );
}

/** Shape of `transformers.env` used to pin the vendored model + WASM paths. */
export interface TransformersEnvLike {
  allowLocalModels?: boolean;
  localModelPath?: string;
  allowRemoteModels?: boolean;
  backends?: {
    onnx?: {
      wasm?: { wasmPaths?: string; proxy?: boolean; numThreads?: number };
    };
  };
}

/** ONNX Runtime Web WASM backend settings applied by this adapter. */
export interface OnnxWasmConfig {
  /** Always true: session creation and inference run on a proxy worker. */
  readonly proxy: true;
  /**
   * 1 without cross-origin isolation (SharedArrayBuffer is unavailable, so
   * ORT worker threads would fail); a small thread pool when the page is
   * cross-origin isolated (COOP/COEP).
   */
  readonly numThreads: number;
}

/** Conservative thread ceiling for cross-origin-isolated pages. */
const MAX_ONNX_WASM_THREADS = 4;

/**
 * Returns the WASM backend config for the local Whisper engine.
 *
 * Proxy mode is always on so the ONNX runtime never blocks the main thread.
 * Multithreaded WASM needs SharedArrayBuffer, which exists only when the page
 * is cross-origin isolated; forcing 1 thread elsewhere avoids the OOM and
 * "SharedArrayBuffer is not defined" failures seen on plain pages.
 * Pure and exported for tests.
 */
export function onnxWasmConfig(crossOriginIsolated: boolean): OnnxWasmConfig {
  return {
    proxy: true,
    numThreads: crossOriginIsolated ? MAX_ONNX_WASM_THREADS : 1,
  };
}

/**
 * Points Transformers.js at the model and ONNX WASM binaries vendored into
 * this origin, so the pipeline never touches a remote host, and enables the
 * proxy (worker) WASM backend so loading and inference stay off the main
 * thread.
 */
function configureTransformersEnv(module: TransformersModuleLike): void {
  const env = (module as { env?: TransformersEnvLike }).env;
  if (env === undefined || env === null || typeof env !== "object") {
    return;
  }
  env.allowLocalModels = true;
  env.localModelPath = VENDOR_MODEL_PATH;
  env.allowRemoteModels = false;
  const wasm = env.backends?.onnx?.wasm;
  if (wasm !== undefined && wasm !== null && typeof wasm === "object") {
    wasm.wasmPaths = VENDOR_WASM_PATH;
    const config = onnxWasmConfig(
      (globalThis as { crossOriginIsolated?: boolean })
        .crossOriginIsolated === true,
    );
    wasm.proxy = config.proxy;
    wasm.numThreads = config.numThreads;
  }
}

const MISSING_FILE_PATTERN =
  /ENOENT|no such file|not found|cannot find|does not exist|404|failed to fetch|missing/i;

/**
 * Detects pipeline failures caused by the vendored model files being absent
 * (build without `web:vendor`, wrong model id, or a stripped image).
 */
function vendorFilesMissingError(error: unknown): Error | null {
  const message = error instanceof Error ? error.message : String(error);
  if (!MISSING_FILE_PATTERN.test(message)) {
    return null;
  }
  return new Error(
    `${VENDOR_FILES_MISSING_MESSAGE} Original error: ${message}`,
  );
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
 * Imports a fresh engine module so a retry starts with clean ONNX runtime
 * state. The loaded module URL is imported again — cache-busted first, so the
 * browser re-evaluates the module instead of replaying the poisoned instance —
 * and the exact URL is tried as a fallback. Resolves null when no fresh import
 * works and the caller should reuse the module it already has.
 */
async function importFreshEngineModule(
  url: string,
): Promise<TransformersModuleLike | null> {
  // Indirect import keeps Metro from trying to bundle the runtime URL.
  const dynamicImport = new Function(
    "url",
    "return import(url)",
  ) as (url: string) => Promise<unknown>;
  const bust = `ort-retry=${Date.now()}`;
  const candidates = [
    url.includes("?") ? `${url}&${bust}` : `${url}?${bust}`,
    url,
  ];
  for (const candidate of candidates) {
    try {
      const imported = (await dynamicImport(candidate)) as {
        pipeline?: unknown;
      };
      if (
        imported !== null &&
        typeof imported === "object" &&
        typeof imported.pipeline === "function"
      ) {
        return imported as TransformersModuleLike;
      }
    } catch {
      // Try the next form; the caller falls back to the loaded module.
    }
  }
  return null;
}

/**
 * Wraps the raw Transformers.js loader callback so only model-download
 * progress survives: entries `{ status: "progress", file, progress }` become
 * `(percent, file)` pairs for the pre-flight loading screen.
 */
function pipelineProgressHandler(
  onProgress: (percent: number, file?: string) => void,
): (data: unknown) => void {
  return (data: unknown) => {
    if (data === null || typeof data !== "object") {
      return;
    }
    const entry = data as {
      status?: unknown;
      file?: unknown;
      progress?: unknown;
    };
    if (entry.status !== "progress") {
      return;
    }
    const percent = entry.progress;
    if (typeof percent !== "number" || !Number.isFinite(percent)) {
      return;
    }
    onProgress(percent, typeof entry.file === "string" ? entry.file : undefined);
  };
}

/**
 * Creates the ASR pipeline on `device`, retrying on WASM with a freshly
 * imported engine module when the preferred device fails.
 *
 * WebGPU can be advertised (`navigator.gpu` present, adapter resolved) yet
 * unusable: the first pipeline call may still fail inside the ONNX runtime,
 * and retrying inside the same module instance can fail again because the ORT
 * state is already poisoned. A failed non-WASM preferred device is therefore
 * retried once with `device: "wasm"` on a freshly imported module from the
 * URL that loaded successfully (falling back to the existing module when no
 * fresh import is possible); only when WASM also fails are both messages
 * surfaced so the user sees the whole picture. A WASM-preferred attempt is
 * the floor and fails with its original message. `onProgress` is forwarded as
 * the engine's `progress_callback` on every attempt.
 */
async function createWhisperPipeline(
  transformers: TransformersModuleLike,
  modelId: string,
  device: "webgpu" | "wasm",
  engineUrl: string | null,
  onProgress?: (percent: number, file?: string) => void,
): Promise<WhisperPipelineLike> {
  const progress_callback =
    onProgress === undefined ? undefined : pipelineProgressHandler(onProgress);
  const extraOptions: WhisperPipelineOptions =
    progress_callback === undefined ? {} : { progress_callback };
  try {
    return await transformers.pipeline(
      "automatic-speech-recognition",
      modelId,
      { dtype: "q8", device, ...extraOptions },
    );
  } catch (firstError) {
    if (device === "wasm") {
      throw firstError;
    }
    const webgpuError = describeError(firstError);
    try {
      let retryModule = transformers;
      if (engineUrl !== null) {
        const fresh = await importFreshEngineModule(engineUrl);
        if (fresh !== null) {
          configureTransformersEnv(fresh);
          retryModule = fresh;
        }
      }
      return await retryModule.pipeline(
        "automatic-speech-recognition",
        modelId,
        { dtype: "q8", device: "wasm", ...extraOptions },
      );
    } catch (secondError) {
      const wasmError = describeError(secondError);
      throw new Error(
        `WebGPU failed: ${webgpuError.message}; WASM failed: ${wasmError.message}`,
      );
    }
  }
}

/**
 * Module-level pipeline cache keyed by `${modelId}:${device}`.
 *
 * The pre-flight loading screen and the adapter's `start()` share one cached
 * creation promise, so a preloaded engine is never downloaded or created a
 * second time. A failed creation is evicted so the next `start()` can retry.
 */
const pipelineCache = new Map<string, Promise<WhisperPipelineLike>>();

/** Clears the shared pipeline cache. Test hook: tests start from an empty cache. */
export function resetWebWhisperPipelineCache(): void {
  pipelineCache.clear();
}

/** Options accepted by `preloadWebWhisperPipeline`. */
export interface WebWhisperPreloadOptions {
  /** Transformers.js model id. Defaults to the adapter default chain. */
  readonly modelId?: string;
  /** Preferred ONNX runtime device; `"auto"` probes for a usable GPU. */
  readonly device?: "auto" | "wasm" | "webgpu";
  /**
   * Unused by the load itself; accepted so callers can pass one options
   * object for both preload and adapter construction.
   */
  readonly segmentMs?: number;
  /** Receives `(percent, file)` pairs while the model downloads. */
  readonly onProgress?: (percent: number, file?: string) => void;
  /** Engine-load budget. Defaults to 20000 ms total. */
  readonly loadTimeoutMs?: number;
}

/**
 * Creates and caches the pipeline, or returns the cached promise.
 *
 * The engine load, env configuration and pipeline creation (including the
 * WebGPU→WASM retry) all live inside the cached promise, so a preload and a
 * later `start()` share exactly one download and one session. When the cache
 * already holds an entry the new `onProgress` cannot be attached (the load is
 * already in flight or done) — the caller simply sees the promise resolve.
 */
function getOrCreateCachedPipeline(options: {
  readonly modelId: string;
  readonly device: "webgpu" | "wasm";
  readonly cdnUrl?: string;
  readonly loadTimeoutMs: number;
  readonly onProgress?: (percent: number, file?: string) => void;
}): Promise<WhisperPipelineLike> {
  const key = `${options.modelId}:${options.device}`;
  const cached = pipelineCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const pending = (async () => {
    const candidates = engineCandidates(options.cdnUrl);
    const loaded = await loadTransformersModule(
      candidates,
      options.loadTimeoutMs,
    );
    configureTransformersEnv(loaded.module);
    return createWhisperPipeline(
      loaded.module,
      options.modelId,
      options.device,
      loaded.url,
      options.onProgress,
    );
  })();
  pipelineCache.set(key, pending);
  void pending.catch(() => {
    // Evict only our own entry: a retry after us must not be dropped.
    if (pipelineCache.get(key) === pending) {
      pipelineCache.delete(key);
    }
  });
  return pending;
}

/**
 * Pre-loads the Whisper engine and model before a session starts.
 *
 * Idempotent: the first call creates and caches the pipeline promise, any
 * later call with the same resolved `${modelId}:${device}` returns that same
 * promise without a second download. The resolved device for `"auto"` is
 * probed per call but is stable within a page, so concurrent preloads
 * collapse onto one cache entry. Rejects when the load fails; the failure is
 * not cached, so a retry attempts a fresh load.
 */
export function preloadWebWhisperPipeline(
  options: WebWhisperPreloadOptions = {},
): Promise<WhisperPipelineLike> {
  const modelId =
    options.modelId ??
    process.env.EXPO_PUBLIC_WEB_WHISPER_MODEL ??
    DEFAULT_WEB_WHISPER_MODEL;
  const loadTimeoutMs = options.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
  return (async () => {
    const device =
      options.device === undefined || options.device === "auto"
        ? await detectWhisperDevice()
        : options.device;
    return getOrCreateCachedPipeline({
      modelId,
      device,
      loadTimeoutMs,
      onProgress: options.onProgress,
    });
  })();
}

/**
 * Creates the on-device Whisper adapter. `push()` is a no-op by design: the
 * adapter taps the microphone itself through the AudioWorklet.
 */
export function createWebWhisperAdapter(
  options: WebWhisperOptions = {},
): AsrAdapter {
  const segmentMs = segmentDurationMs(options.segmentMs);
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
  /** True between `pause()` and `resume()`: capture is suspended, not torn down. */
  let paused = false;
  /** Wall clock (ms) captured when the pause began. */
  let pausedAtMs = 0;
  const silenceRms = options.silenceRms ?? DEFAULT_SILENCE_RMS;

  /**
   * Creates the capture AudioContext at 16 kHz so the worklet delivers
   * 16 kHz PCM directly and no decimation runs.
   *
   * A browser may reject the options object outright or silently ignore the
   * forced rate (context.sampleRate stays 44.1/48 kHz). Both cases fall back
   * to a default-rate context; the decimation path then handles the
   * mismatch the way it always has.
   */
  function createCaptureContext(
    ContextCtor: AudioContextConstructorLike,
  ): AudioContextLike {
    try {
      const forced = new ContextCtor({ sampleRate: TARGET_SAMPLE_RATE });
      if (forced.sampleRate === TARGET_SAMPLE_RATE) {
        return forced;
      }
      try {
        void forced.close();
      } catch {
        // Closing a closed context must stay idempotent.
      }
    } catch {
      // The constructor rejected the options object; fall through.
    }
    return new ContextCtor();
  }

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
        // Silence and room noise are what push Whisper into endless
        // repetition loops; skip the segment instead of transcribing it.
        if (segmentRms(audio) < silenceRms) {
          return;
        }
        // Feed Whisper tight audio: leading/trailing near-silence wastes
        // decoder capacity and invites hallucinated filler at the edges.
        const trimmed = trimSilenceEdges(audio, silenceRms);
        const language = whisperLanguage(startOptions.language);
        const inferenceOptions = {
          language,
          task: "transcribe",
          return_timestamps: false,
          no_repeat_ngram_size: NO_REPEAT_NGRAM_SIZE,
          // Greedy decoding: sampled generations hallucinate more, which the
          // repetition guard then has to clean up.
          do_sample: false,
          // Prompt the decoder per language: Mandarin sessions bias toward
          // Simplified Chinese output, English sessions toward complete
          // lecture-style sentences.
          ...(language === "zh"
            ? { initial_prompt: ZH_SIMPLIFIED_INITIAL_PROMPT }
            : { initial_prompt: EN_INITIAL_PROMPT }),
        };
        let output: unknown;
        try {
          output = await current(trimmed, inferenceOptions);
        } catch (error) {
          if (!mentionsNoRepeatNgram(error)) {
            throw error;
          }
          // Older engine builds reject the repetition guard option; retry
          // once without it rather than losing the segment.
          const {
            no_repeat_ngram_size: _omitted,
            ...withoutGuard
          } = inferenceOptions;
          void _omitted;
          output = await current(trimmed, withoutGuard);
        }
        const collapsed = collapseRepeats(extractTranscript(output)).trim();
        if (collapsed === "") {
          return;
        }
        const startMs = Math.max(lastEndMs, Math.max(0, rawStartMs));
        const endMs = Math.max(startMs + 1, Math.max(0, rawEndMs));
        const segment: RawSegment = {
          startMs,
          endMs,
          text: collapsed,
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
    if (!active || paused || callbacks === null) {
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
    async preload(onProgress) {
      const device =
        options.device === undefined || options.device === "auto"
          ? await detectWhisperDevice()
          : options.device;
      await getOrCreateCachedPipeline({
        modelId,
        device,
        cdnUrl: options.cdnUrl,
        loadTimeoutMs,
        onProgress,
      });
    },
    async start(startOptions) {
      callbacks = startOptions;
      active = true;
      paused = false;
      pausedAtMs = 0;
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

      // The engine and model are vendored into this origin (`/vendor/…`);
      // the engine loader falls back to public CDNs only if that is absent.
      // A preloaded pipeline (loading screen) is reused from the cache, so
      // start() never downloads or creates the engine twice; when start() is
      // the first caller (deep link to /live) this is the lazy path.
      try {
        const device =
          options.device === undefined || options.device === "auto"
            ? await detectWhisperDevice()
            : options.device;
        if (!active) {
          return;
        }
        pipeline = await getOrCreateCachedPipeline({
          modelId,
          device,
          cdnUrl: options.cdnUrl,
          loadTimeoutMs,
        });
      } catch (error) {
        active = false;
        const missing = vendorFilesMissingError(error);
        if (missing !== null) {
          startOptions.onError(missing);
          return;
        }
        startOptions.onError(describeError(error));
        return;
      }
      if (!active) {
        return;
      }

      let nextStream: MediaStreamLike;
      try {
        nextStream = await devices.getUserMedia(MIC_CONSTRAINTS);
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
        const nextContext = createCaptureContext(ContextCtor);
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
    pause() {
      if (!active || paused) {
        return;
      }
      paused = true;
      pausedAtMs = Date.now();
      // Drop the partial buffer and any pending native-rate samples: nothing
      // recorded across the pause may be transcribed, so a resume cannot
      // produce a giant mixed segment of nonsense.
      pendingNative = null;
      buffer = null;
    },
    resume() {
      if (!active) {
        return;
      }
      if (paused) {
        // The paused duration counts as untranscribed audio time: skip that
        // many segments so the next full buffer keeps the timeline monotonic
        // instead of overwriting timestamps from before the pause.
        const pausedDurationMs = Math.max(0, Date.now() - pausedAtMs);
        const skippedSegments = Math.max(
          1,
          Math.ceil(pausedDurationMs / segmentMs),
        );
        segmentIndex += skippedSegments;
        lastEndMs = Math.max(lastEndMs, segmentIndex * segmentMs);
      }
      paused = false;
      pausedAtMs = 0;
      pendingNative = null;
      buffer = null;
    },
    async stop() {
      const wasActive = active;
      active = false;
      paused = false;
      pausedAtMs = 0;

      const partial = buffer;
      buffer = null;
      pendingNative = null;
      if (wasActive && partial !== null && partial.length >= MIN_FLUSH_SAMPLES) {
        enqueueBuffer(partial, Math.round((partial.length / TARGET_SAMPLE_RATE) * 1000));
      }

      teardownAudio();
      // The mic is already torn down above, so audio cannot be re-opened by
      // anything but an explicit start(). In-flight Whisper inference drains
      // through the queue; a wedged ONNX worker can hang it forever, so race
      // the drain with a timer and always resolve. A late inference may still
      // emit one final segment afterwards through its captured callbacks —
      // acceptable.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          resolve();
        }, STOP_QUEUE_TIMEOUT_MS);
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
      teardownAudio();
      callbacks = null;
    },
  };
}
