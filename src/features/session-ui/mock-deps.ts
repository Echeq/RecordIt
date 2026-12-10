/**
 * Deterministic live-session dependencies for demo mode and tests.
 *
 * The recorder is the real service driven by a fake hardware port, so consent
 * gating, state transitions and elapsed-time math are identical to production.
 * ASR and translation are scripted and never touch native code.
 */

import { createMemoryRepositories } from "@/domain/memory";
import type { Segment } from "@/domain/types";
import type { RawSegment } from "@/features/asr";
import { createRecorderService } from "@/features/recorder/service";
import type { PcmChunk, RecorderPort } from "@/features/recorder/types";
import type { LanguagePair } from "@/features/recordit/pairs";
import { pairSource, pairTarget } from "@/features/recordit/pairs";
import { MemoryChunkStore } from "@/features/study-pack";
import { createLanguageState } from "@/features/translation";
import type {
  TargetLang,
  TranslationResult,
  TranslationStatus,
} from "@/features/translation";

import { createStudyPackPort } from "./study-pack-port";
import type { LiveSessionDeps, TranscriptFeed } from "./ports";

function sourceCode(pair: LanguagePair): "zh" | "en" {
  return pairSource(pair) === "English" ? "en" : "zh";
}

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

interface ScriptEntry {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly confidence: number;
}

const SCRIPT: readonly ScriptEntry[] = [
  { startMs: 0, endMs: 900, text: "今天我们讲线性代数。", confidence: 0.94 },
  { startMs: 900, endMs: 2400, text: "第一步是矩阵的秩。", confidence: 0.91 },
  { startMs: 2400, endMs: 4100, text: "请记住这个定义。", confidence: 0.93 },
  { startMs: 4100, endMs: 5800, text: "下课前我们会做一道练习。", confidence: 0.9 },
];

function createFakePort(): RecorderPort {
  let timer: ReturnType<typeof setInterval> | null = null;
  let positionMs = 0;
  const chunkCallbacks = new Set<(chunk: PcmChunk) => void>();
  const levelCallbacks = new Set<(level: number) => void>();
  const fileCallbacks = new Set<(filePath: string) => void>();
  let currentFile = "file:///mock-recordings/mock.wav";
  let part = 1;

  const emitFile = (): void => {
    for (const callback of fileCallbacks) {
      callback(currentFile);
    }
  };

  const clearTimer = (): void => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const startTimer = (): void => {
    clearTimer();
    timer = setInterval(() => {
      positionMs += 100;
      const chunk: PcmChunk = {
        data: new Uint8Array(0),
        startMs: positionMs,
        sampleRate: 16000,
        channels: 1,
      };
      for (const callback of chunkCallbacks) {
        callback(chunk);
      }
      for (const callback of levelCallbacks) {
        callback(0.45);
      }
    }, 100);
  };

  return {
    async requestPermission() {
      return true;
    },
    async startRecording(options) {
      positionMs = 0;
      part = 1;
      currentFile = options.filePath;
      startTimer();
      emitFile();
    },
    async pause() {
      clearTimer();
    },
    async resume() {
      part += 1;
      currentFile = currentFile.replace(/-part\d+\.wav$/i, "");
      currentFile = `${currentFile.replace(/\.wav$/i, "")}-part${part}.wav`;
      startTimer();
      emitFile();
    },
    async stop() {
      clearTimer();
    },
    onPcmChunk(callback) {
      chunkCallbacks.add(callback);
      return () => {
        chunkCallbacks.delete(callback);
      };
    },
    onLevel(callback) {
      levelCallbacks.add(callback);
      return () => {
        levelCallbacks.delete(callback);
      };
    },
    onRecordingFileChanged(callback) {
      fileCallbacks.add(callback);
      return () => {
        fileCallbacks.delete(callback);
      };
    },
    async dispose() {
      clearTimer();
      chunkCallbacks.clear();
      levelCallbacks.clear();
      fileCallbacks.clear();
    },
  };
}

