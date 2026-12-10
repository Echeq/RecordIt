import { describe, expect, it } from "@jest/globals";

import { createMemoryRepositories } from "@/domain/memory";
import type { Repositories } from "@/domain/repositories";
import type { ConsentRecord, Session } from "@/domain/types";

import type { ReconcileResult, Journal, JournalStore } from "../journal";
import {
  clearJournal,
  loadJournal,
  reconcileOnLaunch,
  saveJournal,
} from "../journal";
import { createRecorderService } from "../service";
import type { RecorderService } from "../service";
import {
  canRecord,
  initialRecorderState,
  recorderReducer,
  type RecorderAction,
  type RecorderState,
} from "../state-machine";
import type {
  PcmChunk,
  RecorderEvent,
  RecorderOptions,
  RecorderPort,
} from "../types";

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

class MemoryJournalStore implements JournalStore {
  raw: string | null = null;
  writes = 0;

  async read(): Promise<string | null> {
    return this.raw;
  }

  async write(raw: string): Promise<void> {
    this.raw = raw;
    this.writes += 1;
  }

  async remove(): Promise<void> {
    this.raw = null;
  }
}

class FakePort implements RecorderPort {
  permission = true;
  starts = 0;
  pauses = 0;
  resumes = 0;
  stops = 0;
  disposed = 0;
  lastOptions: RecorderOptions | null = null;

  private readonly chunkCallbacks = new Set<(chunk: PcmChunk) => void>();
  private readonly levelCallbacks = new Set<(level: number) => void>();
  private readonly fileCallbacks = new Set<(filePath: string) => void>();

  async requestPermission(): Promise<boolean> {
    return this.permission;
  }

  async startRecording(options: RecorderOptions): Promise<void> {
    this.starts += 1;
    this.lastOptions = options;
  }

  async pause(): Promise<void> {
    this.pauses += 1;
  }

  async resume(): Promise<void> {
    this.resumes += 1;
  }

  async stop(): Promise<void> {
    this.stops += 1;
  }

  onPcmChunk(callback: (chunk: PcmChunk) => void): () => void {
    this.chunkCallbacks.add(callback);
    return () => {
      this.chunkCallbacks.delete(callback);
    };
  }

  onLevel(callback: (level: number) => void): () => void {
    this.levelCallbacks.add(callback);
    return () => {
      this.levelCallbacks.delete(callback);
    };
  }

  onRecordingFileChanged(callback: (filePath: string) => void): () => void {
    this.fileCallbacks.add(callback);
    return () => {
      this.fileCallbacks.delete(callback);
    };
  }

  emitChunk(chunk: PcmChunk): void {
    for (const callback of this.chunkCallbacks) {
      callback(chunk);
    }
  }

  emitFileChanged(filePath: string): void {
    for (const callback of this.fileCallbacks) {
      callback(filePath);
    }
  }

  async dispose(): Promise<void> {
    this.disposed += 1;
  }
}

class FakeFiles {
  readonly existing = new Set<string>();
  readonly deleted: string[] = [];

  async exists(filePath: string): Promise<boolean> {
    return this.existing.has(filePath);
  }

