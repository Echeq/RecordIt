import { describe, expect, it } from "@jest/globals";

import {
  validateLecturePack,
  type LecturePackV1,
} from "../../../domain/lecturepack";
import { createMemoryRepositories } from "../../../domain/memory";
import type { Repositories } from "../../../domain/repositories";
import type { Segment, Session } from "../../../domain/types";
import {
  DuplicateSegmentError,
  LocalExtractiveProvider,
  StudyPackPipelineError,
  chunkTranscript,
  computeIdempotencyKey,
  reducePacks,
  runStudyPackJob,
} from "..";
import type {
  ChunkStore,
  ProviderContext,
  ReduceContext,
  StudyPackProvider,
  TranscriptChunk,
} from "..";

const STARTED_AT = 1_700_000_000_000;
const SESSION_ID = "sess_pipeline";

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

interface FakeProviderOptions {
  readonly failOnceOnChunk?: number;
  readonly invalid?: boolean;
  readonly block?: Promise<void>;
  readonly onMap?: (chunk: TranscriptChunk) => void;
}

class FakeCloudProvider implements StudyPackProvider {
  readonly name = "fake-cloud";
  readonly generator = "cloud" as const;
  readonly calls: number[] = [];

  private readonly local = new LocalExtractiveProvider({ now: () => STARTED_AT });
  private readonly options: FakeProviderOptions;
  private hasFailed = false;

  constructor(options: FakeProviderOptions = {}) {
    this.options = options;
  }

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV1> {
    this.calls.push(chunk.index);
    this.options.onMap?.(chunk);
    if (this.options.block !== undefined) {
      await this.options.block;
    }
    if (
      this.options.failOnceOnChunk === chunk.index &&
      !this.hasFailed
    ) {
      this.hasFailed = true;
      throw new Error("interrupted at chunk two");
    }
    const pack = await this.local.mapChunk(chunk, ctx);
    if (this.options.invalid === true) {
      return { ...pack, quiz: [] };
    }
    return {
      ...pack,
      provenance: {
        ...pack.provenance,
        generator: "cloud",
        model: "fake-cloud",
      },
    };
  }

  async reduce(
    packs: readonly LecturePackV1[],
    ctx: ReduceContext,
  ): Promise<LecturePackV1> {
    return reducePacks(packs, ctx);
  }
}

function makeSession(textCount: number): Session {
  return {
    id: SESSION_ID,
    title: "Linear algebra",
    startedAt: STARTED_AT,
    endedAt: STARTED_AT + textCount * 1_000,
    durationMs: textCount * 1_000,
    status: "stopped",
    platform: "ios",
    asrEngine: "test-asr",
    targetLanguage: "en",
    packStatus: "none",
  };
}

function makeSegments(texts: readonly string[]): Segment[] {
  return texts.map((zh, index) => ({
    id: `${SESSION_ID}-seg-${index}`,
    sessionId: SESSION_ID,
    index,
    startMs: STARTED_AT + index * 1_000,
    endMs: STARTED_AT + index * 1_000 + 900,
    zh,
    confidence: 0.95,
    source: "mock",
    isFinal: true,
  }));
}

async function seed(
  texts: readonly string[],
): Promise<{
  repos: Repositories;
  session: Session;
  segments: Segment[];
  chunkStore: MemoryChunkStore;
}> {
  const repos = createMemoryRepositories({ now: () => STARTED_AT });
  const session = makeSession(texts.length);
  const segments = makeSegments(texts);
  await repos.sessions.createSession(session);
  for (const segment of segments) {
    await repos.segments.upsertSegment(segment);
  }
  return { repos, session, segments, chunkStore: new MemoryChunkStore() };
}

const THREE_TEXTS = [
  "线性代数讨论向量空间和线性映射。",
  "矩阵乘法满足结合律但不满足交换律。",
  "特征值和特征向量用于对角化矩阵。",
];

function expectRealCitations(pack: LecturePackV1, ids: ReadonlySet<string>): void {
  const citations = [
    ...pack.glossary.flatMap((entry) => entry.segmentIds),
    ...pack.dates.flatMap((entry) => entry.segmentIds),
    ...pack.flashcards.flatMap((entry) => entry.segmentIds),
    ...pack.quiz.flatMap((entry) => entry.segmentIds),
    ...pack.offTopic.flatMap((entry) => entry.segmentIds),
  ];
  expect(citations.length).toBeGreaterThan(0);
  for (const id of citations) {
    expect(ids.has(id)).toBe(true);
  }
}

