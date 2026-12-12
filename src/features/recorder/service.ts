/**
 * Recorder service: the single owner of the microphone.
 *
 * It wires the pure reducer, the hardware port and the crash journal together,
 * keeps domain rows in sync, and emits events to subscribers. All time reads go
 * through the injected `now` clock and all persistence goes through ports, so
 * the whole service is testable in Node with fakes.
 */

import type {
  ConsentRepository,
  SegmentRepository,
  SessionRepository,
} from "@/domain/repositories";
import type { Platform, Session, TargetLanguage } from "@/domain/types";

import {
  clearJournal,
  loadJournal,
  reconcileOnLaunch,
  saveJournal,
  type Journal,
  type JournalStore,
  type ReconcileResult,
} from "./journal";
import {
  canRecord,
  currentElapsedMs,
  initialRecorderState,
  recorderReducer,
  type RecorderAction,
  type RecorderState,
} from "./state-machine";
import type {
  PcmChunk,
  RecorderEvent,
  RecorderOptions,
  RecorderPort,
} from "./types";

/** Filesystem side effects the service needs outside of the journal store. */
export interface RecorderFilePort {
  exists(filePath: string): Promise<boolean>;
  delete(filePath: string): Promise<void>;
}

export interface RecorderServiceOptions {
  readonly port: RecorderPort;
  readonly journalStore: JournalStore;
  readonly sessions: SessionRepository;
  readonly consents: ConsentRepository;
  readonly segments?: SegmentRepository;
  readonly files?: RecorderFilePort;
  readonly now?: () => number;
  readonly recordingsDir?: string;
  readonly platform?: Platform;
  readonly targetLanguage?: TargetLanguage;
  readonly sourceLanguage?: "zh" | "en";
  readonly studyPackLanguage?: "zh" | "en";
  readonly asrEngine?: string;
}

export interface RecorderService {
  getState(): RecorderState;
  subscribe(listener: (event: RecorderEvent) => void): () => void;
  /** Grants/arms/starts in one operation. Returns false when refused. */
  start(sessionId: string): Promise<boolean>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  /** Forces a session stuck in "stopping" into "stopped". No-op otherwise. */
  forceStop(): Promise<void>;
  /** Idempotent: clears journal, audio, segments and the session row. */
  deleteSession(sessionId: string): Promise<void>;
  /** Classifies a journal left by a previous process. Never auto-resumes. */
  recoverOnLaunch(): Promise<ReconcileResult>;
  dispose(): Promise<void>;
}

