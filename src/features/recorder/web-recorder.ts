/**
 * Browser implementation of `RecorderPort`.
 *
 * The web recorder uses `navigator.mediaDevices.getUserMedia` so the browser
 * shows its real microphone permission prompt, and `MediaRecorder` for the
 * audio file. This module only references browser APIs through `globalThis`
 * guards, so importing it in Node or Jest never crashes.
 */

import type { PcmChunk, RecorderOptions, RecorderPort } from "./types";

const SECURE_CONTEXT_MESSAGE =
  "Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or on localhost.";

const UNAVAILABLE_MESSAGE =
  "Microphone recording is not available in this browser.";

const TIMER_INTERVAL_MS = 100;
const TIMING_SAMPLE_RATE = 16000;
const TIMING_LEVEL = 0.5;
/** onstop is not guaranteed to fire; stop() gives up waiting after this. */
const STOP_TIMEOUT_MS = 2500;

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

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
 * echo cancellation, noise suppression and automatic gain control keep the
 * recorded audio clean.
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
  start(): void;
  pause(): void;
  resume(): void;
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

interface UrlLike {
  createObjectURL(value: unknown): string;
  revokeObjectURL?(value: string): void;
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

function urlApi(): UrlLike | null {
  const scope = globalThis as unknown as { URL?: UrlLike };
  return scope.URL ?? null;
}

function assertSecureContext(): void {
  if (browserWindow()?.isSecureContext !== true) {
    throw new Error(SECURE_CONTEXT_MESSAGE);
  }
}

function stopTracks(stream: MediaStreamLike): void {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // A track that is already stopped must not break the caller.
    }
  }
}

/** Picks the first MIME type the browser can actually encode. */
function chooseMimeType(
  constructor: MediaRecorderConstructorLike,
): string {
  if (typeof constructor.isTypeSupported !== "function") {
    return MIME_CANDIDATES[0]!;
  }
  for (const mimeType of MIME_CANDIDATES) {
    try {
      if (constructor.isTypeSupported(mimeType)) {
        return mimeType;
      }
    } catch {
      // Treat a throwing probe as unsupported and try the next candidate.
    }
  }
  return MIME_CANDIDATES[1]!;
}

class WebRecorderPort implements RecorderPort {
  private readonly chunkCallbacks = new Set<(chunk: PcmChunk) => void>();
  private readonly levelCallbacks = new Set<(level: number) => void>();
  private readonly fileCallbacks = new Set<(filePath: string) => void>();

  private recorder: MediaRecorderLike | null = null;
  private stream: MediaStreamLike | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private elapsedMs = 0;
  private basePath = "";
  private mimeType = MIME_CANDIDATES[0]!;
  private chunks: unknown[] = [];
  private finalized = false;
  private stopPromise: Promise<void> | null = null;
  private resolveStop: (() => void) | null = null;

  async requestPermission(): Promise<boolean> {
    assertSecureContext();
    const devices = browserNavigator()?.mediaDevices;
    if (devices === undefined) {
      throw new Error(UNAVAILABLE_MESSAGE);
    }
    const stream = await devices.getUserMedia(MIC_CONSTRAINTS);
    stopTracks(stream);
    return true;
  }

  async startRecording(options: RecorderOptions): Promise<void> {
    assertSecureContext();
    const devices = browserNavigator()?.mediaDevices;
    if (devices === undefined) {
      throw new Error(UNAVAILABLE_MESSAGE);
    }
    const constructor = mediaRecorderConstructor();
    if (constructor === null) {
      throw new Error(UNAVAILABLE_MESSAGE);
    }
    if (this.recorder !== null && this.recorder.state !== "inactive") {
      throw new Error("Recorder is already running");
    }

    this.clearTimer();
    this.chunks = [];
    this.finalized = false;
    this.elapsedMs = 0;
    this.basePath = options.filePath;
    this.mimeType = chooseMimeType(constructor);

    const stream = await devices.getUserMedia(MIC_CONSTRAINTS);

    let recorder: MediaRecorderLike;
    try {
      recorder = new constructor(stream, { mimeType: this.mimeType });
    } catch (error) {
      stopTracks(stream);
      throw error;
    }

    this.stream = stream;
    this.recorder = recorder;
    this.stopPromise = new Promise<void>((resolve) => {
      this.resolveStop = resolve;
    });

    recorder.ondataavailable = (event) => {
      if (event.data !== undefined && event.data !== null) {
        this.chunks.push(event.data);
      }
    };
    recorder.onstop = () => {
      this.finalize();
      this.resolveStop?.();
      this.resolveStop = null;
    };

    try {
      recorder.start();
    } catch (error) {
      this.clearTimer();
      this.releaseStream();
      this.recorder = null;
      this.stopPromise = null;
      this.resolveStop = null;
      throw error;
    }

    this.startTimer();
  }

