/**
 * expo-audio implementation of `RecorderPort`.
 *
 * This is the only recorder module that touches hardware. It is intentionally
 * excluded from tests (never import it there) so the state machine, journal and
 * service stay runnable in Node.
 *
 * expo-audio 58 exposes `AudioModule.AudioStream`, which captures real PCM from
 * the microphone and can simultaneously write a WAV file. The stream is the only
 * source of raw samples; `AudioRecorder` still encodes straight to a compressed
 * container and never surfaces PCM.
 *
 * Runtime notes:
 * - Buffers are delivered as `ArrayBuffer` with `int16` little-endian samples.
 * - `AudioStream.stop()` is declared synchronous and also finalizes an active
 *   file recording. `stopFileRecordingAsync()` is still called explicitly when
 *   a part is closed so the part duration can be accumulated across pauses.
 * - Background capture depends on the native config plugin
 *   (`enableBackgroundRecording: true`) and the audio mode below. The JS layer
 *   cannot keep the microphone alive on its own.
 */

import {
  AudioModule,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  type AudioStream,
  type AudioStreamBuffer,
  type AudioStreamStatus,
} from "expo-audio";

import type { PcmChunk, RecorderOptions, RecorderPort } from "./types";

/** Level updates are throttled to roughly 10 Hz. */
const LEVEL_INTERVAL_MS = 100;

interface EventSubscriptionLike {
  remove(): void;
}

/**
 * `AudioModule.AudioStream` is present at runtime (expo-audio's own
 * `useAudioStream` constructs it the same way), but the ESLint import plugin
 * cannot resolve the class through the default-export namespace. Narrowing the
 * constructor here keeps the call site typed without guessing a method.
 */
type AudioStreamConstructor = new (options: {
  sampleRate: number;
  channels: number;
  encoding: string;
}) => AudioStream;

const audioStreamConstructor = AudioModule as unknown as {
  AudioStream: AudioStreamConstructor;
};

/** Native error text without assuming the thrown value is an `Error`. */
function nativeMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function partPath(basePath: string, part: number): string {
  if (part <= 1) {
    return basePath;
  }
  const stem = basePath.replace(/\.wav$/i, "");
  return `${stem}-part${part}.wav`;
}

/**
 * Root-mean-square level in 0..1.
 *
 * Decodes the bytes explicitly as little-endian int16 so the result does not
 * depend on the host's typed-array endianness.
 */
function pcmLevel(bytes: Uint8Array): number {
  const frames = Math.floor(bytes.byteLength / 2);
  if (frames === 0) {
    return 0;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sumSquares = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    const sample = view.getInt16(frame * 2, true);
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / frames);
  return Math.min(1, Math.max(0, rms / 32768));
}

export class ExpoAudioRecorderAdapter implements RecorderPort {
  private stream: AudioStream | null = null;
  private subscriptions: EventSubscriptionLike[] = [];
  private readonly chunkCallbacks = new Set<(chunk: PcmChunk) => void>();
  private readonly levelCallbacks = new Set<(level: number) => void>();
  private readonly fileCallbacks = new Set<(filePath: string) => void>();

  /** Base path chosen by the service; part 1 uses it verbatim. */
  private basePath = "";
  private partIndex = 1;
  /** Media time accumulated by previous, already-finalized parts. */
  private accumulatedMs = 0;
  private lastBufferTimestampMs = 0;
  private lastLevelAtMs = 0;
  /** True between a successful start and pause/stop/interruption. */
  private recordingRequested = false;
  private fileRecordingActive = false;
  private streamAbsorbed = false;
  private paused = false;
  /**
   * Set when the native stream goes away while we still expected audio. The
   * next lifecycle call rejects with this message instead of silently
   * pretending to record; `stop()` always clears it without throwing.
   */
  private streamError: Error | null = null;

  async requestPermission(): Promise<boolean> {
    const response = await requestRecordingPermissionsAsync();
    return response.granted;
  }