function createMockTranscript(): TranscriptFeed {
  const listeners = new Set<(segment: RawSegment) => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const clearTimers = (): void => {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    timers.clear();
  };

  const emit = (segment: RawSegment): void => {
    for (const listener of listeners) {
      listener(segment);
    }
  };

  const toRaw = (entry: ScriptEntry, isFinal: boolean): RawSegment => ({
    startMs: entry.startMs,
    endMs: entry.endMs,
    text: entry.text,
    confidence: entry.confidence,
    isFinal,
  });

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeError() {
      // The scripted mock ASR never fails.
      return () => undefined;
    },
    async start() {
      clearTimers();
      for (const entry of SCRIPT) {
        timers.add(
          setTimeout(() => emit(toRaw(entry, false)), Math.max(0, entry.endMs - 300)),
        );
        timers.add(setTimeout(() => emit(toRaw(entry, true)), entry.endMs));
      }
    },
    async stop() {
      clearTimers();
    },
    push() {
      // The script advances on its own timers; audio chunks are ignored.
    },
    pause() {
      // The scripted mock ASR has nothing real to suspend.
    },
    resume() {
      // The scripted mock ASR keeps running across a pause.
    },
  };
}

/** Builds a fully deterministic dependency set for demo mode and tests. */
export function createMockLiveDeps(
  pair: LanguagePair = "zh-es",
): LiveSessionDeps {
  const source = sourceCode(pair);
  const target = targetCode(pair);
  const repos = createMemoryRepositories();
  const now = (): number => Date.now();
  const sessionId = `mock-${now().toString(36)}`;

  let journal: string | null = null;
  let status: TranslationStatus = "on_device";
  let lastError: string | null = null;
  const statusListeners = new Set<(next: TranslationStatus) => void>();
  const errorListeners = new Set<(message: string | null) => void>();

  const recorder = createRecorderService({
    port: createFakePort(),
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
      async exists() {
        return false;
      },
      async delete() {
        return undefined;
      },
    },
    now,
    recordingsDir: "file:///mock-recordings",
    platform: "ios",
    targetLanguage: target,
    asrEngine: "mock",
  });

  const translator = {
    async translateSegment(
      segment: Segment,
      lang: TargetLang,
    ): Promise<TranslationResult> {
      const prefix =
        lang === "es" ? "[ES]" : lang === "zh" ? "[ZH]" : "[EN]";
      const text = `${prefix} ${segment.zh}`;
      const createdAt = now();
      await repos.translations.upsertTranslation({
        id: `${segment.id}:${lang}`,
        segmentId: segment.id,
        lang,
        text,
        lane: "mock",
        confidence: 1,
        createdAt,
      });
      status = "on_device";
      for (const listener of statusListeners) {
        listener(status);
      }
      lastError = null;
      for (const listener of errorListeners) {
        listener(lastError);
      }
      return {
        segmentId: segment.id,
        lang,
        text,
        lane: "mock",
        confidence: 1,
        createdAt,
      };
    },
    getStatus(): TranslationStatus {
      return status;
    },
    subscribe(listener: (next: TranslationStatus) => void) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    getLastError(): string | null {
      return lastError;
    },
    subscribeError(listener: (message: string | null) => void) {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
  };

  return {
    recorder,
    transcript: createMockTranscript(),
    translator,
    language: createLanguageState(target),
    consent: {
      async grant({ sessionId: target, scopes, granted, at }) {
        await repos.consents.createConsent({
          id: `${target}:${at}`,
          sessionId: target,
          scopes,
          granted,
          at,
          policyVersion: "2026-01",
        });
      },
    },
    now,
    sessionId,
    asrLabel: `${source.toUpperCase()} → ${target.toUpperCase()} on-device ASR`,
    online: () => true,
    segmentStore: repos.segments,
    studyPack: createStudyPackPort({
      repos,
      translationMode: () => "on_device_only",
      baseUrl: "",
      chunkStore: new MemoryChunkStore(),
      sourceLanguage: source,
    }),
  };
}
