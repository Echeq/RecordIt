/**
 * Default dependency factory for the live-session screen.
 *
 * Native modules are imported lazily inside this function so Jest, Node and the
 * marketing pages never load them. Mock mode is fully deterministic.
 */

import type { Repositories } from "@/domain/repositories";
import type { AsrLanguage, AsrSelection, RawSegment } from "@/features/asr";
import type {
  PcmChunk,
  RecorderFilePort,
  RecorderPort,
} from "@/features/recorder";
import {
  fetchSettingsStatus,
  loadLocalModelChoice,
  syncAiSettingsToProxy,
  vendoredModelId,
  type LocalModelChoice,
} from "@/features/recordit/ai-settings";
import type { LanguagePair } from "@/features/recordit/pairs";
import { pairSource, pairTarget } from "@/features/recordit/pairs";
import {
  loadSettings,
  type ProcessingMode,
} from "@/features/recordit/settings";
import {
  acquireMicStream,
  releaseMicStream,
} from "@/features/recorder/mic-stream";
import type { TargetLang, TranslationMode } from "@/features/translation";

import { createMockLiveDeps } from "./mock-deps";
import type { LiveSessionDeps, TranscriptFeed } from "./ports";

const TODO_HARDWARE_NOTE =
  "Native recorder, ASR and translation are imported lazily here.";

const cached = new Map<string, Promise<LiveSessionDeps>>();

function isMockMode(): boolean {
  return process.env.EXPO_PUBLIC_MOCK_MODE === "true";
}

/** Source language code for a pair, e.g. "zh" for "Chinese". */
function sourceCode(pair: LanguagePair): AsrLanguage {
  return pairSource(pair) === "English" ? "en" : "zh";
}

/** Target language code for a pair, e.g. "es" for "Spanish". */
function targetCode(pair: LanguagePair): TargetLang {
  const target = pairTarget(pair);
  if (target === "Spanish") {
    return "es";
  }
  if (target === "Chinese") {
    return "zh";
  }
  return "en";
}

/** Web ASR backends: local in-browser Whisper, browser SpeechRecognition or the proxy Whisper path. */
export type WebAsrMode = "browser" | "server" | "whisper";

/**
 * Provider kinds accepted by the proxy's runtime settings. `"generic"`
 * (e.g. DeepSeek) serves chat only, so server-side ASR is unavailable.
 */
export type AiProviderKind = "openai" | "generic";

/** Normalizes a status string from `GET /v1/settings` to a provider kind. */
export function parseAiProvider(value: string | undefined): AiProviderKind {
  return value?.trim().toLowerCase() === "generic" ? "generic" : "openai";
}

/** Options built for the in-browser Whisper adapter from a device preference. */
export interface WebWhisperAdapterOptions {
  /** Vendored Transformers.js model id for the chosen local model size. */
  readonly modelId: string;
  /** Length of one transcribed buffer in ms. */
  readonly segmentMs: number;
}

/**
 * Maps the stored local-model choice onto the web Whisper adapter options.
 *
 * The model size is a device-only preference: `loadLocalModelChoice()` reads
 * it from this device and the resulting `modelId` is passed explicitly so the
 * adapter never has to guess. Kept pure so the modelId wiring is
 * unit-testable.
 */
export function webWhisperOptions(
  choice: LocalModelChoice,
  segmentMs = 5_000,
): WebWhisperAdapterOptions {
  return { modelId: vendoredModelId(choice), segmentMs };
}

/**
 * Picks the web transcription backend.
 *
 * An explicit `EXPO_PUBLIC_WEB_ASR` value of `"browser"`, `"server"` or
 * `"whisper"` wins. Otherwise the user's processing mode and the configured
 * provider decide: On-device always uses the in-browser Whisper adapter
 * (Transformers.js, no API key), Cloud AI uses the proxy Whisper endpoint
 * only when the provider is OpenAI — a generic OpenAI-compatible provider
 * (e.g. DeepSeek) has no audio endpoint, so cloud mode keeps local Whisper
 * while translation still goes through the API. Kept pure so the mapping is
 * unit-testable.
 */
export function selectWebAsrMode(
  mode: ProcessingMode,
  provider: AiProviderKind,
  envOverride: string | undefined,
): WebAsrMode {
  const override = envOverride?.trim().toLowerCase();
  if (override === "browser" || override === "server" || override === "whisper") {
    return override;
  }
  if (mode === "cloud") {
    return provider === "openai" ? "server" : "whisper";
  }
  return "whisper";
}

