/**
 * Deterministic demo replay.
 *
 * The replay drives the exact same feature modules as a live session, only
 * swapping hardware and network adapters for deterministic ones:
 *
 *   fixture -> mock ASR adapter -> ASR finalization -> translation coordinator
 *   (mock engine) -> memory repositories -> study pack job (local extractive
 *   provider by default) -> study-pack registry.
 *
 * A fixed injected clock keeps the whole output byte-identical across runs;
 * timers are only used when the caller asks for `speed` pacing.
 */

import {
  createMockAsrAdapter,
  finalizeSegments,
  type RawSegment,
} from "@/features/asr";
import {
  createMockEngine,
  createTranslationCoordinator,
  type TargetLang,
  type TranslationResult,
} from "@/features/translation";
import {
  CloudStudyPackProvider,
  LocalExtractiveProvider,
  runStudyPackJob,
  type ChunkStore,
  type StudyPackProvider,
} from "@/features/study-pack";
import { stubStudyPack } from "@/server/stub";
import type { StudyPackRequestBody } from "@/server/contracts";
import { createMemoryRepositories } from "@/domain/memory";
import type { LecturePackV1 } from "@/domain/lecturepack";
import type { Repositories } from "@/domain/repositories";
import type { Segment, Session } from "@/domain/types";

import {
  FIXTURE_DURATION_MS,
  FIXTURE_SESSION,
  LECTURE_FIXTURE,
} from "./fixtures/lecture";
import { setLatestStudyPack } from "../study-pack-ui/registry";

/** Phase reported while the replay runs. */
export type DemoReplayPhase = "asr" | "translation" | "pack";

/** One progress tick. `total` may be 0 until the phase starts. */
export interface DemoReplayProgress {
  readonly phase: DemoReplayPhase;
  readonly done: number;
  readonly total: number;
  readonly label: string;
}

/** Everything a finished replay hands back to the screen. */
export interface DemoReplayResult {
  readonly pack: LecturePackV1;
  readonly session: Session;
  readonly segments: readonly Segment[];
  readonly translations: readonly TranslationResult[];
  readonly durationMs: number;
}

/** Injected dependencies, all optional in normal use. */
export interface DemoReplayDeps {
  /** Playback speed multiplier; when set, waits between ASR chunks. */
  readonly speed?: number;
  readonly onProgress?: (progress: DemoReplayProgress) => void;
  /** Defaults to `true`, which uses the zero-network local provider. */
  readonly useLocalProvider?: boolean;
  /** Fixed clock used by repositories and the pipeline. */
  readonly clock?: () => number;
  readonly repos?: Repositories;
  readonly chunkStore?: ChunkStore;
  /** Injected for tests; defaults to an in-process stub client. */
  readonly fetchImpl?: typeof fetch;
  /** Injected sleep, used only when `speed` is set. */
  readonly wait?: (ms: number) => Promise<void>;
}

const EMPTY_CHUNK = new Uint8Array(0);
const TARGET_LANG: TargetLang = "en";

function defaultClock(): number {
  // One tick after the lecture ends, so provenance is stable across runs.
  return FIXTURE_SESSION.startedAt + FIXTURE_DURATION_MS + 1_000;
}

class MemoryChunkStore implements ChunkStore {
  private readonly packs = new Map<string, LecturePackV1>();

  async get(key: string): Promise<LecturePackV1 | null> {
    return this.packs.get(key) ?? null;
  }

  async set(key: string, pack: LecturePackV1): Promise<void> {
    this.packs.set(key, pack);
  }

  async clear(key: string): Promise<void> {
    this.packs.delete(key);
  }

  async list(): Promise<readonly string[]> {
    return [...this.packs.keys()].sort();
  }
}

function pseudoResponse(payload: unknown, status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as unknown as Response;
}

/**
 * In-process stand-in for the companion server. It exercises the real
 * `CloudStudyPackProvider` request/validation path without opening a socket.
 */
function createStubFetch(): typeof fetch {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    let body: unknown;
    try {
      body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    } catch {
      return pseudoResponse(
        { error: { code: "validation_error", message: "Invalid JSON body." } },
        400,
      );
    }
    try {
      const pack = stubStudyPack(body as StudyPackRequestBody);
      return pseudoResponse(pack, 200);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return pseudoResponse(
        { error: { code: "stub_error", message } },
        500,
      );
    }
  }) as typeof fetch;
}

