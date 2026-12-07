/**
 * iOS 18-25 adapter backed by `expo-speech-recognition`.
 *
 * Apple's on-device recognizer ends a session after roughly a minute, so this
 * adapter restarts it inside the 45-55 s window and carries the last finalized
 * text across the boundary. `stitchText` removes the duplicated tail a restarted
 * session often re-recognizes. No cloud fallback is requested.
 */

import { shouldRestart, stitchText } from "./finalization";
import type {
  AsrAdapter,
  AsrCapabilities,
  AsrStartOptions,
  RawSegment,
} from "./types";

interface SpeechResultSegment {
  readonly startTimeMillis: number;
  readonly endTimeMillis: number;
  readonly segment: string;
  readonly confidence: number;
}

interface SpeechResultEvent {
  readonly isFinal: boolean;
  readonly results: readonly {
    readonly transcript: string;
    readonly confidence: number;
    readonly segments?: readonly SpeechResultSegment[];
  }[];
}

interface SpeechErrorEvent {
  readonly error: string;
  readonly message: string;
}

interface SpeechSubscription {
  remove(): void;
}

/** Minimal private mirror of the `expo-speech-recognition` module surface. */
interface SpeechRecognitionModule {
  start(options: Record<string, unknown>): void;
  stop(): void;
  abort(): void;
  supportsOnDeviceRecognition?(): boolean;
  addListener(
    event: "result",
    listener: (event: SpeechResultEvent) => void,
  ): SpeechSubscription;
  addListener(
    event: "error",
    listener: (event: SpeechErrorEvent) => void,
  ): SpeechSubscription;
  addListener(event: "end", listener: () => void): SpeechSubscription;
}

interface SpeechModule {
  readonly ExpoSpeechRecognitionModule?: SpeechRecognitionModule;
  readonly default?: SpeechRecognitionModule;
}

const ESTIMATED_CHARS_PER_SECOND = 5;

function clampConfidence(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

async function loadSpeechModule(): Promise<SpeechRecognitionModule> {
  const module = (await import("expo-speech-recognition")) as unknown as SpeechModule;
  const speech = module.ExpoSpeechRecognitionModule ?? module.default;
  if (!speech) {
    throw new Error(
      "expo-speech-recognition does not export ExpoSpeechRecognitionModule",
    );
  }
  return speech;
}

/** Create the iOS 18-25 adapter with 45-55 s session restarts. */
export function createIosLegacyAdapter(): AsrAdapter {
  let speech: SpeechRecognitionModule | null = null;
  let options: AsrStartOptions | null = null;
  let subscriptions: SpeechSubscription[] = [];
  let running = false;
  let pendingRestart = false;
  let segmentStartedAt = 0;
  /** Global timeline offset accumulated across restarted recognizer sessions. */
  let committedMs = 0;
  /** Last final text carried into a restarted session. */
  let carryText = "";
  let lastFinalText = "";
  /** Global end of the most recent final, used as the restart boundary. */
  let lastFinalEnd = 0;

  const detach = (): void => {
    for (const subscription of subscriptions) {
      subscription.remove();
    }
    subscriptions = [];
  };

  const startSegment = (): void => {
    if (!speech || !running) return;
    segmentStartedAt = Date.now();
    const language = options?.language ?? "zh";
    const onDevice =
      typeof speech.supportsOnDeviceRecognition === "function"
        ? speech.supportsOnDeviceRecognition()
        : true;
    try {
      speech.start({
        lang: language === "en" ? "en-US" : "zh-CN",
        continuous: true,
        interimResults: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: onDevice,
      });
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(String(error));
      options?.onError(reason);
    }
  };

  const requestRestart = (): void => {
    if (!speech || !running || pendingRestart) return;
    pendingRestart = true;
    carryText = lastFinalText;
    if (speech) speech.stop();
  };

  const handleResult = (event: SpeechResultEvent): void => {
    if (!options || !running) return;
    const result = event.results[0];
    if (!result) return;
    const text = result.transcript.trim();
    if (!text) return;

    const elapsedMs = Math.max(0, Date.now() - segmentStartedAt);
    const segmentList = result.segments ?? [];
    const first = segmentList[0];
    const last = segmentList[segmentList.length - 1];
    const estimatedDuration = Math.max(
      500,
      (text.length / ESTIMATED_CHARS_PER_SECOND) * 1000,
    );
    const localStart = first
      ? first.startTimeMillis
      : Math.max(0, elapsedMs - estimatedDuration);
    const localEnd = last
      ? Math.max(localStart + 1, last.endTimeMillis)
      : Math.max(localStart + 1, elapsedMs);

    const startMs = committedMs + localStart;
    const endMs = Math.max(startMs + 1, committedMs + localEnd);

    if (!event.isFinal) {
      options.onPartial({
        startMs,
        endMs,
        text,
        confidence: clampConfidence(result.confidence),
        isFinal: false,
      });
      return;
    }

    const stitched = carryText ? stitchText(carryText, text) : text;
    carryText = "";
    lastFinalEnd = endMs;
    if (!stitched.trim()) {
      maybeRestart(elapsedMs);
      return;
    }
    lastFinalText = stitched;
    const raw: RawSegment = {
      startMs,
      endMs,
      text: stitched,
      confidence: clampConfidence(result.confidence),
      isFinal: true,
    };
    options.onFinal(raw);
    maybeRestart(elapsedMs);
  };

  const maybeRestart = (elapsedMs: number): void => {
    if (!shouldRestart(elapsedMs)) return;
    committedMs = lastFinalEnd;
    requestRestart();
  };

  const handleError = (event: SpeechErrorEvent): void => {
    options?.onError(
      new Error(event.message || `Speech recognition error: ${event.error}`),
    );
  };

  const handleEnd = (): void => {
    if (!running) return;
    if (pendingRestart) {
      pendingRestart = false;
      startSegment();
      return;
    }
    // An unexpected end while the caller still wants audio: start a new segment.
    startSegment();
  };

  const adapter: AsrAdapter = {
    name: "ios-legacy-expo-speech-recognition",
    source: "on_device",
    capabilities(): AsrCapabilities {
      return {
        interim: true,
        continuous: true,
        onDevice: true,
        language: "zh",
      };
    },
    async start(startOptions: AsrStartOptions): Promise<void> {
      options = startOptions;
      running = true;
      pendingRestart = false;
      committedMs = 0;
      carryText = "";
      lastFinalText = "";
      lastFinalEnd = 0;
      try {
        speech = await loadSpeechModule();
        detach();
        subscriptions = [
          speech.addListener("result", handleResult),
          speech.addListener("error", handleError),
          speech.addListener("end", handleEnd),
        ];
        startSegment();
      } catch (error) {
        const reason = error instanceof Error ? error : new Error(String(error));
        options?.onError(reason);
        throw reason;
      }
    },
    push(): void {
      // expo-speech-recognition reads the microphone itself; PCM is unused.
    },
    async stop(): Promise<void> {
      running = false;
      pendingRestart = false;
      speech?.stop();
    },
    dispose(): void {
      running = false;
      pendingRestart = false;
      options = null;
      detach();
      speech?.abort();
      speech = null;
    },
  };

  return adapter;
}
