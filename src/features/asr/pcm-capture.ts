/**
 * Microphone PCM capture for the cloud-transcription adapter.
 *
 * The cloud provider takes uncompressed 16-bit 16 kHz mono PCM, so this
 * module turns a microphone stream into exactly that. An `AudioContext`
 * created at the requested rate feeds an `AudioWorklet` processor (loaded
 * from a Blob module URL) that copies channel 0 to the main thread, where the
 * Float32 samples become little-endian 16-bit bytes. A browser that ignores
 * the requested rate gets a default-rate context instead and the samples are
 * resampled linearly on the main thread.
 *
 * The caller owns the stream: `stop()` tears the audio graph down but never
 * stops the stream's tracks, which other consumers may still be using.
 *
 * Every browser API is reached through `globalThis` guards, so importing this
 * module in Node or Jest never touches `window`.
 */

/** Rate the captured audio is delivered at unless the caller asks otherwise. */
export const PCM_SAMPLE_RATE = 16000;

const DEFAULT_CHUNK_BYTES = 4096;
const BYTES_PER_SAMPLE = 2;
/** Name the processor registers itself under inside the worklet. */
const PROCESSOR_NAME = "recordit-pcm-capture";

const WEB_AUDIO_UNAVAILABLE_MESSAGE =
  "Web Audio is not available in this browser.";
const AUDIO_WORKLET_UNAVAILABLE_MESSAGE =
  "AudioWorklet is not available in this browser.";
const WORKLET_MODULE_UNAVAILABLE_MESSAGE =
  "AudioWorklet module could not be created.";
const INVALID_SAMPLE_RATE_MESSAGE = "sampleRate must be a positive number.";

/** Options for `startPcmCapture`. */
export interface PcmCaptureOptions {
  /** Media stream to capture. The caller keeps ownership of its tracks. */
  readonly stream: unknown;
  /** Rate the PCM is delivered at. Defaults to 16000. */
  readonly sampleRate?: number;
  /**
   * Largest allowed size of one `onChunk` buffer, in bytes. Rounded down to
   * a whole number of samples so a chunk never splits a sample. Defaults to
   * 4096.
   */
  readonly chunkBytes?: number;
  /** Receives 16-bit little-endian mono PCM. */
  onChunk(pcm: Uint8Array): void;
}

/** A running capture. */
export interface PcmCapture {
  /**
   * Tears the audio graph down. Idempotent. The stream's tracks are left
   * running because the caller owns them.
   */
  stop(): void;
}

/** Minimal node surface this module needs. */
interface AudioNodeLike {
  connect(node: unknown): void;
  disconnect(): void;
}

interface GainNodeLike extends AudioNodeLike {
  readonly gain: { value: number };
}

interface WorkletPortLike {
  onmessage: ((event: { readonly data?: unknown }) => void) | null;
}

interface WorkletNodeLike extends AudioNodeLike {
  readonly port: WorkletPortLike;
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
  createMediaStreamSource(stream: unknown): AudioNodeLike;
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

function isRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Converts Float32 samples in [-1, 1] into 16-bit little-endian PCM bytes,
 * two bytes per sample with the low byte first. Out-of-range samples are
 * clamped and non-finite samples become silence.
 */
export function floatToPcm16(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * BYTES_PER_SAMPLE);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    const scaled = Number.isFinite(sample)
      ? Math.round(sample * 32768)
      : 0;
    const clamped = Math.min(32767, Math.max(-32768, scaled));
    const encoded = clamped < 0 ? clamped + 65536 : clamped;
    const offset = index * BYTES_PER_SAMPLE;
    bytes[offset] = encoded & 0xff;
    bytes[offset + 1] = (encoded >> 8) & 0xff;
  }
  return bytes;
}

/**
 * RMS level of 16-bit little-endian PCM bytes, on the [-1, 1] scale of the
 * Float32 samples they came from. Returns 0 for silence. A trailing byte
 * that does not form a whole sample is ignored.
 */
export function pcm16Rms(pcm: Uint8Array): number {
  const sampleCount = Math.floor(pcm.length / BYTES_PER_SAMPLE);
  if (sampleCount === 0) {
    return 0;
  }
  let sumSquares = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    const offset = index * BYTES_PER_SAMPLE;
    const value = pcm[offset] | (pcm[offset + 1] << 8);
    const signed = value >= 32768 ? value - 65536 : value;
    const sample = signed / 32768;
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / sampleCount);
}

