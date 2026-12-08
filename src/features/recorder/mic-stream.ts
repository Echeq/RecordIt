/**
 * Module-level microphone stream cache shared by the recorder and the ASR
 * adapter.
 *
 * The browser only grants one microphone stream per page in practice, and
 * asking twice costs a permission prompt plus audio-graph setup. Every
 * `getUserMedia` call in the app collapses onto one cached stream here: the
 * pre-flight loading screen acquires it while the engine warms up, and the
 * later recorder/Whisper start reuses it instantly. Only an explicit
 * `releaseMicStream()` stops the tracks — the recorder's stop and the ASR
 * teardown must never do it, because the other consumer may still be live.
 *
 * All browser access goes through `globalThis` guards, so importing this
 * module in Node or Jest never crashes.
 */

/** Minimal track surface this module needs. */
export interface MicTrackLike {
  stop(): void;
}

/** Minimal stream surface this module needs. */
export interface MicStreamLike {
  getTracks(): MicTrackLike[];
}

interface AudioTrackConstraintsLike {
  readonly echoCancellation?: boolean;
  readonly noiseSuppression?: boolean;
  readonly autoGainControl?: boolean;
}

interface MediaDevicesLike {
  getUserMedia(constraints: {
    audio: boolean | AudioTrackConstraintsLike;
  }): Promise<MicStreamLike>;
}

interface NavigatorLike {
  mediaDevices?: MediaDevicesLike;
}

/**
 * Mic constraints applied to every capture in this app: the browser's own
 * echo cancellation, noise suppression and automatic gain control keep the
 * recorded audio clean (and keep Whisper out of repetition loops).
 */
const MIC_CONSTRAINTS: { readonly audio: AudioTrackConstraintsLike } = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
};

/** Error thrown when `navigator.mediaDevices` is missing. */
export const MIC_UNAVAILABLE_MESSAGE =
  "Microphone recording is not available in this browser.";

/** The shared acquisition promise, or null when no stream is held. */
let cached: Promise<MicStreamLike> | null = null;
/** The resolved stream behind `cached`, or null while it is still pending. */
let cachedStream: MicStreamLike | null = null;

function browserNavigator(): NavigatorLike | null {
  const scope = globalThis as unknown as { navigator?: NavigatorLike };
  return scope.navigator ?? null;
}

/**
 * Acquires the shared microphone stream, or returns the cached one.
 *
 * Concurrent callers collapse onto one `getUserMedia` request. A failed
 * acquisition is evicted from the cache so the next caller retries instead of
 * replaying the rejection forever.
 */
export function acquireMicStream(): Promise<MicStreamLike> {
  const cachedPromise = cached;
  if (cachedPromise !== null) {
    return cachedPromise;
  }
  const devices = browserNavigator()?.mediaDevices;
  if (devices === undefined) {
    return Promise.reject(new Error(MIC_UNAVAILABLE_MESSAGE));
  }
  const pending = devices.getUserMedia(MIC_CONSTRAINTS);
  cached = pending;
  void pending.then(
    (stream) => {
      // Only record the stream while it is still the held acquisition: a
      // concurrent `releaseMicStream()` must not leave a stopped stream
      // visible to `peekMicStream()`.
      if (cached === pending) {
        cachedStream = stream;
      }
    },
    () => {
      // A failed acquisition must not stay cached: the next caller retries.
      if (cached === pending) {
        cached = null;
      }
    },
  );
  return pending;
}

/**
 * Stops the shared stream's tracks and drops the cache.
 *
 * Idempotent and safe while an acquisition is still in flight: the tracks are
 * stopped as soon as the promise settles. Callers that only observe (peek)
 * and the ASR adapter never call this; the session screen calls it when the
 * session ends and the loading screen calls it when it bounces away.
 */
export function releaseMicStream(): void {
  const pending = cached;
  cached = null;
  cachedStream = null;
  if (pending !== null) {
    void pending.then(
      (stream) => {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // A track that is already stopped must not break the caller.
          }
        }
      },
      () => undefined,
    );
  }
}

/**
 * Returns the shared stream once it is open, or null while nothing is held
 * (no acquisition yet or the acquisition still pending). Never acquires.
 */
export function peekMicStream(): MicStreamLike | null {
  return cachedStream;
}
