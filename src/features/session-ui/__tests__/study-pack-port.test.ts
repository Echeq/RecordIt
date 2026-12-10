import { beforeEach, describe, expect, it } from "@jest/globals";

import { validateLecturePack } from "@/domain/lecturepack";
import { createMemoryRepositories } from "@/domain/memory";
import type { Repositories } from "@/domain/repositories";
import type { Segment, Session } from "@/domain/types";
import type { ChunkStore } from "@/features/study-pack";
import { MemoryChunkStore } from "@/features/study-pack";
import {
  clearStudyPackRegistry,
  getStudyPackEntry,
} from "@/features/study-pack-ui/registry";
import type { TranslationMode } from "@/features/translation";

import {
  clearPayloadChunks,
  createStudyPackPort,
  selectStudyPackGenerator,
} from "../study-pack-port";
import type { StudyPackPort } from "../ports";

const STARTED_AT = 1_700_000_000_000;
const SESSION_ID = "sess_live_port";

const THREE_TEXTS = [
  "线性代数讨论向量空间和线性映射。",
  "矩阵乘法满足结合律但不满足交换律。",
  "特征值和特征向量用于对角化矩阵。",
];

function makeSession(): Session {
  return {
    id: SESSION_ID,
    title: "Linear algebra",
    startedAt: STARTED_AT,
    endedAt: STARTED_AT + THREE_TEXTS.length * 1_000,
    durationMs: THREE_TEXTS.length * 1_000,
    status: "stopped",
    platform: "ios",
    asrEngine: "test-asr",
    targetLanguage: "en",
    packStatus: "none",
  };
}

