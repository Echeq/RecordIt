/**
 * Browser SpeechRecognition adapter.
 *
 * Chrome-family browsers expose `SpeechRecognition` (or the prefixed
 * `webkitSpeechRecognition`) which streams live transcripts without needing
 * the PCM chunks produced by the recorder. The adapter is written against
 * small local interfaces because the DOM typings do not always declare the
 * API, and every access is guarded so Node/Jest never touches `window`.
 */

import type {
  AsrAdapter,
  AsrStartOptions,
  RawSegment,
} from "./types";

const INITIAL_RESTART_MS = 250;
const MAX_RESTART_MS = 5000;

interface SpeechAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechAlternativeLike;
}

interface SpeechResultsLike {
  readonly length: number;
  [index: number]: SpeechResultLike;
}

interface SpeechResultEventLike {
  readonly resultIndex: number;
  readonly results: SpeechResultsLike;
}

interface SpeechErrorEventLike {
  readonly error?: string;
  readonly message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionConstructorLike {
  new (): SpeechRecognitionLike;
}

interface WindowLike {
  SpeechRecognition?: SpeechRecognitionConstructorLike;
  webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
}

function browserWindow(): WindowLike | null {
  const scope = globalThis as unknown as { window?: WindowLike };
  return scope.window ?? null;
}

function recognitionConstructor(): SpeechRecognitionConstructorLike | null {
  const win = browserWindow();
  if (win === null) {
    return null;
  }
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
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

/** Whether this browser exposes the SpeechRecognition API. */
export function webSpeechSupported(): boolean {
  return recognitionConstructor() !== null;
}

function confidenceOf(alternative: SpeechAlternativeLike): number {
  const value = alternative.confidence;
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

/**
 * Turns a browser speech error into an actionable message.
 *
 * Chrome and Edge report short codes like `network` or `not-allowed`; an empty
 * transcript lane is otherwise unexplained. Unknown codes keep the browser's
 * own detail so nothing is lost.
 */
function describeSpeechError(event: SpeechErrorEventLike): string {
  const code = event.error?.trim();
  const detail = event.message?.trim();

  switch (code) {
    case "not-allowed":
      return "Speech recognition failed (not-allowed): microphone access is blocked. Allow microphone access in the browser site settings.";
    case "service-not-allowed":
      return "Speech recognition failed (service-not-allowed): this browser's speech service is unavailable. Use Chrome/Edge or a native build.";
    case "network":
      return "Speech recognition failed (network): the browser's speech service is unreachable. Use Chrome/Edge or a native build.";
    case "audio-capture":
      return "Speech recognition failed (audio-capture): no microphone was found. Connect a microphone and try again.";
    case "no-speech":
      return "Speech recognition failed (no-speech): no speech was heard. Check the microphone and try again.";
    case "aborted":
      return "Speech recognition was aborted before it could start. Try again.";
    case "language-not-supported":
      return "Speech recognition failed (language-not-supported): this language is not available. Use Chrome/Edge or a native build.";
    default:
      if (detail !== undefined && detail !== "") {
        return `Speech recognition failed${
          code !== undefined && code !== "" ? ` (${code})` : ""
        }: ${detail}`;
      }
      return `Speech recognition failed${
        code !== undefined && code !== "" ? ` (${code})` : ""
      }: unknown error`;
  }
}

/** Creates the browser speech adapter. `push()` is a no-op by design. */
export function createWebSpeechAdapter(): AsrAdapter {
  let recognition: SpeechRecognitionLike | null = null;
  let active = false;
  let paused = false;
  let callbacks: AsrStartOptions | null = null;
  let sessionStartMs = 0;
  let lastEndMs = 0;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let restartDelayMs = INITIAL_RESTART_MS;

  function clearRestartTimer(): void {
    if (restartTimer !== null) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
  }

  function reportUnsupported(): void {
    active = false;
    callbacks?.onError(
      new Error("SpeechRecognition is not available in this browser."),
    );
  }

  function scheduleRestart(): void {
    if (!active || restartTimer !== null) {
      return;
    }
    const delay = restartDelayMs;
    restartDelayMs = Math.min(MAX_RESTART_MS, restartDelayMs * 2);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!active) {
        return;
      }
      const constructor = recognitionConstructor();
      if (constructor === null) {
        reportUnsupported();
        return;
      }
      openRecognition(constructor);
    }, delay);
  }