/**
 * Samples of `samples` taken every `ratio` input samples, starting at
 * `offset`, each interpolated linearly between its neighbours. Only
 * positions before the last sample are produced, because every position
 * needs a right-hand neighbour.
 */
function interpolateAt(
  samples: Float32Array,
  ratio: number,
  offset: number,
): Float32Array {
  const last = samples.length - 1;
  let count = 0;
  if (isRate(ratio)) {
    while (offset + count * ratio < last) {
      count += 1;
    }
  }
  const output = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    const position = offset + index * ratio;
    const left = Math.floor(position);
    const start = samples[left];
    const end = samples[left + 1];
    output[index] = start + (end - start) * (position - left);
  }
  return output;
}

/**
 * Resamples a block of samples from `fromRate` to `toRate` by linear
 * interpolation.
 *
 * Equal rates return `samples` unchanged. The output holds one sample every
 * `fromRate / toRate` input samples and stops before the last input sample,
 * so a block of fewer than two samples yields nothing. Invalid rates yield an
 * empty array.
 */
export function resampleLinear(
  samples: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate) {
    return samples;
  }
  if (!isRate(fromRate) || !isRate(toRate) || samples.length === 0) {
    return new Float32Array(0);
  }
  return interpolateAt(samples, fromRate / toRate, 0);
}

/**
 * Linear resampler for a stream of blocks.
 *
 * Resampling blocks one by one with `resampleLinear` loses the fractional
 * read position at every block boundary, which makes the output drift
 * against the input. This resampler keeps the previous block's last sample
 * and that position instead, so the concatenation of its output equals
 * `resampleLinear` of the whole signal.
 */
class StreamingResampler {
  private readonly ratio: number;
  /** Last sample of the previous block. */
  private previous = 0;
  /** Position of the next output sample, counted from the block start. */
  private offset = 1;
  private started = false;

  constructor(fromRate: number, toRate: number) {
    this.ratio = fromRate / toRate;
  }

  push(block: Float32Array): Float32Array {
    const length = block.length;
    if (length === 0) {
      return new Float32Array(0);
    }
    // The extended block starts one sample before the current one, so a
    // read position inside the first sample can still interpolate.
    const extended = new Float32Array(length + 1);
    extended[0] = this.started ? this.previous : block[0];
    extended.set(block, 1);
    this.previous = block[length - 1];
    this.started = true;

    const output = interpolateAt(extended, this.ratio, this.offset);
    // The next block starts `length` samples later in this coordinate system.
    this.offset = this.offset + output.length * this.ratio - length;
    return output;
  }
}

/**
 * Creates the capture `AudioContext` at `sampleRate`.
 *
 * A browser may reject the options object or silently ignore the requested
 * rate. Both cases fall back to a default-rate context, which the caller
 * then resamples from.
 */
function createCaptureContext(
  ContextCtor: AudioContextConstructorLike,
  sampleRate: number,
): AudioContextLike {
  try {
    const forced = new ContextCtor({ sampleRate });
    if (forced.sampleRate === sampleRate) {
      return forced;
    }
    closeContext(forced);
  } catch {
    // The constructor rejected the options object: fall through.
  }
  return new ContextCtor();
}

function closeContext(context: AudioContextLike): void {
  try {
    void context.close().catch(() => undefined);
  } catch {
    // Closing a closed context must stay idempotent.
  }
}

/**
 * Posts the processor source to the page as a Blob and returns its URL, or
 * null when the browser has no `Blob` or `URL.createObjectURL`.
 */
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

function revokeWorkletModuleUrl(moduleUrl: string): void {
  try {
    urlHolder()?.revokeObjectURL?.(moduleUrl);
  } catch {
    // Revoking an already-released URL must stay idempotent.
  }
}

/** Largest even chunk size that does not exceed the requested bound. */
function chunkSize(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_CHUNK_BYTES;
  }
  return Math.max(BYTES_PER_SAMPLE, BYTES_PER_SAMPLE * Math.floor(value / BYTES_PER_SAMPLE));
}

