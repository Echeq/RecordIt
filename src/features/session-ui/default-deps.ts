import {teachingModeForSession} from "@/features/study-pack/preferences";
/**
 * Default dependency factory for the live-session screen.
 *
 * Native modules are imported lazily inside this function so Jest, Node and the
 * marketing pages never load them. Mock mode is fully deterministic.
 */

import type { Repositories } from "@/domain/repositories";
import type { Platform } from "@/domain/types";
import type { AsrLanguage, AsrSelection, RawSegment } from "@/features/asr";
import type {
  PcmChunk,
  RecorderFilePort,
  RecorderPort,
} from "@/features/recorder";
import {
  apiBaseUrl,
  fetchSettingsStatus,
  loadAiSettings,
  loadLocalModelChoice,
  QWEN_ASR_REALTIME_MODEL,
  syncAiSettingsToProxy,
  vendoredModelId,
  type LocalModelChoice,
} from "@/features/recordit/ai-settings";
import type { LanguagePair } from "@/features/recordit/pairs";
import { pairSource, pairTarget } from "@/features/recordit/pairs";
import {
  loadSettings,
  type AsrPipelineMode,
  type TranslationPipelineMode,
} from "@/features/recordit/settings";
import {
  acquireMicStream,
  releaseMicStream,
} from "@/features/recorder/mic-stream";
import type { TargetLang, TranslationMode } from "@/features/translation";

import { getBrowserRepositories } from "./browser-repositories";
import { createMockLiveDeps } from "./mock-deps";
import type { LiveSessionDeps, TranscriptFeed } from "./ports";
import { createStudyPackPort } from "./study-pack-port";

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

/** Web server-ASR buffer for the realtime model: shorter rows, same finals. */
export const REALTIME_ASR_SEGMENT_MS = 2_000;
export const DEFAULT_SERVER_ASR_SEGMENT_MS = 5_000;
export function webServerAsrSegmentMs(transcribeModel: string): number {
  return transcribeModel === QWEN_ASR_REALTIME_MODEL
    ? REALTIME_ASR_SEGMENT_MS
    : DEFAULT_SERVER_ASR_SEGMENT_MS;
}

/**
 * Picks the web transcription backend from the ASR pipeline choice.
 *
 * An explicit `EXPO_PUBLIC_WEB_ASR` value of `"browser"`, `"server"` or
 * `"whisper"` wins. Otherwise `local` uses the in-browser Whisper adapter
 * (Transformers.js, no API key) and `api` uses the companion proxy's
 * `/v1/transcribe` endpoint. The API path is experimental: only OpenAI has
 * been tested; PPIO, DeepSeek and generic OpenAI-compatible providers are
 * unverified. The provider is kept in the signature so callers and older
 * probes keep working, but the explicit ASR choice now decides. Kept pure so
 * the mapping is unit-testable.
 */
export function selectWebAsrMode(
  asrMode: AsrPipelineMode,
  _provider: AiProviderKind,
  envOverride: string | undefined,
): WebAsrMode {
  const override = envOverride?.trim().toLowerCase();
  if (
    override === "browser" ||
    override === "server" ||
    override === "whisper"
  ) {
    return override;
  }
  return asrMode === "api" ? "server" : "whisper";
}

/**
 * Maps the translation pipeline choice onto the coordinator mode.
 *
 * `api` always asks for the cloud engine. `local` requests `on_device_only` on
 * every platform; on web the translator then reports its degraded status
 * because ML Kit is native-only, which the Settings copy tells the user to fix
 * by switching Translation to API.
 */
export function selectTranslationMode(
  translationMode: TranslationPipelineMode,
): TranslationMode {
  return translationMode === "api" ? "cloud" : "on_device_only";
}

/**
 * Reason shown when an API ASR choice meets a native build.
 *
 * Cloud transcription is a web-only path (the browser records short segments
 * and posts them to the proxy). Native builds always keep the on-device ASR
 * engine and surface this explicit fallback instead of silently dropping to
 * local.
 */
