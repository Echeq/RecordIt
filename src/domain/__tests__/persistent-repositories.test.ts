import { describe, expect, it } from "@jest/globals";

import {
  createIndexedDbPersistentStore,
  createMemoryPersistentStore,
  createPersistentRepositories,
  type PersistentRepositories,
  type PersistentStore,
} from "../browser";
import type {
  ConsentRecord,
  Job,
  Segment,
  SegmentTranslation,
  Session,
  StudyPackRecord,
} from "../types";
import { LECTURE_PACK_V2_FIXTURE } from "./fixtures/lecture-pack-v2";

/** Key and batching delay documented by `../browser`. */
const SNAPSHOT_KEY = "repositories";
const SNAPSHOT_DELAY_MS = 250;

const SESSION: Session = {
  id: "sess_1",
  title: "Linear Algebra",
  startedAt: 1_000,
  endedAt: 9_000,
  status: "stopped",
  platform: "web",
  asrEngine: "web-whisper",
  sourceLanguage: "zh",
  targetLanguage: "en",
  durationMs: 8_000,
  packStatus: "complete",
};

const OTHER_SESSION: Session = {
  ...SESSION,
  id: "sess_2",
  title: "Calculus",
  startedAt: 10_000,
};

const SEGMENTS: readonly Segment[] = [
  {
    id: "seg_1",
    sessionId: SESSION.id,
    index: 0,
    startMs: 0,
    endMs: 900,
    zh: "你好",
    confidence: 0.9,
    source: "on_device",
    isFinal: true,
  },
  {
    id: "seg_2",
    sessionId: SESSION.id,
    index: 1,
    startMs: 900,
    endMs: 1_700,
    zh: "今天讲线性代数",
    confidence: 0.85,
    source: "cloud",
    isFinal: true,
  },
];

const TRANSLATION: SegmentTranslation = {
  id: "tr_1",
  segmentId: "seg_1",
  lang: "en",
  text: "Hello",
  lane: "cloud",
  confidence: 0.8,
  createdAt: 1_100,
};

const CONSENT: ConsentRecord = {
  id: "consent_1",
  sessionId: SESSION.id,
  scopes: ["asr", "translation_cloud"],
  granted: true,
  at: 900,
  policyVersion: "v1",
};

const PACK: StudyPackRecord = {
  sessionId: SESSION.id,
  schemaVersion: LECTURE_PACK_V2_FIXTURE.schemaVersion,
  content: LECTURE_PACK_V2_FIXTURE,
  generator: "local_extractive",
  status: "complete",
  updatedAt: 9_500,
};

const JOB: Job = {
  id: "job_1",
  sessionId: SESSION.id,
  stage: "translate",
  status: "queued",
  attempt: 0,
  idempotencyKey: "translate:sess_1",
  payloadHash: "hash",
  createdAt: 9_000,
  updatedAt: 9_000,
};

/** Writes one of every persisted record, plus a job, through `repos`. */
async function recordEverything(repos: PersistentRepositories): Promise<void> {
  await repos.sessions.createSession(SESSION);
  await repos.consents.createConsent(CONSENT);
  await repos.segments.upsertSegment(SEGMENTS[0]);
  await repos.segments.upsertSegment(SEGMENTS[1]);
  await repos.translations.upsertTranslation(TRANSLATION);
  await repos.studyPacks.savePack(PACK);
  await repos.jobs.enqueueJob(JOB);
  await repos.flush();
}

/** Memory store that counts its writes and can keep them pending. */
function createTrackingStore(): {
  readonly store: PersistentStore;
  writes(): number;
  hold(): void;
  release(): void;
} {
  const entries = new Map<string, unknown>();
  let count = 0;
  let gate: Promise<void> = Promise.resolve();
  let open: () => void = () => undefined;
  return {
    store: {
      load: async (key) => entries.get(key) ?? null,
      save: async (key, value) => {
        count += 1;
        entries.set(key, value);
        await gate;
      },
      clear: async () => {
        entries.clear();
      },
    },
    writes: () => count,
    hold: () => {
      gate = new Promise<void>((resolve) => {
        open = resolve;
      });
    },
    release: () => {
      gate = Promise.resolve();
      open();
    },
  };
}