/**
 * Source of the AudioWorklet processor. It copies channel 0 of every render
 * quantum to the main thread and outputs silence, so the graph can be
 * connected to the destination (which keeps the browser pulling audio
 * through it) without playing the microphone back.
 */
const WORKLET_PROCESSOR_SOURCE = `
class RecordItPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0] instanceof Float32Array) {
      this.port.postMessage(input[0].slice(0));
    }
    return true;
  }
}
registerProcessor("${PROCESSOR_NAME}", RecordItPcmCaptureProcessor);
`;

/**
 * Captures `options.stream` as 16-bit little-endian mono PCM and hands it to
 * `options.onChunk` in buffers of at most `options.chunkBytes` bytes.
 *
 * Resolves once the audio graph runs. Rejects when the browser lacks Web
 * Audio or `AudioWorkletNode`, or when the graph cannot be built. The
 * stream's tracks are never stopped, not even by `stop()`.
 */
export async function startPcmCapture(
  options: PcmCaptureOptions,
): Promise<PcmCapture> {
  const sampleRate = options.sampleRate ?? PCM_SAMPLE_RATE;
  if (!isRate(sampleRate)) {
    throw new Error(INVALID_SAMPLE_RATE_MESSAGE);
  }
  const chunkBytes = chunkSize(options.chunkBytes);

  const ContextCtor = audioContextConstructor();
  if (ContextCtor === null) {
    throw new Error(WEB_AUDIO_UNAVAILABLE_MESSAGE);
  }
  const WorkletNodeCtor = audioWorkletNodeConstructor();
  if (WorkletNodeCtor === null) {
    throw new Error(AUDIO_WORKLET_UNAVAILABLE_MESSAGE);
  }
  const moduleUrl = createWorkletModuleUrl(WORKLET_PROCESSOR_SOURCE);
  if (moduleUrl === null) {
    throw new Error(WORKLET_MODULE_UNAVAILABLE_MESSAGE);
  }

  let context: AudioContextLike;
  try {
    context = createCaptureContext(ContextCtor, sampleRate);
  } catch (error) {
    revokeWorkletModuleUrl(moduleUrl);
    throw error;
  }

  let source: AudioNodeLike | null = null;
  let worklet: WorkletNodeLike | null = null;
  let gain: GainNodeLike | null = null;
  let stopped = false;

  const teardown = (): void => {
    // Idempotent: a second stop() must not close the context twice.
    if (stopped) {
      return;
    }
    stopped = true;
    if (worklet !== null) {
      worklet.port.onmessage = null;
    }
    for (const node of [source, worklet, gain]) {
      if (node !== null) {
        try {
          node.disconnect();
        } catch {
          // Disconnecting twice must stay idempotent.
        }
      }
    }
    source = null;
    worklet = null;
    gain = null;
    closeContext(context);
    revokeWorkletModuleUrl(moduleUrl);
  };

  try {
    const contextRate = context.sampleRate;
    if (!isRate(contextRate)) {
      throw new Error(
        `The audio context reported an invalid sample rate: ${String(contextRate)}`,
      );
    }
    const resampler =
      contextRate === sampleRate
        ? null
        : new StreamingResampler(contextRate, sampleRate);

    const deliver = (block: Float32Array): void => {
      const samples = resampler === null ? block : resampler.push(block);
      const bytes = floatToPcm16(samples);
      for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
        options.onChunk(
          bytes.subarray(offset, Math.min(bytes.length, offset + chunkBytes)),
        );
      }
    };

    await context.audioWorklet.addModule(moduleUrl);
    worklet = new WorkletNodeCtor(context, PROCESSOR_NAME);
    worklet.port.onmessage = (event) => {
      const data = event.data;
      if (!stopped && data instanceof Float32Array) {
        deliver(data);
      }
    };
    gain = context.createGain();
    gain.gain.value = 0;
    source = context.createMediaStreamSource(options.stream);
    source.connect(worklet);
    worklet.connect(gain);
    gain.connect(context.destination);
    // Some browsers start an AudioContext suspended until a user gesture;
    // the session starts behind a button press.
    await context.resume?.();
  } catch (error) {
    teardown();
    throw error;
  }

  return { stop: teardown };
}
