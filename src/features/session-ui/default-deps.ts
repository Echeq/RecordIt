/**
 * Default dependency factory for the live-session screen.
 *
 * Native modules are imported lazily inside this function so Jest, Node and the
 * marketing pages never load them. Mock mode is fully deterministic.
 */

import type { AsrLanguage, RawSegment } from "@/features/asr";
import type { PcmChunk } from "@/features/recorder";
import type { LanguagePair } from "@/features/recordit/pairs";
import { pairSource, pairTarget } from "@/features/recordit/pairs";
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
  } | null,
  reason: string,
  source: AsrLanguage,
): TranscriptFeed {
  const listeners = new Set<(segment: RawSegment) => void>();
  const emit = (segment: RawSegment): void => {
    for (const listener of listeners) {
      listener(segment);
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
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
        onError: () => {
          // Adapter errors surface through the next status change; the feed
          // itself never throws from a callback.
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
  };
}

async function buildRealDeps(pair: LanguagePair): Promise<LiveSessionDeps> {
  const source = sourceCode(pair);
  const target = targetCode(pair);

  const [
    recorderFeature,
    asrFeature,
    translationFeature,
    sqlite,
    reactNative,
    fileSystem,
  ] = await Promise.all([
    import("@/features/recorder"),
    import("@/features/asr"),
    import("@/features/translation"),
    import("@/domain/sqlite"),
    import("react-native"),
    import("expo-file-system"),
  ]);

  const db = await sqlite.openAppDatabase();
  const repos = sqlite.createSqliteRepositories(db);
  const port = recorderFeature.createExpoAudioRecorderPort();

  const recordingsDirectory = new fileSystem.Directory(
    fileSystem.Paths.document,
    "recordings",
  );
  try {
    if (!recordingsDirectory.exists) {
      recordingsDirectory.create({ intermediates: true, idempotent: true });
    }
  } catch {
    // A read-only or unavailable document directory should surface when the
    // recorder tries to open its file, not while the screen is booting.
  }

  const selection = asrFeature.selectAsrForDevice(false);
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
    files: {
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
    },
    recordingsDir: recordingsDirectory.uri,
    platform: reactNative.Platform.OS === "android" ? "android" : "ios",
    targetLanguage: "en",
    asrEngine: selection.kind,
  });

  recorder.subscribe((event) => {
    if (event.type === "chunk") {
      transcript.push(event.chunk);
    }
  });

  const modeRef: { current: TranslationMode } = { current: "auto" };
  const baseUrl =
    process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:8787";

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
    asrLabel: selection.supported
      ? `${source.toUpperCase()} → ${target.toUpperCase()} on-device ASR (${selection.kind})`
      : `${source.toUpperCase()} → ${target.toUpperCase()} ASR unavailable`,
    online: () => true,
    setTranslationMode(mode) {
      modeRef.current = mode;
    },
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