  function handleResult(event: SpeechResultEventLike): void {
    if (!active || paused || callbacks === null) {
      return;
    }
    restartDelayMs = INITIAL_RESTART_MS;

    const firstIndex = Math.max(0, event.resultIndex);
    for (let index = firstIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      if (result === undefined) {
        continue;
      }
      const alternative = result[0];
      if (alternative === undefined) {
        continue;
      }
      const text = alternative.transcript.trim();
      if (text === "") {
        continue;
      }

      const endMs = Math.max(lastEndMs, Math.round(nowMs() - sessionStartMs));
      const segment: RawSegment = {
        startMs: lastEndMs,
        endMs,
        text,
        confidence: confidenceOf(alternative),
        isFinal: result.isFinal,
      };
      lastEndMs = endMs;

      if (result.isFinal) {
        callbacks.onFinal(segment);
      } else {
        callbacks.onPartial(segment);
      }
    }
  }

  function handleError(event: SpeechErrorEventLike): void {
    // Stopping the recognizer for a pause can surface an `aborted` error;
    // while paused nothing is transcribed, so no error is reported either.
    if (!active || paused || callbacks === null) {
      return;
    }
    callbacks.onError(new Error(describeSpeechError(event)));
  }

  function openRecognition(
    constructor: SpeechRecognitionConstructorLike,
  ): void {
    const next = new constructor();
    next.lang = callbacks?.language === "en" ? "en-US" : "zh-CN";
    next.continuous = true;
    next.interimResults = true;
    next.maxAlternatives = 1;
    next.onresult = handleResult;
    next.onerror = handleError;
    next.onend = () => {
      recognition = null;
      if (active && !paused) {
        scheduleRestart();
      }
    };

    recognition = next;
    try {
      next.start();
    } catch (error) {
      active = false;
      callbacks?.onError(
        error instanceof Error
          ? error
          : new Error("Speech recognition could not start."),
      );
    }
  }

  function stopRecognition(): void {
    active = false;
    paused = false;
    clearRestartTimer();
    const current = recognition;
    recognition = null;
    callbacks = null;
    if (current !== null) {
      try {
        current.stop();
      } catch {
        // Stopping an already-stopped recognizer must stay idempotent.
      }
    }
  }

  return {
    name: "web-speech",
    source: "on_device",
    capabilities() {
      return {
        interim: true,
        continuous: true,
        onDevice: false,
        language: "zh",
        languages: ["zh", "en"],
      };
    },
    async start(options) {
      callbacks = options;
      active = true;
      paused = false;
      sessionStartMs = nowMs();
      lastEndMs = 0;
      restartDelayMs = INITIAL_RESTART_MS;

      const constructor = recognitionConstructor();
      if (constructor === null) {
        reportUnsupported();
        return;
      }
      openRecognition(constructor);
    },
    push() {
      // Browser recognition listens to the microphone itself; PCM is ignored.
    },
    pause() {
      if (!active || paused) {
        return;
      }
      paused = true;
      clearRestartTimer();
      const current = recognition;
      recognition = null;
      if (current !== null) {
        try {
          current.stop();
        } catch {
          // Stopping an already-stopped recognizer must stay idempotent.
        }
      }
    },
    resume() {
      if (!active || !paused) {
        return;
      }
      paused = false;
      const constructor = recognitionConstructor();
      if (constructor === null) {
        reportUnsupported();
        return;
      }
      openRecognition(constructor);
    },
    async stop() {
      stopRecognition();
    },
    dispose() {
      stopRecognition();
    },
  };
}
