import { describe, expect, it } from "@jest/globals";

import {
  LECTURE_PACK_V2_SCHEMA_VERSION,
  validateLecturePackV2,
  type LecturePackV2,
} from "../../../domain/lecturepack-v2";
import { createMemoryRepositories } from "../../../domain/memory";
import type { Repositories } from "../../../domain/repositories";
import type {
  Segment,
  Session,
  StudyPackRecord,
} from "../../../domain/types";
import {
  CloudStudyPackProvider,
  DuplicateSegmentError,
  LocalExtractiveProvider,
  MemoryChunkStore,
  StudyPackPipelineError,
  chunkTranscript,
  computeIdempotencyKey,
  mergePacks,
  runStudyPackJob,
} from "..";
import type {
  ChunkOptions,
  ChunkStore,
  ProviderContext,
  ReduceContext,
  StudyPackErrorCode,
  StudyPackProvider,
  TranscriptChunk,
} from "..";
import { extractLocalPack } from "../local-extractive";
import { CHINESE_LECTURE_SEGMENTS } from "./fixtures/lectures";

const STARTED_AT = 1_700_000_000_000;
const SESSION_ID = "sess_pipeline";
const PROXY_URL = "http://proxy.test";

/** Length of every fixture segment, in milliseconds. */
const SEGMENT_DURATION_MS = 5_000;

/** Chunk size small enough to spread the Chinese lecture over several chunks. */
const SMALL_CHUNKS: ChunkOptions = { maxChars: 90 };

/** How a fake cloud provider corrupts its answer. */
type InvalidOutput = "schema" | "unknown segment";

/** Every way a fake cloud provider can corrupt its answer. */
const INVALID_OUTPUTS: readonly InvalidOutput[] = ["schema", "unknown segment"];

interface FakeProviderOptions {
  readonly failOnceOnChunk?: number;
  readonly invalid?: InvalidOutput;
  readonly block?: Promise<void>;
  readonly onMap?: (chunk: TranscriptChunk) => void;
}

/**
 * Cloud provider that answers with packs built on device, so the pipeline
 * runs without a network. `invalid` makes every answer an invalid document.
 */
class FakeCloudProvider implements StudyPackProvider {
  readonly name = "fake-cloud";
  readonly generator = "cloud" as const;
  readonly calls: number[] = [];

  private readonly local = new LocalExtractiveProvider({
    now: () => STARTED_AT,
  });
  private readonly options: FakeProviderOptions;
  private hasFailed = false;

  constructor(options: FakeProviderOptions = {}) {
    this.options = options;
  }

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV2> {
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
    if (this.options.invalid === "schema") {
      // Well typed, but a pack must hold at least one key point.
      return {
        ...pack,
        classContent: { ...pack.classContent, keyPoints: [] },
      };
    }
    if (this.options.invalid === "unknown segment") {
      return {
        ...pack,
        extra: [
          ...pack.extra,
          {
            id: "stray-1",
            text: "Cites a segment that is not part of the chunk",
            segmentIds: ["seg-not-in-chunk"],
          },
        ],
      };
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
    packs: readonly LecturePackV2[],
    ctx: ReduceContext,
  ): Promise<LecturePackV2> {
    return mergePacks(packs, ctx);
  }
}

function makeSession(segmentCount: number): Session {
  return {
    id: SESSION_ID,
    title: "Linear algebra",
    startedAt: STARTED_AT,
    endedAt: STARTED_AT + segmentCount * SEGMENT_DURATION_MS,
    durationMs: segmentCount * SEGMENT_DURATION_MS,
    status: "stopped",
    platform: "ios",
    asrEngine: "test-asr",
    targetLanguage: "en",
    packStatus: "none",
  };
}

/** Twenty minutes per segment, to show that time alone never splits a chunk. */
const LONG_SEGMENT_MS = 20 * 60 * 1_000;

function makeSegments(texts: readonly string[]): Segment[] {
  return texts.map((zh, index) => ({
    id: `${SESSION_ID}-seg-${index}`,
    sessionId: SESSION_ID,
    index,
    startMs: STARTED_AT + index * LONG_SEGMENT_MS,
    endMs: STARTED_AT + (index + 1) * LONG_SEGMENT_MS,
    zh,
    confidence: 0.95,
    source: "mock",
    isFinal: true,
  }));
}

/** The Chinese lecture fixture, recorded by the pipeline test session. */
function lectureSegments(): Segment[] {
  return CHINESE_LECTURE_SEGMENTS.map((segment) => ({
    ...segment,
    sessionId: SESSION_ID,
    startMs: STARTED_AT + segment.startMs,
    endMs: STARTED_AT + segment.endMs,
  }));
}

async function seed(segments: readonly Segment[]): Promise<{
  repos: Repositories;
  session: Session;
  chunkStore: ChunkStore;
}> {
  const repos = createMemoryRepositories({ now: () => STARTED_AT });
  const session = makeSession(segments.length);
  await repos.sessions.createSession(session);
  for (const segment of segments) {
    await repos.segments.upsertSegment(segment);
  }
  return { repos, session, chunkStore: new MemoryChunkStore() };
}

/** Every segment id a pack cites, in document order. */
function citedSegmentIds(pack: LecturePackV2): string[] {
  return [
    ...pack.important.homework,
    ...pack.important.exams,
    ...pack.important.highlighted,
    ...pack.classContent.keyPoints,
    ...pack.classContent.glossary,
    ...pack.extra,
  ].flatMap((entry) => entry.segmentIds);
}

function characters(chunk: TranscriptChunk): number {
  return (chunk.segments ?? []).reduce(
    (total, segment) => total + segment.zh.trim().length,
    0,
  );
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

  it("keeps a lecture of at most 14,000 characters in one chunk by default", () => {
    const lecture = lectureSegments();
    const chunks = chunkTranscript(lecture);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.segmentIds).toEqual(
      lecture.map((segment) => segment.id),
    );

    // Fourteen segments of 1,000 characters reach the limit exactly.
    const atLimit = makeSegments(
      Array.from({ length: 14 }, () => "字".repeat(1_000)),
    );
    expect(chunkTranscript(atLimit)).toHaveLength(1);
  });