function sleeper(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function stepDelayMs(speed: number | undefined): number {
  if (speed === undefined || !Number.isFinite(speed) || speed <= 0) return 0;
  return Math.max(0, Math.round(1_000 / speed));
}

async function collectTranscript(
  sessionId: string,
  onProgress: (progress: DemoReplayProgress) => void,
  delayMs: number,
  wait: (ms: number) => Promise<void>,
): Promise<Segment[]> {
  const adapter = createMockAsrAdapter(
    LECTURE_FIXTURE.map((segment) => ({
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.zh,
      confidence: segment.confidence,
    })),
  );

  const finals: RawSegment[] = [];
  await adapter.start({
    sessionId,
    language: "zh",
    onPartial: () => undefined,
    onFinal: (segment) => {
      finals.push(segment);
    },
    onError: (error) => {
      throw error;
    },
  });

  for (let index = 0; index < LECTURE_FIXTURE.length; index += 1) {
    const fixture = LECTURE_FIXTURE[index]!;
    await adapter.push({
      data: EMPTY_CHUNK,
      startMs: fixture.endMs,
      sampleRate: 16_000,
      channels: 1,
    });
    onProgress({
      phase: "asr",
      done: index + 1,
      total: LECTURE_FIXTURE.length,
      label: `Transcribing segment ${index + 1} of ${LECTURE_FIXTURE.length}`,
    });
    if (delayMs > 0) {
      await wait(delayMs);
    }
  }

  await adapter.stop();
  adapter.dispose();

  return finalizeSegments(finals, {
    source: "mock",
    sessionId,
  });
}

async function persistSession(repos: Repositories): Promise<Session> {
  const existing = await repos.sessions.getSession(FIXTURE_SESSION.id);
  if (existing !== null) {
    return existing;
  }
  return repos.sessions.createSession({ ...FIXTURE_SESSION });
}

async function translateAll(
  repos: Repositories,
  segments: readonly Segment[],
  clock: () => number,
  onProgress: (progress: DemoReplayProgress) => void,
): Promise<TranslationResult[]> {
  const coordinator = createTranslationCoordinator({
    mlkit: null,
    cloud: null,
    mock: createMockEngine(),
    repo: repos.translations,
    clock,
    // The replay is explicitly a mock lane: never consult consent or the net.
    forceMock: true,
  });

  const results: TranslationResult[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    const result = await coordinator.translateSegment(segment, TARGET_LANG);
    results.push(result);
    onProgress({
      phase: "translation",
      done: index + 1,
      total: segments.length,
      label: `Translating segment ${index + 1} of ${segments.length}`,
    });
  }
  return results;
}

function resolveProvider(
  useLocalProvider: boolean,
  clock: () => number,
  fetchImpl: typeof fetch,
): StudyPackProvider {
  if (useLocalProvider) {
    return new LocalExtractiveProvider({ now: clock });
  }
  return new CloudStudyPackProvider({
    baseUrl: "http://demo-stub.invalid",
    fetchImpl,
  });
}

/** Runs the full fixture-to-study-pack pipeline and registers the result. */
export async function runDemoReplay(
  deps: DemoReplayDeps = {},
): Promise<DemoReplayResult> {
  const wallStart = Date.now();
  const clock = deps.clock ?? defaultClock;
  const repos = deps.repos ?? createMemoryRepositories({ now: clock });
  const chunkStore = deps.chunkStore ?? new MemoryChunkStore();
  const useLocalProvider = deps.useLocalProvider !== false;
  const report = deps.onProgress ?? (() => undefined);
  const wait = deps.wait ?? sleeper;
  const delayMs = stepDelayMs(deps.speed);

  const session = await persistSession(repos);

  report({
    phase: "asr",
    done: 0,
    total: LECTURE_FIXTURE.length,
    label: "Starting fixture replay",
  });
  const segments = await collectTranscript(
    session.id,
    report,
    delayMs,
    wait,
  );

  for (const segment of segments) {
    await repos.segments.upsertSegment(segment);
  }

  const translations = await translateAll(repos, segments, clock, report);

  const provider = resolveProvider(
    useLocalProvider,
    clock,
    deps.fetchImpl ?? createStubFetch(),
  );

  report({
    phase: "pack",
    done: 0,
    total: 0,
    label: "Generating the study pack",
  });

  const pipeline = await runStudyPackJob({
    sessionId: session.id,
    consent: useLocalProvider ? false : true,
    repos,
    provider,
    chunkStore,
    clock,
    onProgress: (progress) => {
      report({
        phase: "pack",
        done: progress.done,
        total: progress.total,
        label: `Study pack chunk ${progress.done} of ${progress.total}`,
      });
    },
  });

  const finalSession =
    (await repos.sessions.getSession(session.id)) ?? session;
  setLatestStudyPack(pipeline.pack);

  report({
    phase: "pack",
    done: 1,
    total: 1,
    label: "Study pack ready",
  });

  return {
    pack: pipeline.pack,
    session: finalSession,
    segments,
    translations,
    durationMs: Date.now() - wallStart,
  };
}