  async startRecording(options: RecorderOptions): Promise<void> {
    if (typeof audioStreamConstructor.AudioStream !== "function") {
      throw new Error(
        "This development build does not include expo-audio AudioStream. Rebuild the client: npx expo prebuild --clean && npx expo run:ios (or run:android).",
      );
    }

    const filePath = options.filePath;
    if (typeof filePath !== "string" || filePath.trim() === "") {
      throw new Error(
        "The recorder needs a non-empty file:// path, but it received an empty path.",
      );
    }
    if (!filePath.startsWith("file://")) {
      throw new Error(
        `The recorder needs an absolute file:// path, but it received "${filePath}".`,
      );
    }

    if (this.stream !== null) {
      if (this.recordingRequested) {
        throw new Error("Recorder is already running");
      }
      // A previous interruption left a dead stream behind. Clean it up before
      // opening a new one.
      await this.stop();
    }

    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: "doNotMix",
    });

    this.basePath = filePath;
    this.partIndex = 1;
    this.accumulatedMs = 0;
    this.lastBufferTimestampMs = 0;
    this.lastLevelAtMs = 0;
    this.streamAbsorbed = false;
    this.paused = false;
    this.streamError = null;

    await this.openStream(partPath(this.basePath, this.partIndex));
  }

  async pause(): Promise<void> {
    const stream = this.stream;
    if (stream === null) {
      if (this.streamError !== null) {
        const error = this.streamError;
        this.streamError = null;
        throw error;
      }
      throw new Error("Recorder has not been started");
    }

    if (this.streamError !== null) {
      const error = this.streamError;
      this.streamError = null;
      this.recordingRequested = false;
      this.paused = true;
      this.absorbStreamDuration();
      this.detachListeners();
      this.stream = null;
      this.stopNativeStream(stream);
      throw error;
    }

    this.recordingRequested = false;
    this.paused = true;

    if (this.fileRecordingActive) {
      try {
        const result = await stream.stopFileRecordingAsync();
        this.absorbStreamDuration(result.duration);
      } catch {
        // The native side may already have finalized the file (interruption).
        this.absorbStreamDuration();
      }
      this.fileRecordingActive = false;
    } else {
      this.absorbStreamDuration();
    }

    this.stopNativeStream(stream);
    this.detachListeners();
    this.stream = null;
  }

  async resume(): Promise<void> {
    if (this.basePath === "") {
      throw new Error("Recorder has not been started");
    }
    if (this.stream !== null && this.recordingRequested) {
      throw new Error("Recorder is already running");
    }

    // A dead stream can also reach `resume()` after an interruption. Finish it
    // off, then open a fresh part from the last known media position.
    if (this.stream !== null) {
      this.recordingRequested = false;
      this.paused = true;
      this.absorbStreamDuration();
      this.stopNativeStream(this.stream);
      this.detachListeners();
      this.stream = null;
    }

    this.paused = false;
    this.streamError = null;
    this.partIndex += 1;
    await this.openStream(partPath(this.basePath, this.partIndex));
  }

  async stop(): Promise<void> {
    const stream = this.stream;

    this.recordingRequested = false;
    this.paused = true;

    if (stream !== null) {
      if (this.fileRecordingActive) {
        try {
          await stream.stopFileRecordingAsync();
        } catch {
          // Already finalized by an interruption or a previous stop.
        }
        this.fileRecordingActive = false;
      }
      this.stopNativeStream(stream);
      this.detachListeners();
    }

    this.stream = null;
    this.fileRecordingActive = false;
    this.recordingRequested = false;
    this.streamError = null;
    this.basePath = "";
    this.partIndex = 1;
    this.accumulatedMs = 0;
    this.lastBufferTimestampMs = 0;
    this.streamAbsorbed = false;
    this.paused = false;
  }

  onPcmChunk(callback: (chunk: PcmChunk) => void): () => void {
    this.chunkCallbacks.add(callback);
    return () => {
      this.chunkCallbacks.delete(callback);
    };
  }

  onLevel(callback: (level: number) => void): () => void {
    this.levelCallbacks.add(callback);
    return () => {
      this.levelCallbacks.delete(callback);
    };
  }

  onRecordingFileChanged(callback: (filePath: string) => void): () => void {
    this.fileCallbacks.add(callback);
    return () => {
      this.fileCallbacks.delete(callback);
    };
  }

  async dispose(): Promise<void> {
    await this.stop();
    this.chunkCallbacks.clear();
    this.levelCallbacks.clear();
    this.fileCallbacks.clear();
  }

  private async openStream(filePath: string): Promise<void> {
    const stream = new audioStreamConstructor.AudioStream({
      sampleRate: 16000,
      channels: 1,
      encoding: "int16",
    });

    this.stream = stream;
    this.fileRecordingActive = false;
    this.recordingRequested = false;
    this.lastBufferTimestampMs = 0;
    this.streamAbsorbed = false;

    this.subscriptions = [
      stream.addListener("audioStreamBuffer", (buffer) => {
        this.handleBuffer(buffer);
      }),
      stream.addListener("audioStreamStatus", (status) => {
        this.handleStatus(status);
      }),
    ];

    try {
      await stream.start();
      await this.startWavFileRecording(stream, filePath);
    } catch (error) {
      this.recordingRequested = false;
      this.fileRecordingActive = false;
      this.detachListeners();
      this.stopNativeStream(stream);
      this.stream = null;
      throw error;
    }
  }

  /**
   * Starts the WAV writer and records its URI.
   *
   * The native call is wrapped so a failure names the target path instead of
   * surfacing as a generic "audio file" error. The message is only the native
   * error text; no session data or secrets are added.
   */
  private async startWavFileRecording(
    stream: AudioStream,
    filePath: string,
  ): Promise<void> {
    let result: { uri: string };
    try {
      result = await stream.startFileRecordingAsync({
        uri: filePath,
        format: "wav",
      });
    } catch (error) {
      throw new Error(
        `Could not start the WAV recorder at ${filePath}: ${nativeMessage(error)}`,
      );
    }

    this.fileRecordingActive = true;
    this.recordingRequested = true;
    this.emitFileChanged(result.uri);
  }

  private handleBuffer(buffer: AudioStreamBuffer): void {
    if (this.paused || this.streamError !== null) {
      return;
    }

    const bytes = new Uint8Array(buffer.data);
    const chunk: PcmChunk = {
      data: bytes,
      // `timestamp` is seconds since this stream started. Previous parts are
      // folded in so pause/resume keeps a single continuous media timeline.
      startMs: Math.round(this.accumulatedMs + buffer.timestamp * 1000),
      sampleRate: buffer.sampleRate,
      channels: buffer.channels,
    };

    for (const callback of this.chunkCallbacks) {
      callback(chunk);
    }

    this.lastBufferTimestampMs = Math.round(buffer.timestamp * 1000);

    const nowMs = Date.now();
    if (nowMs - this.lastLevelAtMs >= LEVEL_INTERVAL_MS) {
      this.lastLevelAtMs = nowMs;
      const level = pcmLevel(bytes);
      for (const callback of this.levelCallbacks) {
        callback(level);
      }
    }
  }

  private handleStatus(status: AudioStreamStatus): void {
    if (!status.isStreaming && this.recordingRequested) {
      this.recordingRequested = false;
      // The native layer finalizes an active file when the stream dies.
      this.fileRecordingActive = false;
      this.streamError = new Error(
        "Microphone stream stopped unexpectedly (device interruption or background audio session was revoked)",
      );
    }
  }

  private absorbStreamDuration(durationSeconds?: number): void {
    if (this.streamAbsorbed) {
      return;
    }
    this.streamAbsorbed = true;
    const durationMs =
      durationSeconds !== undefined
        ? Math.round(durationSeconds * 1000)
        : this.lastBufferTimestampMs;
    this.accumulatedMs += Math.max(0, durationMs);
    this.lastBufferTimestampMs = 0;
  }

  private stopNativeStream(stream: AudioStream): void {
    try {
      stream.stop();
    } catch {
      // Stopping an already-stopped native stream must not break the caller.
    }
  }

  private detachListeners(): void {
    for (const subscription of this.subscriptions) {
      try {
        subscription.remove();
      } catch {
        // The native object may already be gone.
      }
    }
    this.subscriptions = [];
  }

  private emitFileChanged(filePath: string): void {
    for (const callback of this.fileCallbacks) {
      callback(filePath);
    }
  }
}

/** Creates the production hardware port. Never imported by tests. */
export function createExpoAudioRecorderPort(): RecorderPort {
  return new ExpoAudioRecorderAdapter();
}