  it("splits a longer transcript on segment boundaries into chunks of about that size", () => {
    const segments = makeSegments([
      ...Array.from({ length: 14 }, () => "字".repeat(1_000)),
      "最后一句话。",
    ]);
    const chunks = chunkTranscript(segments);

    expect(chunks.length).toBeGreaterThan(1);
    expect(characters(chunks[0])).toBe(14_000);
    for (const chunk of chunks) {
      expect(characters(chunk)).toBeLessThanOrEqual(14_000);
    }
    expect(chunks.flatMap((chunk) => chunk.segmentIds)).toEqual(
      segments.map((segment) => segment.id),
    );
  });

  it("never splits a segment, not even one longer than the limit", () => {
    const segments = makeSegments(["开场。", "字".repeat(15_000), "结束。"]);
    const chunks = chunkTranscript(segments);

    expect(chunks.map((chunk) => chunk.segmentIds)).toEqual(
      segments.map((segment) => [segment.id]),
    );
    expect(chunks[1]?.text).toBe("字".repeat(15_000));
  });

  it("limits the time span of a chunk only when a duration is given", () => {
    const chunks = chunkTranscript(lectureSegments(), {
      maxDurationMs: 4 * SEGMENT_DURATION_MS,
    });
    expect(chunks.map((chunk) => chunk.segmentIds.length)).toEqual([4, 4, 4]);
  });
});