  async pause(): Promise<void> {
    const recorder = this.recorder;
    if (recorder === null) {
      return;
    }
    if (recorder.state === "recording") {
      recorder.pause();
    }
    this.clearTimer();
  }

  async resume(): Promise<void> {
    const recorder = this.recorder;
    if (recorder === null || recorder.state === "inactive") {
      return;
    }
    if (recorder.state === "paused") {
      recorder.resume();
    }
    this.startTimer();
  }

  async stop(): Promise<void> {
    this.clearTimer();
    const recorder = this.recorder;
    const stopped = this.stopPromise;

    if (recorder !== null) {
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // A recorder that already died must still finalize its chunks.
          this.finalize();
          this.resolveStop?.();
          this.resolveStop = null;
        }
      } else {
        this.finalize();
        this.resolveStop?.();
        this.resolveStop = null;
      }
    }

    if (stopped !== null) {
      // MediaRecorder's onstop is not guaranteed to fire (a wedged encoder
      // can swallow it); race it with a timer so stop() always resolves.
      let timedOut = true;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          resolve();
        }, STOP_TIMEOUT_MS);
        void stopped.then(
          () => {
            timedOut = false;
            clearTimeout(timer);
            resolve();
          },
          () => {
            timedOut = false;
            clearTimeout(timer);
            resolve();
          },
        );
      });
      if (timedOut && recorder !== null) {
        // Detach the late handler so a stale onstop cannot finalize the
        // chunks of a future session, then salvage whatever was collected.
        recorder.onstop = null;
        this.finalize();
      }
    }

    // On the timeout path this force-releases the tracks so the microphone
    // really turns off even though onstop never fired.
    this.releaseStream();
    this.recorder = null;
    this.stopPromise = null;
    this.resolveStop = null;
    this.chunks = [];
    this.finalized = false;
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

  private startTimer(): void {
    this.clearTimer();
    this.timer = setInterval(() => {
      this.elapsedMs += TIMER_INTERVAL_MS;
      this.emitChunk({
        data: new Uint8Array(0),
        startMs: this.elapsedMs,
        sampleRate: TIMING_SAMPLE_RATE,
        channels: 1,
      });
      this.emitLevel(TIMING_LEVEL);
    }, TIMER_INTERVAL_MS);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private finalize(): void {
    if (this.finalized) {
      return;
    }
    this.finalized = true;

    const BlobCtor = blobConstructor();
    const urls = urlApi();
    if (BlobCtor === null || urls === null) {
      return;
    }

    let objectUrl: string;
    try {
      const blob = new BlobCtor(this.chunks, { type: this.mimeType });
      objectUrl = urls.createObjectURL(blob);
    } catch {
      return;
    }

    for (const callback of this.fileCallbacks) {
      callback(objectUrl);
    }
  }

  private releaseStream(): void {
    if (this.stream !== null) {
      stopTracks(this.stream);
      this.stream = null;
    }
  }

  private emitChunk(chunk: PcmChunk): void {
    for (const callback of this.chunkCallbacks) {
      callback(chunk);
    }
  }

  private emitLevel(level: number): void {
    for (const callback of this.levelCallbacks) {
      callback(level);
    }
  }
}

/** Creates the browser microphone port. Never imports a native module. */
export function createWebRecorderPort(): RecorderPort {
  return new WebRecorderPort();
}
