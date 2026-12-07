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
 * One chunk of 16 kHz mono PCM.
 *
 * `data` may be empty when the platform does not expose raw PCM: in that case
 * the chunk carries timing metadata only and is still a valid PcmChunk.
 */
export interface PcmChunk {
  readonly data: Uint8Array;
  readonly startMs: number;
  readonly sampleRate: 16000;
  readonly channels: 1;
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
  readonly format: "m4a";
}

/**
 * Thin hardware port implemented by `expo-audio-adapter.ts`.
 *
 * Pausing and resuming must not destroy the recording file. `stop` finalizes
 * the file. Both unsubscribe functions returned by `onPcmChunk` and `onLevel`
 * detach the callback.
 */
export interface RecorderPort {
  requestPermission(): Promise<boolean>;
  startRecording(options: RecorderOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  onPcmChunk(callback: (chunk: PcmChunk) => void): () => void;
  onLevel(callback: (level: number) => void): () => void;
  dispose(): Promise<void>;
}