describe("map-reduce pipeline", () => {
  it("produces a valid pack whose citations are real segment ids", async () => {
    const segments = lectureSegments();
    const { repos, session, chunkStore } = await seed(segments);
    const provider = new FakeCloudProvider();
    const result = await runStudyPackJob({
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
      chunkOptions: SMALL_CHUNKS,
    });

    const ids = new Set(segments.map((segment) => segment.id));
    const chunkCount = chunkTranscript(segments, SMALL_CHUNKS).length;
    expect(chunkCount).toBeGreaterThan(1);
    expect(result.fromCache).toBe(false);
    expect(result.generator).toBe("cloud");
    expect(result.chunks).toBe(chunkCount);
    expect(provider.calls).toEqual(
      Array.from({ length: chunkCount }, (_unused, index) => index),
    );
    expect(validateLecturePackV2(result.pack, ids)).toEqual({
      ok: true,
      value: result.pack,
    });
    const citations = citedSegmentIds(result.pack);
    expect(citations.length).toBeGreaterThan(0);
    for (const id of citations) {
      expect(ids.has(id)).toBe(true);
    }

    const record = await repos.studyPacks.getPack(session.id);
    expect(record?.schemaVersion).toBe(LECTURE_PACK_V2_SCHEMA_VERSION);
    expect(record?.content).toEqual(result.pack);
  });

  it("returns a completed pack from cache with zero provider calls", async () => {
    const segments = lectureSegments();
    const { repos, session, chunkStore } = await seed(segments);
    const provider = new FakeCloudProvider();
    const options = {
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
      chunkOptions: SMALL_CHUNKS,
    };
    const chunkCount = chunkTranscript(segments, SMALL_CHUNKS).length;

    const first = await runStudyPackJob(options);
    expect(provider.calls).toHaveLength(chunkCount);

    const second = await runStudyPackJob(options);
    expect(provider.calls).toHaveLength(chunkCount);
    expect(second.fromCache).toBe(true);
    expect(second.pack).toEqual(first.pack);

    const job = await repos.jobs.findJobByIdempotencyKey(
      computeIdempotencyKey(session.id, segments),
    );
    expect(job?.status).toBe("complete");
  });

  it("resumes after an interruption without re-mapping completed chunks", async () => {
    const segments = lectureSegments();
    const { repos, session, chunkStore } = await seed(segments);
    const provider = new FakeCloudProvider({ failOnceOnChunk: 1 });
    const options = {
      sessionId: session.id,
      consent: true,
      repos,
      provider,
      chunkStore,
      clock: () => STARTED_AT,
      chunkOptions: SMALL_CHUNKS,
    };
    const chunkCount = chunkTranscript(segments, SMALL_CHUNKS).length;
    expect(chunkCount).toBeGreaterThan(2);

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

    // The interrupted run stored chunk 0, so the resumed run maps only the
    // chunks from index 1 on.
    const remaining = Array.from(
      { length: chunkCount - 1 },
      (_unused, index) => index + 1,
    );
    const resumed = await runStudyPackJob(options);
    expect(resumed.fromCache).toBe(false);
    expect(resumed.generator).toBe("cloud");
    expect(provider.calls).toEqual([0, 1, ...remaining]);
    expect(validateLecturePackV2(resumed.pack).ok).toBe(true);
  });

  for (const invalid of INVALID_OUTPUTS) {
    it(`retries invalid (${invalid}) provider output twice then falls back to local extraction`, async () => {
      const { repos, session, chunkStore } = await seed(lectureSegments());
      const provider = new FakeCloudProvider({ invalid });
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
      expect(validateLecturePackV2(result.pack).ok).toBe(true);
    });
  }

  it("forces the local provider when cloud summary consent is denied", async () => {
    const { repos, session, chunkStore } = await seed(lectureSegments());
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
    expect(validateLecturePackV2(result.pack).ok).toBe(true);
  });

  it("generates the pack again when the stored record is not a v2 pack", async () => {
    const { repos, session, chunkStore } = await seed(lectureSegments());
    const options = {
      sessionId: session.id,
      consent: true,
      repos,
      chunkStore,
      clock: () => STARTED_AT,
    };
    await runStudyPackJob({ ...options, provider: new FakeCloudProvider() });

    const stored = await repos.studyPacks.getPack(session.id);
    if (stored === null) {
      throw new Error("The first run did not store a pack");
    }
    // A record left behind by a build that stored another format.
    await repos.studyPacks.savePack({
      ...stored,
      schemaVersion: "LecturePack JSON v1",
      content: { summary: "written by an older build" } as unknown as StudyPackRecord["content"],
    });

    const provider = new FakeCloudProvider();
    const result = await runStudyPackJob({
      ...options,
      provider,
      chunkStore: new MemoryChunkStore(),
    });
    expect(result.fromCache).toBe(false);
    expect(provider.calls).toEqual([0]);
    const record = await repos.studyPacks.getPack(session.id);
    expect(record?.schemaVersion).toBe(LECTURE_PACK_V2_SCHEMA_VERSION);
    expect(record?.content).toEqual(result.pack);
  });

  it("persists queued/running/complete job states", async () => {
    const segments = lectureSegments();
    const { repos, session, chunkStore } = await seed(segments);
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
      chunkOptions: SMALL_CHUNKS,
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
  it("throws a typed no_segments error when the session has no transcript text", async () => {
    const { repos, session, chunkStore } = await seed(makeSegments(["   "]));
    const promise = runStudyPackJob({
      sessionId: session.id,
      consent: false,
      repos,
      provider: new FakeCloudProvider(),
      chunkStore,
      clock: () => STARTED_AT,
    });

    await expect(promise).rejects.toBeInstanceOf(StudyPackPipelineError);
    await expect(promise).rejects.toMatchObject({ code: "no_segments" });
  });
});

/** Records every context the runner passes to `mapChunk`. */
class ContextRecordingProvider implements StudyPackProvider {
  readonly name = "context-recording";
  readonly generator = "local_extractive" as const;
  readonly contexts: ProviderContext[] = [];

  private readonly local = new LocalExtractiveProvider({
    now: () => STARTED_AT,
  });

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV2> {
    this.contexts.push(ctx);
    return this.local.mapChunk(chunk, ctx);
  }

  async reduce(
    packs: readonly LecturePackV2[],
    ctx: ReduceContext,
  ): Promise<LecturePackV2> {
    return mergePacks(packs, ctx);
  }
}

describe("source language", () => {
  it("resolves language and sourceLanguage from the option or zh", async () => {
    const english = await seed(lectureSegments());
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

    const chinese = await seed(lectureSegments());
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

function context(): ProviderContext {
  return {
    session: makeSession(CHINESE_LECTURE_SEGMENTS.length),
    language: "zh",
    sourceLanguage: "zh",
    targetLanguage: "en",
  };
}

function reduceContext(ctx: ProviderContext): ReduceContext {
  return { ...ctx, generator: "cloud", generatedAt: STARTED_AT };
}

/** The first two chunk packs of the Chinese lecture, built on device. */
function chunkPacks(ctx: ProviderContext): LecturePackV2[] {
  return chunkTranscript(lectureSegments(), SMALL_CHUNKS)
    .slice(0, 2)
    .map((chunk) =>
      extractLocalPack(chunk.segments ?? [], ctx, chunk.index, STARTED_AT),
    );
}

/** A JSON answer of the companion proxy. */
function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as unknown as Response;
}

/** An answer whose body is not JSON. */
function brokenResponse(): Response {
  return {
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    },
  } as unknown as Response;
}

/** Stand-in for the companion proxy that records every request. */
class FakeProxy {
  readonly requests: { readonly url: string; readonly body: unknown }[] = [];

  private readonly respond: (body: unknown) => Response;

  constructor(respond: (body: unknown) => Response) {
    this.respond = respond;
  }

  readonly fetchImpl: typeof fetch = async (input, init) => {
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : null;
    this.requests.push({ url: String(input), body });
    return this.respond(body);
  };
}

function proxyProvider(
  respond: (body: unknown) => Response,
): { provider: CloudStudyPackProvider; proxy: FakeProxy } {
  const proxy = new FakeProxy(respond);
  const provider = new CloudStudyPackProvider({
    baseUrl: PROXY_URL,
    fetchImpl: proxy.fetchImpl,
  });
  return { provider, proxy };
}

/** A way the merge request can fail and the error it must raise. */
interface MergeFailure {
  readonly subject: string;
  readonly answer: () => Response;
  readonly code: StudyPackErrorCode;
  readonly details: readonly unknown[];
}

const MERGE_FAILURES: readonly MergeFailure[] = [
  {
    subject: "an unreachable proxy",
    answer: (): Response => {
      throw new TypeError("fetch failed");
    },
    code: "provider_network_error",
    details: [],
  },
  {
    subject: "a non-2xx answer",
    answer: (): Response =>
      jsonResponse(
        {
          error: {
            code: "upstream_error",
            message: "provider unavailable",
            details: ["retry later"],
          },
        },
        502,
      ),
    code: "provider_http_error",
    details: [
      "code: upstream_error",
      "message: provider unavailable",
      "retry later",
    ],
  },
  {
    subject: "an answer that is not JSON",
    answer: (): Response => brokenResponse(),
    code: "provider_invalid_payload",
    details: [],
  },
];

describe("cloud provider", () => {
  it("sends only the chunk's segments and returns the validated pack", async () => {
    const ctx = context();
    const chunk = chunkTranscript(lectureSegments(), SMALL_CHUNKS)[0];
    if (chunk === undefined) {
      throw new Error("The lecture has no chunks");
    }
    const pack = extractLocalPack(
      chunk.segments ?? [],
      ctx,
      chunk.index,
      STARTED_AT,
    );
    const { provider, proxy } = proxyProvider(() => jsonResponse(pack));

    await expect(provider.mapChunk(chunk, ctx)).resolves.toEqual(pack);
    expect(proxy.requests).toHaveLength(1);
    expect(proxy.requests[0]?.url).toBe(`${PROXY_URL}/v1/study-pack`);
    expect(proxy.requests[0]?.body).toMatchObject({
      session: { id: SESSION_ID, sourceLanguage: "zh", targetLanguage: "en" },
      segments: (chunk.segments ?? []).map((segment) => ({ id: segment.id })),
      consent: { cloudSummary: true },
    });
  });

  it("rejects a chunk answer that cites a segment outside the chunk", async () => {
    const ctx = context();
    const chunk = chunkTranscript(lectureSegments(), SMALL_CHUNKS)[0];
    if (chunk === undefined) {
      throw new Error("The lecture has no chunks");
    }
    const pack = extractLocalPack(
      chunk.segments ?? [],
      ctx,
      chunk.index,
      STARTED_AT,
    );
    const stray = {
      ...pack,
      extra: [
        ...pack.extra,
        {
          id: "stray-1",
          text: "Cites a segment that is not part of the chunk",
          segmentIds: ["seg-not-in-chunk"],
        },
      ],
    };
    const { provider } = proxyProvider(() => jsonResponse(stray));

    await expect(provider.mapChunk(chunk, ctx)).rejects.toMatchObject({
      code: "provider_invalid_payload",
      details: [expect.stringContaining("unknown segment seg-not-in-chunk")],
    });
  });

  it("returns a single pack without asking the proxy", async () => {
    const ctx = context();
    const [pack] = chunkPacks(ctx);
    if (pack === undefined) {
      throw new Error("The lecture has no chunks");
    }
    const { provider, proxy } = proxyProvider(() =>
      jsonResponse({ error: { code: "unexpected" } }, 500),
    );

    await expect(provider.reduce([pack], reduceContext(ctx))).resolves.toBe(
      pack,
    );
    expect(proxy.requests).toEqual([]);
  });

  it("throws no_segments without asking the proxy when there is no pack to merge", async () => {
    const ctx = context();
    const { provider, proxy } = proxyProvider(() =>
      jsonResponse({ error: { code: "unexpected" } }, 500),
    );

    await expect(provider.reduce([], reduceContext(ctx))).rejects.toMatchObject({
      name: "StudyPackPipelineError",
      code: "no_segments",
      message: "Cannot merge an empty list of packs",
    });
    expect(proxy.requests).toEqual([]);
  });

  it("sends the chunk packs to the merge endpoint and returns the validated answer", async () => {
    const ctx = context();
    const packs = chunkPacks(ctx);
    const merged = mergePacks(packs, reduceContext(ctx));
    const { provider, proxy } = proxyProvider(() =>
      jsonResponse(JSON.parse(JSON.stringify(merged))),
    );

    await expect(provider.reduce(packs, reduceContext(ctx))).resolves.toEqual(
      merged,
    );
    expect(proxy.requests).toHaveLength(1);
    expect(proxy.requests[0]?.url).toBe(`${PROXY_URL}/v1/study-pack/merge`);
    expect(proxy.requests[0]?.body).toMatchObject({
      session: { id: SESSION_ID, sourceLanguage: "zh", targetLanguage: "en" },
      packs,
      consent: { cloudSummary: true },
    });
  });

  it("rejects a merged answer that cites a segment the chunk packs do not cite", async () => {
    const ctx = context();
    const packs = chunkPacks(ctx);
    const merged = mergePacks(packs, reduceContext(ctx));
    const stray = {
      ...merged,
      extra: [
        ...merged.extra,
        {
          id: "stray-1",
          text: "Cites a segment that no chunk pack cited",
          segmentIds: ["seg-not-cited"],
        },
      ],
    };
    // The document is valid on its own; only its citation is out of range.
    expect(validateLecturePackV2(stray).ok).toBe(true);
    const { provider } = proxyProvider(() => jsonResponse(stray));

    await expect(provider.reduce(packs, reduceContext(ctx))).rejects.toMatchObject({
      code: "provider_invalid_payload",
      details: [expect.stringContaining("unknown segment seg-not-cited")],
    });
  });

  for (const failure of MERGE_FAILURES) {
    it(`rejects a merge request with ${failure.code} for ${failure.subject}`, async () => {
      const ctx = context();
      const { provider } = proxyProvider(failure.answer);

      await expect(
        provider.reduce(chunkPacks(ctx), reduceContext(ctx)),
      ).rejects.toMatchObject({
        name: "StudyPackPipelineError",
        code: failure.code,
        details: failure.details,
      });
    });
  }
});