describe("chunkTranscript", () => {
  it("covers every non-empty segment exactly once, in order, without splitting", () => {
    const segments = makeSegments([
      "第一段介绍线性代数",
      "   ",
      "第二段讲矩阵乘法",
      "第三段讲特征值",
      "第四段做总结",
    ]);
    const chunks = chunkTranscript(segments, { maxChars: 12 });
    const expected = segments
      .filter((segment) => segment.zh.trim().length > 0)
      .map((segment) => segment.id);
    const actual = chunks.flatMap((chunk) => chunk.segmentIds);
    expect(actual).toEqual(expected);
    expect(chunks.map((chunk) => chunk.index)).toEqual([0, 1, 2, 3]);

    for (const chunk of chunks) {
      for (const id of chunk.segmentIds) {
        const segment = segments.find((candidate) => candidate.id === id);
        expect(segment).toBeDefined();
        expect(chunk.text).toContain(segment?.zh.trim());
      }
    }
  });

  it("rejects duplicate segment ids", () => {
    const segments = makeSegments(["重复", "重复"]);
    const duplicate: Segment = { ...segments[1], id: segments[0].id };
    expect(() => chunkTranscript([segments[0], duplicate])).toThrow(
      DuplicateSegmentError,
    );
  });
});

describe("map-reduce pipeline", () => {
  it("produces a valid pack whose citations are real segment ids", async () => {
    const { repos, session, segments, chunkStore } = await seed(THREE_TEXTS);
    const provider = new FakeCloudProvider();
    const result = await runStudyPackJob({
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
      chunkOptions: { maxChars: 12 },
    });

    expect(result.fromCache).toBe(false);
    expect(result.generator).toBe("cloud");
    expect(result.chunks).toBe(3);
    expect(provider.calls).toEqual([0, 1, 2]);
    expect(validateLecturePack(result.pack).ok).toBe(true);
    expect(result.pack.flashcards.length).toBeGreaterThanOrEqual(10);
    expect(result.pack.flashcards.length).toBeLessThanOrEqual(20);
    expect(result.pack.quiz).toHaveLength(5);
    expectRealCitations(
      result.pack,
      new Set(segments.map((segment) => segment.id)),
    );
  });

  it("returns a completed pack from cache with zero provider calls", async () => {
    const { repos, session, segments, chunkStore } = await seed(THREE_TEXTS);
    const provider = new FakeCloudProvider();
    const options = {
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
      chunkOptions: { maxChars: 12 },
    };

    const first = await runStudyPackJob(options);
    expect(provider.calls).toHaveLength(3);

    const second = await runStudyPackJob(options);
    expect(provider.calls).toHaveLength(3);
    expect(second.fromCache).toBe(true);
    expect(second.pack).toEqual(first.pack);

    const job = await repos.jobs.findJobByIdempotencyKey(
      computeIdempotencyKey(session.id, segments),
    );
    expect(job?.status).toBe("complete");
  });

  it("resumes after an interruption without re-mapping completed chunks", async () => {
    const { repos, session, segments, chunkStore } = await seed(THREE_TEXTS);
    const provider = new FakeCloudProvider({ failOnceOnChunk: 1 });
    const options = {
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
      chunkOptions: { maxChars: 12 },
    };

    await expect(runStudyPackJob(options)).rejects.toThrow(
      "interrupted at chunk two",
    );
    expect(provider.calls).toEqual([0, 1]);
    expect(await chunkStore.list()).toHaveLength(1);

    const failedJob = await repos.jobs.findJobByIdempotencyKey(
      computeIdempotencyKey(session.id, segments),
    );
    expect(failedJob?.status).toBe("failed");
    expect(failedJob?.lastError).toContain("interrupted");

    const resumed = await runStudyPackJob(options);
    expect(resumed.fromCache).toBe(false);
    expect(resumed.generator).toBe("cloud");
    expect(provider.calls).toEqual([0, 1, 1, 2]);
    expect(provider.calls.slice(2)).not.toContain(0);
    expect(validateLecturePack(resumed.pack).ok).toBe(true);
  });

  it("retries invalid provider output twice then falls back to local extraction", async () => {
    const { repos, session, chunkStore } = await seed(["线性代数讨论向量空间。"]);
    const provider = new FakeCloudProvider({ invalid: true });
    const result = await runStudyPackJob({
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
    });

    expect(provider.calls).toEqual([0, 0, 0]);
    expect(result.generator).toBe("local_extractive");
    expect(result.pack.provenance.generator).toBe("local_extractive");
    expect(result.fromCache).toBe(false);
    expect(validateLecturePack(result.pack).ok).toBe(true);
  });

  it("forces the local provider when cloud summary consent is denied", async () => {
    const { repos, session, chunkStore } = await seed(["线性代数讨论向量空间。"]);
    const provider = new FakeCloudProvider();
    const result = await runStudyPackJob({
      sessionId: session.id,
      consent: false,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
    });

    expect(provider.calls).toHaveLength(0);
    expect(result.generator).toBe("local_extractive");
    expect(validateLecturePack(result.pack).ok).toBe(true);
  });

  it("persists queued/running/complete job states", async () => {
    const { repos, session, segments, chunkStore } = await seed(THREE_TEXTS);
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = (): void => undefined;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const provider = new FakeCloudProvider({
      block: gate,
      onMap: () => started(),
    });

    const run = runStudyPackJob({
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
      chunkOptions: { maxChars: 12 },
    });

    await startedPromise;
    const key = computeIdempotencyKey(session.id, segments);
    const running = await repos.jobs.findJobByIdempotencyKey(key);
    expect(running?.status).toBe("running");
    expect(running?.attempt).toBe(1);

    release();
    const result = await run;
    expect(result.fromCache).toBe(false);
    const complete = await repos.jobs.findJobByIdempotencyKey(key);
    expect(complete?.status).toBe("complete");
  });
});