function makeSegments(): Segment[] {
  return THREE_TEXTS.map((zh, index) => ({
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

/** Persists a stopped session with three finalized segments. */
async function seedSession(): Promise<Repositories> {
  const repos = createMemoryRepositories({ now: () => STARTED_AT });
  await repos.sessions.createSession(makeSession());
  for (const segment of makeSegments()) {
    await repos.segments.upsertSegment(segment);
  }
  return repos;
}

/** A fetch double that counts its calls and always rejects. */
function rejectingFetch(): { fetchImpl: typeof fetch; calls: () => number } {
  let count = 0;
  const fetchImpl: typeof fetch = async () => {
    count += 1;
    throw new Error("companion proxy unreachable");
  };
  return { fetchImpl, calls: () => count };
}

/**
 * A fetch double for the cloud path: the first call, the proxy health probe,
 * answers with `mode`, and every later call rejects as an unreachable proxy.
 * Records the first argument of every call.
 */
function probeThenRejectFetch(mode: "stub" | "live"): {
  fetchImpl: typeof fetch;
  urls: () => readonly Parameters<typeof fetch>[0][];
} {
  const inputs: Parameters<typeof fetch>[0][] = [];
  const fetchImpl: typeof fetch = async (input) => {
    inputs.push(input);
    if (inputs.length === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, mode }),
      } as unknown as Response;
    }
    throw new Error("companion proxy unreachable");
  };
  return { fetchImpl, urls: () => [...inputs] };
}

/** Grants the `summary_cloud` scope for the seeded session. */
async function grantSummaryConsent(repos: Repositories): Promise<void> {
  await repos.consents.createConsent({
    id: `${SESSION_ID}:consent`,
    sessionId: SESSION_ID,
    scopes: ["summary_cloud"],
    granted: true,
    at: STARTED_AT,
    policyVersion: "2026-01",
  });
}

interface PortOverrides {
  readonly translationMode?: TranslationMode;
  readonly fetchImpl?: typeof fetch;
  readonly unregister?: (sessionId: string) => void;
}

function createPort(
  repos: Repositories,
  overrides: PortOverrides = {},
): StudyPackPort {
  const mode = overrides.translationMode ?? "on_device_only";
  return createStudyPackPort({
    repos,
    translationMode: () => mode,
    baseUrl: "",
    chunkStore: new MemoryChunkStore(),
    sourceLanguage: "zh",
    ...(overrides.fetchImpl === undefined
      ? {}
      : { fetchImpl: overrides.fetchImpl }),
    ...(overrides.unregister === undefined
      ? {}
      : { unregister: overrides.unregister }),
  });
}

describe("selectStudyPackGenerator", () => {
  it("selects the cloud provider for the cloud mode with summary consent", () => {
    expect(selectStudyPackGenerator("cloud", true)).toBe("cloud");
  });

  it("selects the local provider for every other combination", () => {
    expect(selectStudyPackGenerator("cloud", false)).toBe("local");
    expect(selectStudyPackGenerator("on_device_only", true)).toBe("local");
    expect(selectStudyPackGenerator("auto", true)).toBe("local");
  });
});

describe("createStudyPackPort", () => {
  beforeEach(() => {
    clearStudyPackRegistry();
  });

  it("generates and registers a local pack when cloud is not consented", async () => {
    const repos = await seedSession();
    const port = createPort(repos);

    const result = await port.generate({ sessionId: SESSION_ID });

    expect(result.generator).toBe("local_extractive");
    expect(result.pack.provenance.generator).toBe("local_extractive");
    expect(validateLecturePack(result.pack).ok).toBe(true);

    const entry = getStudyPackEntry(SESSION_ID);
    expect(entry).not.toBeNull();
    expect(entry?.origin).toBe("live");
    expect(entry?.pack).toBe(result.pack);
  });

  it("returns the pack without registering it when the run is no longer current", async () => {
    const repos = await seedSession();
    const port = createPort(repos);

    const result = await port.generate({
      sessionId: SESSION_ID,
      isCurrent: () => false,
    });

    // The caller still gets the finished pack...
    expect(result.generator).toBe("local_extractive");
    expect(validateLecturePack(result.pack).ok).toBe(true);
    // ...but it is not registered: a stale run must not replace the pack
    // that belongs to the session on screen.
    expect(getStudyPackEntry(SESSION_ID)).toBeNull();
  });

  it("keeps the local provider in cloud mode without a summary_cloud consent record", async () => {
    const repos = await seedSession();
    const cloud = rejectingFetch();
    const port = createPort(repos, {
      translationMode: "cloud",
      fetchImpl: cloud.fetchImpl,
    });

    const result = await port.generate({ sessionId: SESSION_ID });

    expect(result.generator).toBe("local_extractive");
    expect(cloud.calls()).toBe(0);
  });

  it("falls back to the local provider when the consented cloud run fails", async () => {
    const repos = await seedSession();
    await repos.consents.createConsent({
      id: `${SESSION_ID}:consent`,
      sessionId: SESSION_ID,
      scopes: ["summary_cloud"],
      granted: true,
      at: STARTED_AT,
      policyVersion: "2026-01",
    });
    const cloud = rejectingFetch();
    const port = createPort(repos, {
      translationMode: "cloud",
      fetchImpl: cloud.fetchImpl,
    });

    const result = await port.generate({ sessionId: SESSION_ID });

    // One call for the health probe, one for the cloud attempt it allowed.
    expect(cloud.calls()).toBe(2);
    expect(result.generator).toBe("local_extractive");
    expect(validateLecturePack(result.pack).ok).toBe(true);
    expect(getStudyPackEntry(SESSION_ID)?.pack).toBe(result.pack);
  });

  it("keeps the local provider when the proxy is in stub mode", async () => {
    const repos = await seedSession();
    await grantSummaryConsent(repos);
    const proxy = probeThenRejectFetch("stub");
    const port = createPort(repos, {
      translationMode: "cloud",
      fetchImpl: proxy.fetchImpl,
    });

    const result = await port.generate({ sessionId: SESSION_ID });

    expect(result.generator).toBe("local_extractive");
    expect(result.pack.provenance.generator).toBe("local_extractive");
    expect(validateLecturePack(result.pack).ok).toBe(true);
    // Only the health probe ran; the study-pack endpoint was never called.
    expect(proxy.urls()).toEqual(["/health"]);
  });

  it("attempts the cloud provider when the proxy is live, then falls back", async () => {
    const repos = await seedSession();
    await grantSummaryConsent(repos);
    const proxy = probeThenRejectFetch("live");
    const port = createPort(repos, {
      translationMode: "cloud",
      fetchImpl: proxy.fetchImpl,
    });

    const result = await port.generate({ sessionId: SESSION_ID });

    // The health probe and the cloud attempt, which the double rejects.
    expect(proxy.urls()).toHaveLength(2);
    expect(result.generator).toBe("local_extractive");
    expect(validateLecturePack(result.pack).ok).toBe(true);
    expect(getStudyPackEntry(SESSION_ID)?.pack).toBe(result.pack);
  });

  it("forwards discard to unregister", () => {
    const removed: string[] = [];
    const port = createPort(createMemoryRepositories(), {
      unregister: (sessionId) => {
        removed.push(sessionId);
      },
    });

    port.discard(SESSION_ID);

    expect(removed).toEqual([SESSION_ID]);
  });

  it("removes the session's registered pack on discard by default", async () => {
    const repos = await seedSession();
    const port = createPort(repos);
    await port.generate({ sessionId: SESSION_ID });
    expect(getStudyPackEntry(SESSION_ID)).not.toBeNull();

    port.discard(SESSION_ID);

    expect(getStudyPackEntry(SESSION_ID)).toBeNull();
  });
});

describe("clearPayloadChunks", () => {
  /** Minimal chunk-store double that only tracks which keys exist. */
  function fakeChunkStore(initialKeys: readonly string[]): ChunkStore {
    const keys = new Set(initialKeys);
    return {
      get: async () => null,
      set: async (key) => {
        keys.add(key);
      },
      clear: async (key) => {
        keys.delete(key);
      },
      list: async () => [...keys].sort(),
    };
  }

  it("clears the chunk keys of the payload and keeps every other key", async () => {
    const store = fakeChunkStore([
      "aaaa1111:0",
      "aaaa1111:12",
      "aaaa11110:0",
      "aaaa1111",
      "bbbb2222:0",
    ]);

    await clearPayloadChunks(store, "aaaa1111");

    expect(await store.list()).toEqual([
      "aaaa1111",
      "aaaa11110:0",
      "bbbb2222:0",
    ]);
  });
});