describe("persistent repositories", () => {
  it("brings back every persisted record after a reload, but not the jobs", async () => {
    const store = createMemoryPersistentStore();
    await recordEverything(await createPersistentRepositories(store));

    expect(await store.load(SNAPSHOT_KEY)).toEqual({
      version: 1,
      sessions: [SESSION],
      segments: { [SESSION.id]: SEGMENTS },
      translations: { seg_1: [TRANSLATION] },
      consents: [CONSENT],
      packs: [PACK],
    });

    const repos = await createPersistentRepositories(store);
    expect(await repos.sessions.listSessions()).toEqual([SESSION]);
    expect(await repos.segments.listSegments(SESSION.id)).toEqual(SEGMENTS);
    expect(await repos.translations.listTranslations("seg_1")).toEqual([
      TRANSLATION,
    ]);
    expect(await repos.consents.getConsentBySession(SESSION.id)).toEqual(
      CONSENT,
    );
    expect(await repos.studyPacks.getPack(SESSION.id)).toEqual(PACK);
    expect(
      await repos.jobs.findJobByIdempotencyKey(JOB.idempotencyKey),
    ).toBeNull();
    expect(await repos.jobs.claimNextJob()).toBeNull();
  });

  it("forgets a deleted session together with its segments", async () => {
    const store = createMemoryPersistentStore();
    const repos = await createPersistentRepositories(store);
    await repos.sessions.createSession(SESSION);
    await repos.segments.upsertSegment(SEGMENTS[0]);
    await repos.segments.upsertSegment(SEGMENTS[1]);
    await repos.translations.upsertTranslation(TRANSLATION);
    await repos.studyPacks.savePack(PACK);
    const kept: Segment = { ...SEGMENTS[0], id: "seg_3", sessionId: "sess_2" };
    await repos.sessions.createSession(OTHER_SESSION);
    await repos.segments.upsertSegment(kept);
    await repos.sessions.deleteSession(SESSION.id);
    await repos.flush();

    const next = await createPersistentRepositories(store);
    expect(await next.sessions.listSessions()).toEqual([OTHER_SESSION]);
    expect(await next.segments.listSegments(SESSION.id)).toEqual([]);
    expect(await next.segments.listSegments(OTHER_SESSION.id)).toEqual([kept]);
    expect(await next.translations.listTranslations("seg_1")).toEqual([]);
    expect(await next.studyPacks.getPack(SESSION.id)).toBeNull();
  });

  it("ignores a snapshot of another version and a value that is not an object", async () => {
    const values: readonly unknown[] = [
      { version: 2, sessions: [SESSION] },
      { version: 1, sessions: "not a list" },
      "not a snapshot",
      7,
      null,
    ];
    for (const value of values) {
      const store = createMemoryPersistentStore();
      await store.save(SNAPSHOT_KEY, value);
      const repos = await createPersistentRepositories(store);
      expect(await repos.sessions.listSessions()).toEqual([]);
    }

    // Nothing stored at all.
    const empty = await createPersistentRepositories(
      createMemoryPersistentStore(),
    );
    expect(await empty.sessions.listSessions()).toEqual([]);
  });

  it("skips the records that cannot be re-inserted and restores the rest", async () => {
    const store = createMemoryPersistentStore();
    const orphan: Segment = {
      ...SEGMENTS[0],
      id: "seg_orphan",
      sessionId: "sess_gone",
    };
    await store.save(SNAPSHOT_KEY, {
      version: 1,
      sessions: [SESSION],
      segments: {
        [SESSION.id]: [SEGMENTS[0], { ...SEGMENTS[1], id: SEGMENTS[0].id }],
        sess_gone: [orphan],
      },
      translations: { seg_orphan: [TRANSLATION] },
      consents: [CONSENT, { ...CONSENT, id: "consent_2", sessionId: "sess_gone" }],
      packs: [PACK, { ...PACK, sessionId: "sess_gone" }],
    });

    const repos = await createPersistentRepositories(store);
    expect(await repos.sessions.listSessions()).toEqual([SESSION]);
    // The second segment reuses the id of the first one and is rejected.
    expect(await repos.segments.listSegments(SESSION.id)).toEqual([SEGMENTS[0]]);
    // The orphan belongs to no stored session, so it is not re-inserted.
    expect(await repos.segments.listSegments("sess_gone")).toEqual([]);
    expect(await repos.translations.listTranslations("seg_orphan")).toEqual([]);
    expect(await repos.consents.getConsentBySession(SESSION.id)).toEqual(
      CONSENT,
    );
    expect(await repos.consents.getConsentBySession("sess_gone")).toBeNull();
    expect(await repos.studyPacks.getPack(SESSION.id)).toEqual(PACK);
    expect(await repos.studyPacks.getPack("sess_gone")).toBeNull();
  });

  it("reports a failed write without failing the mutation", async () => {
    const errors: unknown[] = [];
    const store: PersistentStore = {
      load: () => Promise.resolve(null),
      save: () => Promise.reject(new Error("QuotaExceededError")),
      clear: () => Promise.resolve(),
    };
    const repos = await createPersistentRepositories(store, undefined, {
      onError: (error) => errors.push(error),
    });

    await expect(repos.sessions.createSession(SESSION)).resolves.toEqual(
      SESSION,
    );
    await expect(repos.flush()).resolves.toBeUndefined();

    expect(errors).toEqual([expect.any(Error)]);
    // The repositories stay usable.
    expect(await repos.sessions.listSessions()).toEqual([SESSION]);
  });

  it("keeps working, without writing, when the snapshot cannot be read", async () => {
    const errors: unknown[] = [];
    const memory = createMemoryPersistentStore();
    let writes = 0;
    const store: PersistentStore = {
      load: () => Promise.reject(new Error("IndexedDB is unavailable")),
      save: async (key, value) => {
        writes += 1;
        await memory.save(key, value);
      },
      clear: () => memory.clear(),
    };
    const repos = await createPersistentRepositories(store, undefined, {
      onError: (error) => errors.push(error),
    });

    await repos.sessions.createSession(SESSION);
    await expect(repos.flush()).resolves.toBeUndefined();

    expect(errors).toEqual([expect.any(Error)]);
    expect(writes).toBe(0);
    expect(await repos.sessions.listSessions()).toEqual([SESSION]);
  });
});