describe("pipeline errors", () => {
  it("throws a typed error when the session has no transcript text", async () => {
    const { repos, session, chunkStore } = await seed(["   "]);
    await expect(
      runStudyPackJob({
        sessionId: session.id,
        consent: false,
        repos,
        provider: new FakeCloudProvider(),
        chunkStore,
        clock: () => STARTED_AT,
      }),
    ).rejects.toBeInstanceOf(StudyPackPipelineError);
  });
});

/** Records every context the runner passes to `mapChunk`. */
class ContextRecordingProvider implements StudyPackProvider {
  readonly name = "context-recording";
  readonly generator = "local_extractive" as const;
  readonly contexts: ProviderContext[] = [];

  private readonly local = new LocalExtractiveProvider({ now: () => STARTED_AT });

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV1> {
    this.contexts.push(ctx);
    return this.local.mapChunk(chunk, ctx);
  }

  async reduce(
    packs: readonly LecturePackV1[],
    ctx: ReduceContext,
  ): Promise<LecturePackV1> {
    return reducePacks(packs, ctx);
  }
}

describe("source language", () => {
  it("resolves language and sourceLanguage from the option or zh", async () => {
    const english = await seed(THREE_TEXTS);
    const englishProvider = new ContextRecordingProvider();
    await runStudyPackJob({
      sessionId: english.session.id,
      consent: false,
      repos: english.repos,
      provider: englishProvider,
      chunkStore: english.chunkStore,
      sourceLanguage: "en",
      clock: () => STARTED_AT,
    });

    expect(englishProvider.contexts.length).toBeGreaterThan(0);
    for (const ctx of englishProvider.contexts) {
      expect(ctx.language).toBe("en");
      expect(ctx.sourceLanguage).toBe("en");
    }

    const chinese = await seed(THREE_TEXTS);
    const chineseProvider = new ContextRecordingProvider();
    await runStudyPackJob({
      sessionId: chinese.session.id,
      consent: false,
      repos: chinese.repos,
      provider: chineseProvider,
      chunkStore: chinese.chunkStore,
      clock: () => STARTED_AT,
    });

    expect(chineseProvider.contexts.length).toBeGreaterThan(0);
    for (const ctx of chineseProvider.contexts) {
      expect(ctx.language).toBe("zh");
      expect(ctx.sourceLanguage).toBe("zh");
    }
  });
});
