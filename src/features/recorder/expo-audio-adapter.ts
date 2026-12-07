/**
 * expo-audio implementation of `RecorderPort`.
 *
 * This is the only recorder module that touches hardware. It is intentionally
 * excluded from tests (never import it there) so the state machine, journal and
 * service stay runnable in Node.
 *
 * Hardware gate: expo-audio 58 has no public raw-PCM callback for recordings.
 * `recordingStatusUpdate` exposes duration and metering only, and the recording
 * stream is encoded straight to the compressed container. The adapter therefore
 * emits timing-only `PcmChunk`s (`data` is empty) at a fixed 100 ms cadence,
 * derived from the recorder's monotonic status duration, plus metering levels.
 * When expo-audio grows a PCM reader, replace `emitSimulatedChunk` only.
 */

import {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  type AudioRecorder,
  type RecordingOptions,
} from "expo-audio";

import type {
  PcmChunk,
  RecorderOptions,
  RecorderPort,
} from "./types";

const TICK_MS = 100;
const CHUNK_MS = 100;

/**
 * expo-audio exposes the native recorder constructor on the `AudioModule`
 * namespace object. The static type is accurate but not analysable by the
 * lint import plugin, so narrow it through a local constructor type.
 */
type AudioRecorderConstructor = new (
  options: Partial<RecordingOptions>,
) => AudioRecorder;

const recorderConstructor = AudioModule as unknown as {
  AudioRecorder: AudioRecorderConstructor;
};

function fileNameFor(filePath: string): string {
  const base = filePath.split("/").pop() ?? "recording";
  return base.replace(/\.[^.]+$/, "");
}

function buildRecordingOptions(filePath: string): RecordingOptions {
  const base = RecordingPresets.HIGH_QUALITY;
  return {
    ...base,
    extension: ".m4a",
    fileName: fileNameFor(filePath),
    directory: "document",
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 32000,
    isMeteringEnabled: true,
    android: {
      ...base.android,
      outputFormat: "mpeg4",
      audioEncoder: "aac",
    },
    ios: {
      ...base.ios,
      outputFormat: "aac ",
      audioQuality: 96,
    },
    web: {
      ...base.web,
      mimeType: "audio/webm",
      bitsPerSecond: 32000,
    },
  };
}

function normalizeLevel(metering: number | undefined): number | null {
  if (metering === undefined || Number.isNaN(metering)) {
    return null;
  }
  // Metering is reported in dB, typically -160..0.
  return Math.min(1, Math.max(0, (metering + 60) / 60));
}

export class ExpoAudioRecorderAdapter implements RecorderPort {
  private recorder: AudioRecorder | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly chunkCallbacks = new Set<(chunk: PcmChunk) => void>();
  private readonly levelCallbacks = new Set<(level: number) => void>();

  private paused = false;
  private activeSinceMs = 0;
  private accumulatedMs = 0;
  private nextChunkStartMs = 0;

  async requestPermission(): Promise<boolean> {
    const response = await requestRecordingPermissionsAsync();
    return response.granted;
  }

  async startRecording(options: RecorderOptions): Promise<void> {
    if (this.recorder !== null) {
      throw new Error("Recorder is already running");
    }

    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      interruptionMode: "doNotMix",
    });

    const recorder = new recorderConstructor.AudioRecorder(
      buildRecordingOptions(options.filePath),
    );
    await recorder.prepareToRecordAsync();
    recorder.record();

    this.recorder = recorder;
    this.paused = false;
    this.accumulatedMs = 0;
    this.activeSinceMs = Date.now();
    this.nextChunkStartMs = 0;
    this.startTicker();
  }

  async pause(): Promise<void> {
    const recorder = this.requireRecorder();
    recorder.pause();
    this.accumulatedMs = this.activeElapsedMs();
    this.paused = true;
  }

  async resume(): Promise<void> {
    const recorder = this.requireRecorder();
    // expo-audio has no separate `resume()`: calling `record()` continues the
    // paused session and keeps appending to the same file.
    recorder.record();
    this.activeSinceMs = Date.now();
    this.paused = false;
  }

  async stop(): Promise<void> {
    const recorder = this.recorder;
    if (recorder === null) {
      return;
    }
    this.stopTicker();
    this.accumulatedMs = this.activeElapsedMs();
    this.paused = true;
    this.recorder = null;
    try {
      await recorder.stop();
    } finally {
      recorder.release();
    }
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

  async dispose(): Promise<void> {
    await this.stop();
    this.chunkCallbacks.clear();
    this.levelCallbacks.clear();
  }

  private requireRecorder(): AudioRecorder {
    if (this.recorder === null) {
      throw new Error("Recorder has not been started");
    }
    return this.recorder;
  }

  private activeElapsedMs(): number {
    if (this.paused || this.accumulatedMs === 0) {
      return this.accumulatedMs;
    }
    const running = Date.now() - this.activeSinceMs;
    return this.accumulatedMs + Math.max(0, running);
  }

  private startTicker(): void {
    this.stopTicker();
    this.timer = setInterval(() => {
      this.tick();
    }, TICK_MS);
  }

  private stopTicker(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick(): void {
    if (this.recorder === null || this.paused) {
      return;
    }

    const elapsed = this.activeElapsedMs();
    while (this.nextChunkStartMs + CHUNK_MS <= elapsed) {
      this.emitChunk({
        data: new Uint8Array(0),
        startMs: this.nextChunkStartMs,
        sampleRate: 16000,
        channels: 1,
      });
      this.nextChunkStartMs += CHUNK_MS;
    }

    const level = normalizeLevel(this.recorder.getStatus().metering);
    if (level !== null) {
      for (const callback of this.levelCallbacks) {
        callback(level);
      }
    }
  }

  private emitChunk(chunk: PcmChunk): void {
    for (const callback of this.chunkCallbacks) {
      callback(chunk);
    }
  }
}

/** Creates the production hardware port. Never imported by tests. */
export function createExpoAudioRecorderPort(): RecorderPort {
  return new ExpoAudioRecorderAdapter();
}