export function nativeAsrFallbackReason(
  asrMode: AsrPipelineMode,
): string | undefined {
  return asrMode === "api"
    ? "Cloud transcription is web-only; this native build falls back to on-device ASR."
    : undefined;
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
    preload?(
      onProgress?: (percent: number, file?: string) => void,
    ): Promise<void>;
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
  const settings = await loadSettings({ isWeb });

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

  // The proxy status is read once so the consent gate can default the
  // cloud-translation checkbox only when the API translation pipeline really
  // has a configured provider. An unreachable proxy leaves the defaults
  // untouched; the ASR pipeline choice is independent of the provider kind.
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
  let platform: Platform;

  if (isWeb) {
    // The browser shares one repository set for the whole page. It is
    // persisted in IndexedDB, so saved sessions survive a page reload.
    repos = await getBrowserRepositories();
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

  // Web reaches the companion proxy on the same origin in the container and on
  // the development proxy origin on the development server. On native the
  // proxy lives on localhost or an explicit API base URL.
  const baseUrl = isWeb
    ? apiBaseUrl()
    : (process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:8787");

  // The two pipeline choices are independent. On web, local ASR uses the
  // in-browser Whisper adapter (no API key; audio never leaves the device)
  // and API ASR posts short segments to the companion proxy. The API path is
  // experimental: only OpenAI has been tested. `EXPO_PUBLIC_WEB_ASR` can
  // still pin any backend explicitly.
  const webAsrMode = selectWebAsrMode(
    settings.asrMode,
    aiProvider,
    process.env.EXPO_PUBLIC_WEB_ASR,
  );
  const nativeFallbackReason = nativeAsrFallbackReason(settings.asrMode);

  // Local ASR can still pair with API translation: flag that in the label so
  // users know transcript text goes through the API while the audio does not.
  const localWhisperLabel =
    isWeb && settings.translationMode === "api"
      ? "Local Whisper (on-device) (translation via API)"
      : "Local Whisper (on-device)";

  // Native builds have no browser MediaRecorder, so API ASR is web-only:
  // keep the on-device engine and carry an explicit fallback reason.
  const resolveNativeSelection = (): AsrSelection => {
    const fallback = asrFeature.selectAsrForDevice(false);
    return nativeFallbackReason !== undefined
      ? { ...fallback, reason: `${fallback.reason} ${nativeFallbackReason}` }
      : fallback;
  };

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
            adapter: asrFeature.createWebServerAsrAdapter({
              baseUrl,
              segmentMs: webServerAsrSegmentMs(
                loadAiSettings().transcribeModel,
              ),
            }),
            reason:
              "Web records short segments and transcribes them through the companion proxy (Qwen3-ASR over the proxy; experimental).",
          }
    : resolveNativeSelection();
  const transcript = createTranscriptFeed(
    selection.adapter,
    selection.reason,
    source,
  );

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
    platform,
    targetLanguage: target,
    sourceLanguage: source,
    studyPackLanguage: target === "zh" ? "zh" : "en",
    asrEngine: selection.kind,
  });

  recorder.subscribe((event) => {
    if (event.type === "chunk") {
      transcript.push(event.chunk);
    }
  });

  // Translation is independent of ASR: API always asks for the cloud engine;
  // local requests on-device only on every platform. On web ML Kit is absent,
  // so the coordinator surfaces its degraded status and Settings tells the user
  // to switch Translation to API.
  const mode: TranslationMode = selectTranslationMode(settings.translationMode);
  const modeRef: { current: TranslationMode } = { current: mode };

  const translator = translationFeature.createTranslationCoordinator({
    mlkit: translationFeature.createMlKitEngine(),
    cloud: translationFeature.createCloudEngine({ baseUrl }),
    mock: translationFeature.createMockEngine(),
    repo: repos.translations,
    consentProvider: {
      async hasConsent(scope, sessionId) {
        const consent = await repos.consents.getConsentBySession(sessionId);
        return (
          consent !== null && consent.granted && consent.scopes.includes(scope)
        );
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
          : "Web server transcription (API, experimental)"
      : selection.supported
        ? `${source.toUpperCase()} → ${target.toUpperCase()} on-device ASR (${selection.kind})${nativeFallbackReason !== undefined ? " · cloud ASR is web-only" : ""}`
        : `${source.toUpperCase()} → ${target.toUpperCase()} ASR unavailable`,
    online: () => true,
    setTranslationMode(mode) {
      modeRef.current = mode;
    },
    preloadEngine: createPreloadEngine(transcript, isWeb),
    releaseMic: isWeb ? releaseMicStream : undefined,
    cloudTranscription: settings.asrMode === "api",
    cloudConfigured:
      settings.translationMode === "api" &&
      (isWeb ? settingsStatus.configured : true),
    translationApiMode: settings.translationMode === "api" && source !== target,
    cloudSummaryDefault: true,
    segmentStore: repos.segments,
    studyPack: createStudyPackPort({
      repos,
      teachingMode: (sessionId) => teachingModeForSession(repos,sessionId),
      baseUrl,
    }),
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