const NOOP_FILES: RecorderFilePort = {
  async exists() {
    return true;
  },
  async delete() {
    return undefined;
  },
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createRecorderService(
  options: RecorderServiceOptions,
): RecorderService {
  const now = options.now ?? Date.now;
  const files = options.files ?? NOOP_FILES;
  const recordingsDir = (options.recordingsDir ?? "file:///recordings").replace(
    /\/+$/,
    "",
  );
  const platform = options.platform ?? "ios";
  const targetLanguage = options.targetLanguage ?? "en";
  const asrEngine = options.asrEngine ?? "pending";

  let state: RecorderState = initialRecorderState;
  let consentId = "";
  let lastChunkStartMs = 0;
  let lastFinalizedSegmentIndex = 0;
  /** Offset added to port-relative PCM timestamps after crash recovery. */
  let chunkBaseMs = 0;
  /** Whether the hardware port currently has an open recording. */
  let portActive = false;

  const listeners = new Set<(event: RecorderEvent) => void>();

  function filePathFor(sessionId: string): string {
    return `${recordingsDir}/${sessionId}.wav`;
  }

  function emit(event: RecorderEvent): void {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // A broken subscriber must not stop recording.
      }
    }
  }

  function emitError(message: string): void {
    emit({ type: "error", message });
  }

  function buildJournal(): Journal | null {
    if (state.sessionId === undefined) {
      return null;
    }
    return {
      sessionId: state.sessionId,
      filePath: filePathFor(state.sessionId),
      lastChunkStartMs,
      lastFinalizedSegmentIndex,
      status: state.status,
      updatedAt: now(),
      consentId,
    };
  }

  async function persistJournal(): Promise<void> {
    const journal = buildJournal();
    if (journal === null) {
      return;
    }
    await saveJournal(options.journalStore, journal);
  }

  async function dispatch(action: RecorderAction): Promise<RecorderState> {
    state = recorderReducer(state, action);
    emit({
      type: "status_changed",
      status: state.status,
      sessionId: state.sessionId,
    });
    if (state.error !== undefined) {
      emitError(state.error);
    }
    await persistJournal();
    return state;
  }

  async function patchSession(
    patch: Partial<
      Pick<Session, "status" | "endedAt" | "durationMs" | "audioPath">
    >,
  ): Promise<void> {
    if (state.sessionId === undefined) {
      return;
    }
    await options.sessions.updateSession(state.sessionId, patch);
  }

  async function fail(error: unknown): Promise<void> {
    const message = messageOf(error);
    if (state.status !== "idle") {
      await dispatch({ type: "FAIL", message, at: now() });
    }
    emitError(message);
  }

  function handleChunk(chunk: PcmChunk): void {
    if (state.sessionId === undefined) {
      return;
    }
    const absoluteStartMs = chunkBaseMs + chunk.startMs;
    lastChunkStartMs = Math.max(lastChunkStartMs, absoluteStartMs);
    emit({
      type: "chunk",
      chunk: { ...chunk, startMs: absoluteStartMs },
    });
    emit({
      type: "elapsed",
      elapsedMs: currentElapsedMs(state, now()),
    });
    void persistJournal().catch(() => undefined);
  }

  function handleLevel(level: number): void {
    if (state.status === "recording") {
      emit({ type: "level", level });
    }
  }

  function handleFileChanged(filePath: string): void {
    // Pausing closes a WAV part and resuming opens the next one; the session
    // row must point at the part currently being written.
    void patchSession({ audioPath: filePath }).catch(() => undefined);
  }

  const unsubscribeChunk = options.port.onPcmChunk(handleChunk);
  const unsubscribeLevel = options.port.onLevel(handleLevel);
  const unsubscribeFile =
    options.port.onRecordingFileChanged(handleFileChanged);

  async function start(sessionId: string): Promise<boolean> {
    const consent = await options.consents.getConsentBySession(sessionId);
    if (consent === null || !consent.granted) {
      emitError("Consent is required before recording");
      return false;
    }

    if (state.status !== "idle") {
      if (state.status !== "stopped" && state.status !== "error") {
        emitError("A recording is already in progress");
        return false;
      }
      await dispatch({ type: "RESET" });
    }

    const granted = await options.port.requestPermission();
    if (!granted) {
      emitError("Microphone permission was denied");
      return false;
    }

    const at = now();
    await dispatch({ type: "CONSENT_GRANTED", sessionId, at });
    await dispatch({ type: "ARM", sessionId, at });
    if (!canRecord(state, consent)) {
      emitError("Consent does not match the recording session");
      await dispatch({ type: "RESET" });
      return false;
    }

    const existing = await options.sessions.getSession(sessionId);
    if (existing !== null && existing.status === "deleted") {
      emitError("Cannot record a deleted session");
      await dispatch({ type: "RESET" });
      return false;
    }

    consentId = consent.id;
    lastChunkStartMs = 0;
    lastFinalizedSegmentIndex = 0;
    chunkBaseMs = 0;

    const filePath = filePathFor(sessionId);
    const startedAt = existing?.startedAt ?? at;
    if (existing === null) {
      await options.sessions.createSession({
        id: sessionId,
        startedAt,
        status: "armed",
        platform,
        asrEngine,
        targetLanguage,
        sourceLanguage: options.sourceLanguage,
        studyPackLanguage: options.studyPackLanguage,
        audioPath: filePath,
        packStatus: "none",
      });
    } else {
      await options.sessions.updateSession(sessionId, {
        status: "armed",
        audioPath: filePath,
        endedAt: undefined,
        durationMs: undefined,
      });
    }

    await dispatch({ type: "START", at });

    const recorderOptions: RecorderOptions = {
      sampleRate: 16000,
      channels: 1,
      filePath,
      format: "wav",
    };
    try {
      await options.port.startRecording(recorderOptions);
      portActive = true;
    } catch (error) {
      // The adapter may have opened native resources before failing; stopping
      // is best-effort and must not replace the original error.
      await options.port.stop().catch(() => undefined);
      portActive = false;
      await options.sessions.updateSession(sessionId, {
        status: "stopped",
        endedAt: now(),
      });
      await fail(error);
      return false;
    }

    await patchSession({ status: "recording" });
    return true;
  }

  async function pause(): Promise<void> {
    if (state.status !== "recording" || !portActive) {
      emitError("Pause is only valid while recording");
      return;
    }
    try {
      await options.port.pause();
    } catch (error) {
      await fail(error);
      return;
    }
    await dispatch({ type: "PAUSE", at: now() });
    emit({ type: "elapsed", elapsedMs: state.elapsedMs });
    await patchSession({ status: "paused" });
  }

  async function resume(): Promise<void> {
    if (state.status !== "paused") {
      emitError("Resume is only valid while paused");
      return;
    }
    if (state.sessionId === undefined) {
      emitError("No session to resume");
      return;
    }
    const consent = await options.consents.getConsentBySession(state.sessionId);
    if (consent === null || !consent.granted) {
      emitError("Consent is required to resume recording");
      return;
    }

    // After crash recovery the hardware port is closed, so reopening it is the
    // resume path. The journal keeps media time continuous through chunkBaseMs.
    try {
      if (portActive) {
        await options.port.resume();
      } else {
        await options.port.startRecording({
          sampleRate: 16000,
          channels: 1,
          filePath: filePathFor(state.sessionId),
          format: "wav",
        });
        portActive = true;
      }
    } catch (error) {
      await fail(error);
      return;
    }

    await dispatch({ type: "RESUME", at: now() });
    await patchSession({ status: "recording" });
  }

  async function stop(): Promise<void> {
    if (state.status !== "recording" && state.status !== "paused") {
      emitError("Stop is only valid while recording or paused");
      return;
    }
    await dispatch({ type: "STOP_REQUEST", at: now() });
    let portError: unknown;
    let portFailed = false;
    try {
      await options.port.stop();
    } catch (error) {
      portError = error;
      portFailed = true;
    }
    portActive = false;
    // A force-stop may have finalized the session while the port was still
    // stopping: that "stopped" is final, so this path must stay quiet. The
    // alias defeats the narrowing left by the guard at the top of `stop`.
    const current: RecorderState = state;
    if (current.status === "stopped") {
      return;
    }
    if (portFailed) {
      await fail(portError);
      return;
    }
    await dispatch({ type: "STOPPED", at: now() });
    emit({ type: "elapsed", elapsedMs: state.elapsedMs });
    await patchSession({
      status: "stopped",
      endedAt: now(),
      durationMs: state.elapsedMs,
    });
  }

  /**
   * Final-state path for a stop that never completed: the port already had
   * its chance to stop, so this never waits on it again — it fires the stop
   * best-effort and dispatches `STOPPED` right away, so the UI always leaves
   * "stopping" even when the port hung on its own stop request.
   */
  async function forceStop(): Promise<void> {
    if (state.status !== "stopping") {
      return;
    }
    void options.port.stop().catch(() => undefined);
    portActive = false;
    try {
      await dispatch({ type: "STOPPED", at: now() });
      emit({ type: "elapsed", elapsedMs: state.elapsedMs });
      await patchSession({
        status: "stopped",
        endedAt: now(),
        durationMs: state.elapsedMs,
      });
    } catch {
      // Persistence failures must not keep the session in "stopping".
    }
  }

  async function deleteSession(sessionId: string): Promise<void> {
    if (
      state.sessionId === sessionId &&
      (state.status === "recording" || state.status === "paused")
    ) {
      await dispatch({ type: "STOP_REQUEST", at: now() });
    }
    if (state.sessionId === sessionId && state.status === "stopping") {
      try {
        await options.port.stop();
      } catch {
        // Best-effort: deletion must proceed even if the device is unhealthy.
      }
      portActive = false;
      await dispatch({ type: "STOPPED", at: now() });
    }

    const journal = await loadJournal(options.journalStore).catch(() => null);
    if (journal !== null && journal.sessionId === sessionId) {
      await files.delete(journal.filePath).catch(() => undefined);
      await clearJournal(options.journalStore).catch(() => undefined);
    }

    const session = await options.sessions
      .getSession(sessionId)
      .catch(() => null);
    const audioPath = session?.audioPath ?? filePathFor(sessionId);
    await files.delete(audioPath).catch(() => undefined);

    if (options.segments !== undefined) {
      await options.segments
        .deleteSegmentsBySession(sessionId)
        .catch(() => undefined);
    }
    await options.sessions.deleteSession(sessionId);

    if (state.sessionId === sessionId) {
      await dispatch({ type: "RESET" });
      consentId = "";
      lastChunkStartMs = 0;
      lastFinalizedSegmentIndex = 0;
      chunkBaseMs = 0;
    }
  }

  async function recoverOnLaunch(): Promise<ReconcileResult> {
    const journal = await loadJournal(options.journalStore);
    const result = await reconcileOnLaunch(journal, {
      getSession: (sessionId) => options.sessions.getSession(sessionId),
      fileExists: (filePath) => files.exists(filePath),
    });

    if (result.kind === "offer_resume") {
      consentId = result.journal.consentId;
      lastChunkStartMs = result.journal.lastChunkStartMs;
      lastFinalizedSegmentIndex = result.journal.lastFinalizedSegmentIndex;
      chunkBaseMs = result.journal.lastChunkStartMs;
      await dispatch({
        type: "RECOVER",
        sessionId: result.journal.sessionId,
        elapsedMs: result.journal.lastChunkStartMs,
        at: now(),
      });
      // Crash recovery surfaces the session as paused so nothing records until
      // the learner explicitly resumes.
      await options.sessions
        .updateSession(result.journal.sessionId, { status: "paused" })
        .catch(() => undefined);
      emit({
        type: "recovered",
        outcome: "offer_resume",
        sessionId: result.journal.sessionId,
        filePath: result.journal.filePath,
      });
      return result;
    }

    if (result.kind === "discard_orphan") {
      await files.delete(result.filePath).catch(() => undefined);
      await clearJournal(options.journalStore).catch(() => undefined);
      emit({
        type: "recovered",
        outcome: "discard_orphan",
        sessionId: journal?.sessionId,
        filePath: result.filePath,
      });
      return result;
    }

    emit({ type: "recovered", outcome: "none" });
    return result;
  }

  async function dispose(): Promise<void> {
    unsubscribeChunk();
    unsubscribeLevel();
    unsubscribeFile();
    listeners.clear();
    await options.port.dispose();
  }

  return {
    getState() {
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    pause,
    resume,
    stop,
    forceStop,
    deleteSession,
    recoverOnLaunch,
    dispose,
  };
}