function createTranscriptFeed(
  adapter: {
    start(options: {
      sessionId: string;
      language?: AsrLanguage;
      onPartial: (segment: RawSegment) => void;
      onFinal: (segment: RawSegment) => void;
      onError: (error: Error) => void;
    }): Promise<void>;
    push(chunk: PcmChunk): Promise<void> | void;
    stop(): Promise<void>;
    pause?(): void;
    resume?(): void;
    preload?(onProgress?: (percent: number, file?: string) => void): Promise<void>;
    warmup?(): Promise<void>;
  } | null,
  reason: string,
  source: AsrLanguage,
): TranscriptFeed {
  const listeners = new Set<(segment: RawSegment) => void>();
  const errorListeners = new Set<(error: Error) => void>();
  const emit = (segment: RawSegment): void => {
    for (const listener of listeners) {
      listener(segment);
    }
  };
  const emitError = (error: Error): void => {
    for (const listener of errorListeners) {
      listener(error);
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeError(listener) {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
    async start(sessionId) {
      if (adapter === null) {
        throw new Error(reason);
      }
      await adapter.start({
        sessionId,
        language: source,
        onPartial: emit,
        onFinal: emit,
        onError: (error) => {
          // Runtime ASR failures (permission, network, unsupported) reach the
          // screen through subscribeError; the feed never throws from a
          // callback.
          emitError(error);
        },
      });
    },
    async stop() {
      await adapter?.stop();
    },
    push(chunk) {
      if (adapter !== null) {
        void adapter.push(chunk);
      }
    },
    pause() {
      adapter?.pause?.();
    },
    resume() {
      adapter?.resume?.();
    },
    async preload(onProgress) {
      // Feeds whose adapter has no preload (web-speech, web-server, mock)
      // resolve immediately: there is nothing to prepare before start().
      await adapter?.preload?.(onProgress);
    },
    async warmup() {
      // Feeds whose adapter has no warmup simply resolve: nothing to prime.
      await adapter?.warmup?.();
    },
  };
}

/**
 * Builds the `LiveSessionDeps.preloadEngine` hook for one transcript feed.
 *
 * On web the pre-flight loading screen awaits this before showing consent:
 * the shared microphone stream is acquired first (the later recorder/Whisper
 * start reuses it instantly), then the Whisper engine and model preload, then
 * one silent warmup inference. Mic and preload failures propagate — the
 * loading screen must show them — but a warmup rejection is swallowed: the
 * engine is loaded either way and `start()` reports real errors. On native
 * the engines load inside their own `start()` implementations, so preloading
 * is an instant no-op and the mic is never touched.
 */
export function createPreloadEngine(
  transcript: TranscriptFeed,
  isWeb: boolean,
): (onProgress?: (percent: number, file?: string) => void) => Promise<void> {
  if (!isWeb) {
    return async () => undefined;
  }
  return async (onProgress) => {
    await acquireMicStream();
    await transcript.preload?.(onProgress);
    await transcript.warmup?.().catch(() => undefined);
  };
}

const EXPO_GO_MESSAGE =
  "Expo Go is not supported for native recording/ASR. Use EXPO_PUBLIC_MOCK_MODE=true for a UI-only demo in Expo Go, or install the development build (npx expo run:android, or npx eas-cli build --profile development --platform ios).";

/**
 * Rejects Expo Go before any native module is built.
 *
 * Expo Go ships a fixed set of native modules and has no expo-audio
 * `AudioStream`, so failing here produces an actionable message instead of a
 * generic recording-file error later.
 */
async function assertNotExpoGo(): Promise<void> {
  const imported = await import("expo-constants");
  const constants = imported.default;
  // expo-constants SDK 58 reports `executionEnvironment === "storeClient"` for
  // BOTH Expo Go and a development build built with expo-dev-client, so it
  // cannot tell them apart. `expoGoConfig` is only populated inside Expo Go,
  // and `appOwnership` is "expo" only there; using either (not storeClient)
  // rejects Expo Go without rejecting a development build.
  const isExpoGo =
    constants.expoGoConfig != null ||
    constants.appOwnership === imported.AppOwnership.Expo;
  if (isExpoGo) {
    throw new Error(EXPO_GO_MESSAGE);
  }
}

async function buildRealDeps(pair: LanguagePair): Promise<LiveSessionDeps> {
  const reactNative = await import("react-native");
  const isWeb = reactNative.Platform.OS === "web";

  // Expo Go only matters for the native recorder/ASR modules. Web runs in a
  // regular browser and never loads them.
  if (!isWeb) {
    await assertNotExpoGo();
  }

  const source = sourceCode(pair);
  const target = targetCode(pair);
  const settings = await loadSettings();

  // The proxy keeps the AI key in memory, so a restart (or a page reload
  // against a restarted proxy) clears it. Re-push a remembered key before the
  // translation and ASR adapters start making requests. Failures are ignored:
  // on-device processing and the stub provider still work without a key.
  if (isWeb) {
    try {
      await syncAiSettingsToProxy();
    } catch {
      // Settings sync must never block starting a session.
    }
  }

  // The provider decides whether Cloud AI may use server-side ASR: generic
  // OpenAI-compatible endpoints (e.g. DeepSeek) only serve chat, so cloud
  // mode keeps the local Whisper adapter while translation still uses the
  // API. An unreachable proxy leaves the OpenAI default untouched. The whole
  // status is hoisted: `configured` also drives the consent gate's default
  // cloud-translation state.
  let aiProvider: AiProviderKind = "openai";
  let settingsStatus: { readonly configured: boolean } = { configured: false };
  if (isWeb) {
    const statusResult = await fetchSettingsStatus();
    if (statusResult.kind === "ok") {
      aiProvider = parseAiProvider(statusResult.status.provider);
      settingsStatus = statusResult.status;
    }
  }

  const [recorderFeature, asrFeature, translationFeature] = await Promise.all([
    import("@/features/recorder"),
    import("@/features/asr"),
    import("@/features/translation"),
  ]);

  let repos: Repositories;
  let port: RecorderPort;
  let files: RecorderFilePort;
  let recordingsDir: string;
  let platform: "ios" | "android" | "web";

  if (isWeb) {
    // The browser has no SQLite/wa-sqlite story that survives COOP, and the
    // session only lives as long as the tab, so keep it in memory.
    const memory = await import("@/domain/memory");
    repos = memory.createMemoryRepositories();
    port = recorderFeature.createWebRecorderPort();
    recordingsDir = "web";
    platform = "web";

    files = {
      async exists(filePath) {
        return filePath.startsWith("blob:");
      },
      async delete(filePath) {
        if (!filePath.startsWith("blob:")) {
          return;
        }
        const browsers = globalThis as unknown as {
          URL?: { revokeObjectURL?: (value: string) => void };
        };
        try {
          browsers.URL?.revokeObjectURL?.(filePath);
        } catch {
          // Revoking an already-released URL must stay idempotent.
        }
      },
    };
  } else {
    // Imported only on native so Metro never evaluates expo-sqlite on web.
    const [sqlite, fileSystem] = await Promise.all([
      import("@/domain/sqlite"),
      import("expo-file-system"),
    ]);

    const db = await sqlite.openAppDatabase();
    repos = sqlite.createSqliteRepositories(db);
    port = recorderFeature.createExpoAudioRecorderPort();
    platform = reactNative.Platform.OS === "android" ? "android" : "ios";

    const recordingsDirectory = new fileSystem.Directory(
      fileSystem.Paths.document,
      "recordings",
    );
    const recordingsDirectoryError = (): Error =>
      new Error(
        `Could not create the recordings directory at ${recordingsDirectory.uri}`,
      );

    try {
      if (!recordingsDirectory.exists) {
        // `Directory.create` is synchronous in expo-file-system SDK 58.
        recordingsDirectory.create({ intermediates: true, idempotent: true });
      }
    } catch {
      throw recordingsDirectoryError();
    }
    if (!recordingsDirectory.exists) {
      throw recordingsDirectoryError();
    }
    recordingsDir = recordingsDirectory.uri;

    files = {
      async exists(filePath) {
        try {
          return new fileSystem.File(filePath).exists;
        } catch {
          return false;
        }
      },
      async delete(filePath) {
        try {
          const file = new fileSystem.File(filePath);
          if (file.exists) {
            file.delete();
          }
        } catch {
          // Deleting an already-missing or locked file must stay idempotent.
        }
      },
    };
  }

  // Web uses the same-origin companion proxy for both ASR and translation. On
  // native the proxy lives on localhost or an explicit API base URL.
  const baseUrl = isWeb
    ? ""
    : (process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:8787");

  // On web, On-device maps to the in-browser Whisper adapter (no API key; the
  // model downloads once and audio never leaves the device) and Cloud AI maps
  // to the proxy Whisper path — but only for the OpenAI provider. With a
  // generic provider, cloud mode keeps the local Whisper for ASR while
  // translation goes through the API. `EXPO_PUBLIC_WEB_ASR` can pin any
  // backend explicitly.
  const webAsrMode = selectWebAsrMode(
    settings.processingMode,
    aiProvider,
    process.env.EXPO_PUBLIC_WEB_ASR,
  );

  // Cloud mode can still end up on local Whisper (generic provider or an
  // explicit env override); flag it so users know translation goes through
  // the API while the audio never leaves the browser.
  const localWhisperLabel =
    isWeb && settings.processingMode === "cloud"
      ? "Local Whisper (on-device) (translation via API)"
      : "Local Whisper (on-device)";

  const selection: AsrSelection = isWeb
    ? webAsrMode === "whisper"
      ? {
          kind: "web",
          supported: true,
          source: "on_device",
          adapter: asrFeature.createWebWhisperAdapter(
            webWhisperOptions(await loadLocalModelChoice()),
          ),
          reason: "Local Whisper runs in your browser.",
        }
      : webAsrMode === "browser"
      ? {
          kind: "web",
          supported: true,
          source: "on_device",
          adapter: asrFeature.createWebSpeechAdapter(),
          reason: "Web uses the browser SpeechRecognition API.",
        }
      : {
          kind: "web",
          supported: true,
          source: "cloud",
          adapter: asrFeature.createWebServerAsrAdapter({ baseUrl }),
          reason:
            "Web records short segments and transcribes them through the companion proxy.",
        }
    : asrFeature.selectAsrForDevice(false);
  const transcript = createTranscriptFeed(selection.adapter, selection.reason, source);

  let journal: string | null = null;

  const recorder = recorderFeature.createRecorderService({
    port,
    journalStore: {
      async read() {
        return journal;
      },
      async write(raw) {
        journal = raw;
      },
      async remove() {
        journal = null;
      },
    },
    sessions: repos.sessions,
    consents: repos.consents,
    segments: repos.segments,
    files,
    recordingsDir,
    platform: platform as "ios" | "android",
    targetLanguage: "en",
    asrEngine: selection.kind,
  });

  recorder.subscribe((event) => {
    if (event.type === "chunk") {
      transcript.push(event.chunk);
    }
  });

  // A browser never has ML Kit; auto mode lets the policy fall back to the
  // companion proxy once cloud-translation consent is granted.
  const mode: TranslationMode =
    isWeb
      ? settings.processingMode === "cloud"
        ? "cloud"
        : "auto"
      : settings.processingMode === "cloud"
        ? "cloud"
        : "on_device_only";
  const modeRef: { current: TranslationMode } = { current: mode };

  const translator = translationFeature.createTranslationCoordinator({
    mlkit: translationFeature.createMlKitEngine(),
    cloud: translationFeature.createCloudEngine({ baseUrl }),
    mock: translationFeature.createMockEngine(),
    repo: repos.translations,
    consentProvider: {
      async hasConsent(scope, sessionId) {
        const consent = await repos.consents.getConsentBySession(sessionId);
        return consent !== null && consent.granted && consent.scopes.includes(scope);
      },
    },
    mode: () => modeRef.current,
    online: () => true,
    sourceLanguage: source,
  });

  return {
    recorder,
    transcript,
    translator,
    language: translationFeature.createLanguageState(target),
    consent: {
      async grant({ sessionId, scopes, granted, at }) {
        await repos.consents.createConsent({
          id: `${sessionId}:${at}`,
          sessionId,
          scopes,
          granted,
          at,
          policyVersion: "2026-01",
        });
      },
    },
    now: () => Date.now(),
    sessionId: `session-${Date.now().toString(36)}`,
    asrLabel: isWeb
      ? webAsrMode === "whisper"
        ? localWhisperLabel
        : webAsrMode === "browser"
        ? "Browser speech"
        : "Web server transcription (Whisper)"
      : selection.supported
        ? `${source.toUpperCase()} → ${target.toUpperCase()} on-device ASR (${selection.kind})`
        : `${source.toUpperCase()} → ${target.toUpperCase()} ASR unavailable`,
    online: () => true,
    setTranslationMode(mode) {
      modeRef.current = mode;
    },
    preloadEngine: createPreloadEngine(transcript, isWeb),
    releaseMic: isWeb ? releaseMicStream : undefined,
    cloudConfigured:
      settings.processingMode === "cloud" &&
      (isWeb ? settingsStatus.configured : true),
  };
}

/**
 * Loads the live-session dependencies once per pair per process.
 *
 * Set `EXPO_PUBLIC_MOCK_MODE=true` to run the deterministic demo pipeline.
 */
export function createLiveSessionDeps(
  pair: LanguagePair = "zh-es",
): Promise<LiveSessionDeps> {
  const cachedDeps = cached.get(pair);
  if (cachedDeps !== undefined) {
    return cachedDeps;
  }

  const pending = isMockMode()
    ? Promise.resolve(createMockLiveDeps(pair))
    : buildRealDeps(pair);
  const tracked = pending.catch((error: unknown) => {
    cached.delete(pair);
    throw error;
  });
  cached.set(pair, tracked);
  return tracked;
}

/** Exposed for screens/tests that need to know which pipeline is active. */
export function liveSessionMockMode(): boolean {
  return isMockMode();
}

/** Keeps the hardware wiring note visible to future implementers. */
export const LIVE_SESSION_WIRING_NOTE = TODO_HARDWARE_NOTE;
