/**
 * Recorder feature types.
 *
 * The recorder is the single owner of the microphone. Everything below is
 * plain TypeScript so the state machine, journal and service can run in Node
 * without a device. The only hardware-specific module is
 * `expo-audio-adapter.ts`, which is never imported by tests.
 */

/** Lifecycle of the recorder service. */
export type RecorderStatus =
  | "idle"
  | "consent_pending"
  | "armed"
  | "recording"
  | "paused"
  | "stopping"
  | "stopped"
  | "error";

/**
 * One chunk of signed 16-bit little-endian PCM.
 *
 * The recorder requests 16 kHz mono from the hardware, but a device may deliver
 * a different rate or channel count. The fields below describe what was
 * actually captured so the ASR adapter can resample or reject the chunk.
 */
export interface PcmChunk {
  readonly data: Uint8Array;
  /** Media time of the first sample, relative to the start of the session. */
  readonly startMs: number;
  readonly sampleRate: number;
  readonly channels: number;
}

/** Event emitted by the recorder service to its subscribers. */
export type RecorderEvent =
  | {
      readonly type: "status_changed";
      readonly status: RecorderStatus;
      readonly sessionId?: string;
    }
  | { readonly type: "chunk"; readonly chunk: PcmChunk }
  | { readonly type: "elapsed"; readonly elapsedMs: number }
  | { readonly type: "level"; readonly level: number }
  | { readonly type: "error"; readonly message: string }
  | {
      readonly type: "recovered";
      readonly outcome: "none" | "offer_resume" | "discard_orphan";
      readonly sessionId?: string;
      readonly filePath?: string;
    };

/** Recording options passed from the service to the hardware port. */
export interface RecorderOptions {
  readonly sampleRate: 16000;
  readonly channels: 1;
  readonly filePath: string;
  readonly format: "wav";
}

/**
 * Thin hardware port implemented by `expo-audio-adapter.ts`.
 *
 * Pausing and resuming must not destroy previously recorded audio. `stop`
 * finalizes the current file. Every unsubscribe function returned by the
 * `on*` methods detaches its callback.
 *
 * Pausing closes the current file part. Resuming opens a new part, so
 * `onRecordingFileChanged` reports the new URI and the service keeps the
 * session's `audioPath` in sync with the part currently being written.
 */
export interface RecorderPort {
  requestPermission(): Promise<boolean>;
  startRecording(options: RecorderOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  onPcmChunk(callback: (chunk: PcmChunk) => void): () => void;
  onLevel(callback: (level: number) => void): () => void;
  onRecordingFileChanged(callback: (filePath: string) => void): () => void;
  dispose(): Promise<void>;
}