describe("snapshot scheduling", () => {
  it("writes one snapshot for a burst of mutations", async () => {
    const tracked = createTrackingStore();
    const repos = await createPersistentRepositories(tracked.store);
    await repos.sessions.createSession(SESSION);
    for (let index = 0; index < 10; index += 1) {
      await repos.segments.upsertSegment({
        ...SEGMENTS[0],
        id: `burst_${index}`,
        index,
      });
    }
    expect(tracked.writes()).toBe(0);

    await new Promise<void>((resolve) =>
      setTimeout(resolve, SNAPSHOT_DELAY_MS + 100),
    );
    expect(tracked.writes()).toBe(1);
  });

  it("writes again when a mutation lands while a snapshot is being written", async () => {
    const tracked = createTrackingStore();
    const repos = await createPersistentRepositories(tracked.store);
    await repos.sessions.createSession(SESSION);
    await repos.flush();
    expect(tracked.writes()).toBe(1);

    tracked.hold();
    const flushing = repos.flush();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(tracked.writes()).toBe(2);
    await repos.sessions.createSession(OTHER_SESSION);
    tracked.release();

    await expect(flushing).resolves.toBeUndefined();
    expect(tracked.writes()).toBe(3);

    const next = await createPersistentRepositories(tracked.store);
    expect((await next.sessions.listSessions()).map((session) => session.id)).toEqual([
      SESSION.id,
      OTHER_SESSION.id,
    ]);
  });
});

describe("persistent stores", () => {
  it("has no IndexedDB store on a platform without IndexedDB", () => {
    expect(createIndexedDbPersistentStore()).toBeNull();
  });

  it("keeps the values of a memory store under their keys", async () => {
    const store = createMemoryPersistentStore();
    expect(await store.load(SNAPSHOT_KEY)).toBeNull();
    await store.save(SNAPSHOT_KEY, { version: 1 });
    expect(await store.load(SNAPSHOT_KEY)).toEqual({ version: 1 });
    await store.clear();
    expect(await store.load(SNAPSHOT_KEY)).toBeNull();
  });
});