  async delete(filePath: string): Promise<void> {
    this.deleted.push(filePath);
    this.existing.delete(filePath);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SESSION_ID = "session-1";
const FILE_PATH = "file:///audio/session-1.wav";
const T0 = 1_000;

function armedState(): RecorderState {
  const consented = recorderReducer(initialRecorderState, {
    type: "CONSENT_GRANTED",
    sessionId: SESSION_ID,
    at: T0,
  });
  return recorderReducer(consented, {
    type: "ARM",
    sessionId: SESSION_ID,
    at: T0,
  });
}

function recordingState(): RecorderState {
  return recorderReducer(armedState(), { type: "START", at: T0 });
}

function grantedConsent(sessionId = SESSION_ID): ConsentRecord {
  return {
    id: `consent-${sessionId}`,
    sessionId,
    scopes: ["asr"],
    granted: true,
    at: 1,
    policyVersion: "1",
  };
}

function sessionRow(overrides: Partial<Session> = {}): Session {
  return {
    id: SESSION_ID,
    startedAt: T0,
    status: "recording",
    platform: "ios",
    asrEngine: "pending",
    targetLanguage: "en",
    packStatus: "none",
    ...overrides,
  };
}

function journalRow(overrides: Partial<Journal> = {}): Journal {
  return {
    sessionId: SESSION_ID,
    filePath: FILE_PATH,
    lastChunkStartMs: 900,
    lastFinalizedSegmentIndex: 2,
    status: "recording",
    updatedAt: 5_000,
    consentId: `consent-${SESSION_ID}`,
    ...overrides,
  };
}

interface Harness {
  repos: Repositories;
  port: FakePort;
  store: MemoryJournalStore;
  files: FakeFiles;
  clock: { t: number };
  events: RecorderEvent[];
  service: RecorderService;
}

function createHarness(): Harness {
  const repos = createMemoryRepositories();
  const port = new FakePort();
  const store = new MemoryJournalStore();
  const files = new FakeFiles();
  const clock = { t: T0 };
  const events: RecorderEvent[] = [];
  const service = createRecorderService({
    port,
    journalStore: store,
    sessions: repos.sessions,
    consents: repos.consents,
    segments: repos.segments,
    files,
    now: () => clock.t,
    recordingsDir: "file:///audio",
  });
  service.subscribe((event) => {
    events.push(event);
  });
  return { repos, port, store, files, clock, events, service };
}

async function grantConsent(
  repos: Repositories,
  granted = true,
): Promise<ConsentRecord> {
  const record = grantedConsent();
  await repos.consents.createConsent({
    ...record,
    granted,
  });
  return record;
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

describe("recorderReducer", () => {
  it("walks every legal transition in order", () => {
    let state = recorderReducer(initialRecorderState, {
      type: "CONSENT_GRANTED",
      sessionId: SESSION_ID,
      at: T0,
    });
    expect(state.status).toBe("consent_pending");

    state = recorderReducer(state, {
      type: "ARM",
      sessionId: SESSION_ID,
      at: T0,
    });
    expect(state.status).toBe("armed");
    expect(state.sessionId).toBe(SESSION_ID);

    state = recorderReducer(state, { type: "START", at: 2_000 });
    expect(state.status).toBe("recording");
    expect(state.startedAt).toBe(2_000);

    state = recorderReducer(state, { type: "PAUSE", at: 3_500 });
    expect(state.status).toBe("paused");
    expect(state.elapsedMs).toBe(1_500);
    expect(state.pausedAt).toBe(3_500);

    state = recorderReducer(state, { type: "RESUME", at: 5_000 });
    expect(state.status).toBe("recording");
    expect(state.startedAt).toBe(5_000);

    state = recorderReducer(state, { type: "STOP_REQUEST", at: 5_500 });
    expect(state.status).toBe("stopping");
    expect(state.elapsedMs).toBe(2_000);

    state = recorderReducer(state, { type: "STOPPED", at: 5_600 });
    expect(state.status).toBe("stopped");
    expect(state.elapsedMs).toBe(2_000);

    state = recorderReducer(state, { type: "RESET" });
    expect(state).toEqual(initialRecorderState);
  });

  it("excludes paused time from elapsedMs", () => {
    let state = recordingState();
    state = recorderReducer(state, { type: "PAUSE", at: 2_500 });
    expect(state.elapsedMs).toBe(1_500);

    state = recorderReducer(state, { type: "RESUME", at: 4_000 });
    state = recorderReducer(state, { type: "PAUSE", at: 4_750 });
    expect(state.elapsedMs).toBe(2_250);

    state = recorderReducer(state, { type: "STOP_REQUEST", at: 5_000 });
    expect(state.elapsedMs).toBe(2_250);
  });

  it("handles FAIL and RECOVER without reaching recording", () => {
    let state = recorderReducer(recordingState(), {
      type: "FAIL",
      message: "device lost",
      at: 3_000,
    });
    expect(state.status).toBe("error");
    expect(state.elapsedMs).toBe(2_000);

    state = recorderReducer(state, { type: "RESET" });
    expect(state.status).toBe("idle");

    state = recorderReducer(state, {
      type: "RECOVER",
      sessionId: SESSION_ID,
      elapsedMs: 700,
      at: 9_000,
    });
    expect(state.status).toBe("paused");
    expect(state.sessionId).toBe(SESSION_ID);
    expect(state.elapsedMs).toBe(700);
  });

  it("returns unchanged state with an error for illegal actions", () => {
    const cases: [RecorderState, RecorderAction][] = [
      [initialRecorderState, { type: "START", at: T0 }],
      [initialRecorderState, { type: "ARM", sessionId: SESSION_ID, at: T0 }],
      [armedState(), { type: "PAUSE", at: T0 }],
      [recordingState(), { type: "RESUME", at: T0 }],
      [recordingState(), { type: "STOPPED", at: T0 }],
      [
        recorderReducer(recordingState(), {
          type: "STOP_REQUEST",
          at: T0,
        }),
        { type: "STOP_REQUEST", at: T0 },
      ],
      [initialRecorderState, { type: "FAIL", message: "nope" }],
    ];

    for (const [state, action] of cases) {
      const next = recorderReducer(state, action);
      expect(next.status).toBe(state.status);
      expect(next.elapsedMs).toBe(state.elapsedMs);
      expect(next.error).toContain("illegal_transition");
    }
  });

  it("cannot record without a granted consent record", () => {
    expect(canRecord(armedState(), null)).toBe(false);
    expect(
      canRecord(armedState(), { ...grantedConsent(), granted: false }),
    ).toBe(false);
    expect(canRecord(armedState(), grantedConsent("other-session"))).toBe(false);
    expect(canRecord(armedState(), grantedConsent())).toBe(true);
    expect(canRecord(recordingState(), grantedConsent())).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Journal / reconciliation
// ---------------------------------------------------------------------------

describe("journal reconciliation", () => {
  it("offers resume for a live session and existing file", async () => {
    const result = await reconcileOnLaunch(journalRow(), {
      getSession: async () => sessionRow(),
      fileExists: async () => true,
    });
    expect(result.kind).toBe("offer_resume");
  });

  it("discards when the session is stopped or deleted", async () => {
    for (const status of ["stopped", "deleted"] as const) {
      const result = await reconcileOnLaunch(journalRow(), {
        getSession: async () => sessionRow({ status }),
        fileExists: async () => true,
      });
      expect(result).toEqual({ kind: "discard_orphan", filePath: FILE_PATH });
    }
  });

  it("discards when the session or audio file is missing", async () => {
    const missingSession = await reconcileOnLaunch(journalRow(), {
      getSession: async () => null,
      fileExists: async () => true,
    });
    expect(missingSession.kind).toBe("discard_orphan");

    const missingFile = await reconcileOnLaunch(journalRow(), {
      getSession: async () => sessionRow(),
      fileExists: async () => false,
    });
    expect(missingFile.kind).toBe("discard_orphan");
  });

  it("returns none without a journal and round-trips JSON", async () => {
    const store = new MemoryJournalStore();
    expect(await loadJournal(store)).toBeNull();
    expect(
      await reconcileOnLaunch(null, {
        getSession: async () => null,
        fileExists: async () => false,
      }),
    ).toEqual({ kind: "none" });

    await saveJournal(store, journalRow());
    expect(await loadJournal(store)).toEqual(journalRow());
    await clearJournal(store);
    expect(await loadJournal(store)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

describe("recorder service", () => {
  it("refuses to start without a granted consent record", async () => {
    const h = createHarness();

    expect(await h.service.start(SESSION_ID)).toBe(false);
    expect(h.port.starts).toBe(0);
    expect(h.service.getState().status).toBe("idle");
    expect(await h.repos.sessions.getSession(SESSION_ID)).toBeNull();
    expect(h.store.raw).toBeNull();

    await grantConsent(h.repos, false);
    expect(await h.service.start(SESSION_ID)).toBe(false);
    expect(h.port.starts).toBe(0);
    expect(h.events.some((event) => event.type === "error")).toBe(true);
  });

  it("creates the Session row and journals every transition", async () => {
    const h = createHarness();
    await grantConsent(h.repos);

    expect(await h.service.start(SESSION_ID)).toBe(true);
    expect(h.service.getState().status).toBe("recording");
    expect(h.port.starts).toBe(1);

    const started = await h.repos.sessions.getSession(SESSION_ID);
    expect(started?.status).toBe("recording");
    expect(started?.audioPath).toBe(FILE_PATH);
    expect((await loadJournal(h.store))?.status).toBe("recording");

    h.clock.t = 1_500;
    await h.service.pause();
    expect(h.port.pauses).toBe(1);
    expect(h.service.getState().elapsedMs).toBe(500);
    expect((await h.repos.sessions.getSession(SESSION_ID))?.status).toBe(
      "paused",
    );
    expect((await loadJournal(h.store))?.status).toBe("paused");

    h.clock.t = 3_000;
    await h.service.resume();
    expect(h.port.resumes).toBe(1);
    expect((await h.repos.sessions.getSession(SESSION_ID))?.status).toBe(
      "recording",
    );

    h.clock.t = 3_500;
    await h.service.stop();
    expect(h.port.stops).toBe(1);
    expect(h.service.getState().status).toBe("stopped");
    expect(h.service.getState().elapsedMs).toBe(1_000);
    expect((await loadJournal(h.store))?.status).toBe("stopped");

    const stopped = await h.repos.sessions.getSession(SESSION_ID);
    expect(stopped?.status).toBe("stopped");
    expect(stopped?.durationMs).toBe(1_000);
    expect(stopped?.endedAt).toBe(3_500);
  });

  it("starts a WAV recording in the configured directory", async () => {
    const h = createHarness();
    await grantConsent(h.repos);

    expect(await h.service.start(SESSION_ID)).toBe(true);
    expect(h.port.lastOptions?.format).toBe("wav");
    expect(h.port.lastOptions?.filePath.endsWith(".wav")).toBe(true);
    expect((await h.repos.sessions.getSession(SESSION_ID))?.audioPath).toBe(
      FILE_PATH,
    );
  });

  it("patches the session audio path when a new file part opens", async () => {
    const h = createHarness();
    await grantConsent(h.repos);
    await h.service.start(SESSION_ID);

    h.port.emitFileChanged("file:///audio/session-1-part2.wav");
    await flush();

    expect((await h.repos.sessions.getSession(SESSION_ID))?.audioPath).toBe(
      "file:///audio/session-1-part2.wav",
    );
  });

  it("persists journal chunk offsets and emits chunk/elapsed events", async () => {
    const h = createHarness();
    await grantConsent(h.repos);
    await h.service.start(SESSION_ID);
    h.clock.t = 2_000;

    h.port.emitChunk({
      data: new Uint8Array(0),
      startMs: 300,
      sampleRate: 16000,
      channels: 1,
    });
    await flush();

    const journal = await loadJournal(h.store);
    expect(journal?.lastChunkStartMs).toBe(300);
    expect(
      h.events.some(
        (event) => event.type === "chunk" && event.chunk.startMs === 300,
      ),
    ).toBe(true);
    expect(
      h.events.some(
        (event) => event.type === "elapsed" && event.elapsedMs === 1_000,
      ),
    ).toBe(true);
  });

  it("deletes journal, audio, segments and session idempotently", async () => {
    const h = createHarness();
    await grantConsent(h.repos);
    await h.service.start(SESSION_ID);
    await h.repos.segments.upsertSegment({
      id: "segment-1",
      sessionId: SESSION_ID,
      index: 0,
      startMs: 0,
      endMs: 100,
      zh: "你好",
      confidence: 0.9,
      source: "mock",
      isFinal: true,
    });
    h.files.existing.add(FILE_PATH);

    await h.service.deleteSession(SESSION_ID);

    expect(await loadJournal(h.store)).toBeNull();
    expect(h.files.deleted).toContain(FILE_PATH);
    expect(await h.repos.segments.listSegments(SESSION_ID)).toEqual([]);
    expect(await h.repos.sessions.getSession(SESSION_ID)).toBeNull();
    expect(h.service.getState().status).toBe("idle");

    await expect(h.service.deleteSession(SESSION_ID)).resolves.toBeUndefined();
  });

  it("offers resume on launch and never resumes silently", async () => {
    const h = createHarness();
    await h.repos.sessions.createSession(sessionRow());
    h.files.existing.add(FILE_PATH);
    await saveJournal(h.store, journalRow({ lastChunkStartMs: 900 }));

    const result: ReconcileResult = await h.service.recoverOnLaunch();

    expect(result.kind).toBe("offer_resume");
    expect(h.service.getState().status).toBe("paused");
    expect(h.service.getState().elapsedMs).toBe(900);
    expect((await h.repos.sessions.getSession(SESSION_ID))?.status).toBe(
      "paused",
    );
    expect(
      h.events.some(
        (event) =>
          event.type === "recovered" && event.outcome === "offer_resume",
      ),
    ).toBe(true);
  });

  it("discards an orphan journal and removes its audio file", async () => {
    const h = createHarness();
    await saveJournal(h.store, journalRow({ filePath: "file:///lost.wav" }));

    const result = await h.service.recoverOnLaunch();

    expect(result).toEqual({
      kind: "discard_orphan",
      filePath: "file:///lost.wav",
    });
    expect(await loadJournal(h.store)).toBeNull();
    expect(h.files.deleted).toContain("file:///lost.wav");
    expect(h.service.getState().status).toBe("idle");
  });

  it("stays quiet when a force-stop finalized the session first", async () => {
    const h = createHarness();
    await grantConsent(h.repos);
    await h.service.start(SESSION_ID);
    h.clock.t = 3_500;

    // The port stop settles only when the test says so, like a device that
    // needs longer than the stop budget. The normal stop and the force-stop
    // both await this one promise.
    let releasePortStop = (): void => undefined;
    const portStop = new Promise<void>((resolve) => {
      releasePortStop = resolve;
    });
    h.port.stop = () => portStop;

    const stopping = h.service.stop();
    expect(h.service.getState().status).toBe("stopping");

    await h.service.forceStop();
    expect(h.service.getState().status).toBe("stopped");

    releasePortStop();
    await stopping;

    // The late port outcome must not turn the finished session into an error.
    expect(h.service.getState().status).toBe("stopped");
    expect(h.service.getState().error).toBeUndefined();
    expect(h.events.some((event) => event.type === "error")).toBe(false);
    const stopped = await h.repos.sessions.getSession(SESSION_ID);
    expect(stopped?.status).toBe("stopped");
    expect(stopped?.endedAt).toBe(3_500);
  });
});
