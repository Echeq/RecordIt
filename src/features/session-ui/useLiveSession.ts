import type { GenerationProgress } from "@/domain/generation-policy";
/**
 * Live-session hook.
 *
 * The hook is a thin adapter: it maps recorder, transcript, translation and
 * language state into the `LiveSessionViewModel` and forwards user actions to
 * the injected ports. Consent gating, engine fallback and elapsed-time math all
 * stay inside the recorder and translation services.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { LecturePackGenerator } from "@/domain/lecturepack-v2";
import type { RawSegment } from "@/features/asr";
import type { RecorderStatus } from "@/features/recorder";
import { StudyPackPipelineError } from "@/features/study-pack";
import type { TargetLang, TranslationMode } from "@/features/translation";
import type { ConsentScope, Segment } from "@/domain/types";

import type { LiveSessionDeps, SegmentStoreLike } from "./ports";
import {
  formatAsrStartError,
  formatTranscriptionError,
} from "./transcription-error";
import type {
  ConsentSelection,
  DegradedReason,
  LiveSessionActions,
  LiveSessionController,
  LiveSessionViewModel,
  StudyPackStatus,
  TranscriptRow,
} from "./types";
import { withTimeout } from "./with-timeout";

/**
 * Hard budget for the transcription stop; Stop must never hang on ASR. It is
 * longer than the web-server adapter's own drain (12 s) so the hook does not
 * cut short the final segment's upload.
 */
const TRANSCRIPT_STOP_TIMEOUT_MS = 15_000;
/** Hard budget for the recorder stop; Stop must never hang on the mic. */
const RECORDER_STOP_TIMEOUT_MS = 5_000;
/**
 * Hard budget for the recorder start; the button must never stay on
 * "Starting…" forever when `port.startRecording`/`acquireMicStream` wedges on
 * a slow device (e.g. phone over an HTTPS tunnel).
 */
const RECORDER_START_TIMEOUT_MS = 10_000;
const RECORDER_START_TIMEOUT_MESSAGE =
  "Recording start timed out on this device.";
/** Retryable-error hint appended once to the timeout message. */
const RECORDER_START_TIMEOUT_HINT =
  " Try again, or use Cloud AI in Settings if your device is low-end.";
const PACK_NO_TRANSCRIPT_MESSAGE =
  "No transcript was captured, so there is nothing to turn into a study pack.";
/**
 * How long to wait before retrying a pack whose transcript was still settling.
 * The final segment's write can land just after the generator read it.
 */
const PACK_NO_SEGMENTS_RETRY_DELAY_MS = 1_200;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Tracks one segment write so pack generation can wait for it. The promise
 * leaves `pending` as soon as it settles, and a failing write never throws.
 */
function trackSegmentWrite(
  store: SegmentStoreLike,
  segment: Segment,
  pending: Set<Promise<Segment>>,
): void {
  let write: Promise<Segment>;
  try {
    write = store.upsertSegment(segment);
  } catch {
    // A store that throws synchronously must not break the ASR listener.
    return;
  }
  const forget = (): void => {
    pending.delete(write);
  };
  pending.add(write);
  // Both outcomes only forget the write: a rejection is handled here and
  // must not surface as an unhandled rejection.
  void write.then(forget, forget);
}

function rowIdFor(segment: RawSegment): string {
  return `seg-${segment.startMs}-${segment.endMs}`;
}

function createSessionId(): string {
  return `session-${Date.now().toString(36)}`;
}

function rowsSorted(rows: readonly TranscriptRow[]): TranscriptRow[] {
  return [...rows].sort((left, right) => left.startMs - right.startMs);
}

const EMPTY_VIEW: LiveSessionViewModel = {
  status: "idle",
  elapsedMs: 0,
  rows: [],
  targetLang: "en",
  translationMode: "auto",
  cloudConsent: false,
  asrLabel: "Chinese ASR",
  transcriptionLoading: false,
  stopPending: false,
  sessionId: "",
  packStatus: "idle",
};

/**
 * Composes the injected ports into the live-session view model.
 *
 * Pass `null` while the default dependency factory is still loading: the hook
 * then returns an idle snapshot and every action becomes a no-op.
 */
export function useLiveSession(
  deps: LiveSessionDeps | null,
): LiveSessionController {
  const [status, setStatus] = useState<RecorderStatus>(
    deps?.recorder.getState().status ?? "idle",
  );
  const [elapsedMs, setElapsedMs] = useState<number>(
    deps?.recorder.getState().elapsedMs ?? 0,
  );
  const [rows, setRows] = useState<TranscriptRow[]>([]);
  const [targetLang, setTargetLang] = useState<TargetLang>(
    deps?.language.get() ?? "en",
  );
  const [translationMode, setTranslationMode] =
    useState<TranslationMode>("auto");
  const [cloudConsent, setCloudConsent] = useState(false);
  const [degraded, setDegraded] = useState<DegradedReason | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [translationError, setTranslationError] = useState<
    string | undefined
  >();
  const [asrUnavailable, setAsrUnavailable] = useState(false);
  const [transcriptionLoading, setTranscriptionLoading] = useState(false);
  const packController = useRef<AbortController | null>(null);
  const [packProgress, setPackProgress] = useState<
    GenerationProgress | undefined
  >();
  useEffect(() => () => packController.current?.abort(), []);
  const [packStatus, setPackStatus] = useState<StudyPackStatus>("idle");
  const [packError, setPackError] = useState<string | undefined>();
  const [packGenerator, setPackGenerator] = useState<
    LecturePackGenerator | undefined
  >();
  /** Mirrors the stop-in-progress ref into the view model. */
  const [stopPending, setStopPending] = useState(false);

  // The session id is fixed for the lifetime of the hook. It lives in state
  // (mirrored into a ref for the callbacks) so the view model can expose it
  // without reading a ref during render.
  const [sessionId] = useState(() => deps?.sessionId ?? createSessionId());
  const sessionIdRef = useRef(sessionId);
  const langRef = useRef<TargetLang>(deps?.language.get() ?? "en");
  const depsRef = useRef<LiveSessionDeps | null>(deps);
  const segmentsRef = useRef(new Map<string, Segment>());
  const segmentIndexRef = useRef(0);
  const rowsRef = useRef<TranscriptRow[]>([]);
  /** Segment writes still in flight; pack generation waits for them. */
  const pendingSegmentWritesRef = useRef(new Set<Promise<Segment>>());
  /** Identifies the current pack generation run; older runs are ignored. */
  const packRunRef = useRef(0);
  /** Marks a stop that is still draining, so a second Stop returns at once. */
  const stopInProgressRef = useRef(false);

  useEffect(() => {
    depsRef.current = deps;
  }, [deps]);

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  /**
   * Returns the pack state to "idle" and invalidates any running generation.
   * An invalidated run can no longer register its pack: its `isCurrent`
   * callback (see `generatePack`) reports `false` from here on.
   */
  const resetPack = useCallback((): void => {
    packRunRef.current += 1;
    setPackStatus("idle");
    setPackError(undefined);
    setPackGenerator(undefined);
  }, []);

  const translateRow = useCallback(
    async (segment: Segment, rowId: string, lang: TargetLang) => {
      const translator = depsRef.current?.translator;
      if (!translator) {
        return;
      }
      try {
        const result = await translator.translateSegment(segment, lang);
        if (langRef.current !== lang) {
          return;
        }
        setRows((current) =>
          current.map((row) =>
            row.id === rowId
              ? {
                  ...row,
                  translation: result.text,
                  translationLane: result.lane,
                  status: "final",
                }
              : row,
          ),
        );
        // A healthy row removes the global provider-error card, and a success
        // proves consent and the model are fine: clear the transient consent /
        // model-missing banner too.
        setTranslationError(undefined);
        setDegraded((current) =>
          current === "cloud_consent_denied" ||
          current === "translation_model_missing"
            ? undefined
            : current,
        );
      } catch (cause) {
        const translationStatus = translator.getStatus();
        if (translationStatus === "blocked_consent") {
          setDegraded("cloud_consent_denied");
        } else if (translationStatus === "degraded") {
          setDegraded("translation_model_missing");
        }
        const providerMessage = translator.getLastError?.() ?? messageOf(cause);
        setTranslationError(`Translation failed: ${providerMessage}`);
        setRows((current) =>
          current.map((row) =>
            row.id === rowId ? { ...row, status: "error" } : row,
          ),
        );
      }
    },
    [],
  );

  // Recorder status, elapsed time and errors.
  useEffect(() => {
    if (!deps) {
      return undefined;
    }

    const sync = (): void => {
      const snapshot = deps.recorder.getState();
      setStatus(snapshot.status);
      setElapsedMs(snapshot.elapsedMs);
      if (snapshot.error !== undefined) {
        setError(snapshot.error);
      }
    };

    sync();
    const unsubscribe = deps.recorder.subscribe((event) => {
      switch (event.type) {
        case "status_changed": {
          setStatus(event.status);
          setElapsedMs(deps.recorder.getState().elapsedMs);
          if (event.status === "recording") {
            setDegraded((current) =>
              current === "recorder_error" ? "recovered" : current,
            );
          }
          break;
        }
        case "elapsed":
          setElapsedMs(event.elapsedMs);
          break;
        case "error":
          setError(event.message);
          setDegraded("recorder_error");
          break;
        case "recovered":
          setDegraded("recovered");
          break;
        default:
          break;
      }
    });

    return unsubscribe;
  }, [deps]);

  // Language store subscription; toggling retranslates every finalized row.
  useEffect(() => {
    if (!deps) {
      return undefined;
    }

    const applyLanguage = (lang: TargetLang): void => {
      langRef.current = lang;
      setTargetLang(lang);
      for (const [rowId, segment] of segmentsRef.current) {
        void translateRow(segment, rowId, lang);
      }
    };

    applyLanguage(deps.language.get());

    return deps.language.subscribe(applyLanguage);
  }, [deps, translateRow]);

  // Coarse translation status -> degraded banner.
  useEffect(() => {
    if (!deps) {
      return undefined;
    }

    return deps.translator.subscribe((translationStatus) => {
      if (translationStatus === "blocked_consent") {
        setDegraded("cloud_consent_denied");
        return;
      }
      if (translationStatus === "degraded") {
        setDegraded("translation_model_missing");
        return;
      }
      if (translationStatus === "on_device" || translationStatus === "cloud") {
        setDegraded((current) =>
          current === "translation_model_missing" ||
          current === "cloud_consent_denied"
            ? undefined
            : current,
        );
      }
    });
  }, [deps]);

  // Provider/engine error text -> global translation error card.
  useEffect(() => {
    if (!deps) {
      return undefined;
    }
    const subscribeError = deps.translator.subscribeError;
    if (!subscribeError) {
      return undefined;
    }
    return subscribeError((message) => {
      setTranslationError(
        message === null ? undefined : `Translation failed: ${message}`,
      );
    });
  }, [deps]);

  // Connectivity probe.
  const offline = deps?.online !== undefined && !deps.online();

  // Raw ASR segments -> rows and translation requests.
  useEffect(() => {
    if (!deps) {
      return undefined;
    }

    return deps.transcript.subscribe((raw) => {
      const rowId = rowIdFor(raw);
      const isFinal = raw.isFinal;

      setRows((current) => {
        const existing = current.find((row) => row.id === rowId);
        if (existing !== undefined) {
          return current.map((row) =>
            row.id === rowId
              ? {
                  ...row,
                  zh: raw.text,
                  status: isFinal ? "final" : "interim",
                }
              : row,
          );
        }
        return [
          ...current,
          {
            id: rowId,
            startMs: raw.startMs,
            zh: raw.text,
            status: isFinal ? "final" : "interim",
          },
        ];
      });

      if (!isFinal) {
        return;
      }

      const segment: Segment = {
        id: rowId,
        sessionId: sessionIdRef.current,
        index: segmentIndexRef.current,
        startMs: raw.startMs,
        endMs: raw.endMs,
        zh: raw.text,
        confidence: raw.confidence,
        source: "on_device",
        isFinal: true,
      };
      segmentIndexRef.current += 1;
      segmentsRef.current.set(rowId, segment);

      const segmentStore = depsRef.current?.segmentStore;
      if (segmentStore !== undefined) {
        trackSegmentWrite(
          segmentStore,
          segment,
          pendingSegmentWritesRef.current,
        );
      }

      void translateRow(segment, rowId, langRef.current);
    });
  }, [deps, translateRow]);

  // ASR runtime failures (permission, network, unsupported) -> banner + detail.
  useEffect(() => {
    if (!deps) {
      return undefined;
    }

    return deps.transcript.subscribeError((asrError) => {
      setError(formatTranscriptionError(asrError));
      setDegraded("asr_unavailable");
    });
  }, [deps]);

  const start = useCallback(async (): Promise<void> => {
    const active = depsRef.current;
    if (!active) {
      return;
    }

    setError(undefined);
    setTranscriptionLoading(true);
    // A new recording starts from a clean pack: the previous session's pack
    // (or a generation still running for it) no longer belongs to the screen.
    resetPack();
    setStopPending(false);

    try {
      const started = await withTimeout(
        active.recorder.start(sessionIdRef.current),
        RECORDER_START_TIMEOUT_MS,
        RECORDER_START_TIMEOUT_MESSAGE,
      );
      if (!started) {
        setError(
          "Recording could not start. Check that consent was accepted and the microphone permission is granted.",
        );
      }
    } catch (cause) {
      const message = messageOf(cause);
      if (message === RECORDER_START_TIMEOUT_MESSAGE) {
        // The recorder port wedged mid-start: force it back to a clean state
        // so the retry is possible, and end the "Starting…" wait immediately
        // with a retryable error instead of hanging forever.
        try {
          await active.recorder.forceStop?.();
        } catch {
          // Best effort: the timeout error below must still surface.
        }
        setTranscriptionLoading(false);
        setError(`${message}${RECORDER_START_TIMEOUT_HINT}`);
      } else {
        setError(message);
      }
      setDegraded("recorder_error");
    }

    // The ASR engine can take seconds to load; it must not block the recorder
    // from starting. Failures surface through the degraded banner, not as a
    // failed session start.
    void active.transcript
      .start(sessionIdRef.current)
      .then(() => {
        setAsrUnavailable(false);
      })
      .catch((cause: unknown) => {
        const asrError =
          cause instanceof Error ? cause : new Error(messageOf(cause));
        setAsrUnavailable(true);
        setDegraded("asr_unavailable");
        setError(formatAsrStartError(asrError));
      })
      .finally(() => {
        setTranscriptionLoading(false);
      });
  }, [resetPack]);

  const arm = useCallback(
    async (consent: ConsentSelection): Promise<void> => {
      const active = depsRef.current;
      if (!active) {
        return;
      }

      setCloudConsent(consent.cloudTranslation);

      if (!consent.record || !consent.transcribe) {
        setError("Recording and transcription consent are required.");
        return;
      }

      // The API transcription pipeline sends audio off-device. The recorder
      // must not arm without the matching consent, even if a caller bypassed
      // the gate and passed a selection without it.
      if (active.cloudTranscription === true && !consent.cloudTranscription) {
        setError(
          "Cloud transcription consent is required for the selected transcription pipeline.",
        );
        return;
      }

      const scopes: ConsentScope[] = ["asr"];
      if (consent.cloudTranscription) {
        scopes.push("transcription_cloud");
      }
      if (consent.cloudTranslation) {
        scopes.push("translation_cloud");
      }
      if (consent.cloudSummary) {
        scopes.push("summary_cloud");
      }

      try {
        await active.consent.grant({
          sessionId: sessionIdRef.current,
          scopes,
          granted: true,
          at: active.now?.() ?? Date.now(),
        });
      } catch (cause) {
        setError(messageOf(cause));
        return;
      }

      // A successful grant of the translation_cloud scope proves the early
      // "cloud consent not granted" failures were transient. Retranslate the
      // rows that errored once, fire-and-forget, so the screen recovers
      // without needing new speech.
      if (consent.cloudTranslation) {
        for (const row of rowsRef.current) {
          if (row.status !== "error") {
            continue;
          }
          const segment = segmentsRef.current.get(row.id);
          if (segment !== undefined) {
            void translateRow(segment, row.id, langRef.current);
          }
        }
      }

      resetPack();
      setStopPending(false);
      await start();
    },
    [start, translateRow, resetPack],
  );

  const pause = useCallback(async (): Promise<void> => {
    const active = depsRef.current;
    if (!active) {
      return;
    }
    try {
      // Transcription stops first so nothing records after the recorder paused.
      active.transcript.pause?.();
      await active.recorder.pause();
    } catch (cause) {
      setError(messageOf(cause));
      setDegraded("recorder_error");
    }
  }, []);

  const resume = useCallback(async (): Promise<void> => {
    const active = depsRef.current;
    if (!active) {
      return;
    }
    try {
      await active.recorder.resume();
      // Transcription restarts only after the recorder is live again.
      active.transcript.resume?.();
    } catch (cause) {
      setError(messageOf(cause));
      setDegraded("recorder_error");
    }
  }, []);

  const generatePack = useCallback(async (): Promise<void> => {
    if (packController.current) return;
    const active = depsRef.current;
    if (!active) {
      return;
    }

    const studyPack = active.studyPack;
    if (!studyPack) {
      // The current dependency set cannot generate packs.
      setPackStatus("unavailable");
      return;
    }

    // Each run gets its own number. A run that gets superseded (by a retry,
    // a new recording or a deleted session) may still finish, but its result
    // is then ignored, and `isCurrent` keeps the port from registering a pack
    // that no longer belongs to the session on screen.
    packController.current = new AbortController();
    setPackProgress(undefined);
    const run = packRunRef.current + 1;
    packRunRef.current = run;
    const sessionId = sessionIdRef.current;
    setPackStatus("generating");
    setPackError(undefined);

    // The job reads the persisted transcript, so every finalized segment
    // must be written (or have failed) before the job starts.
    await Promise.allSettled([...pendingSegmentWritesRef.current]);

    const runGeneration = async () => {
      const { generator } = await studyPack.generate({
        sessionId,
        isCurrent: () => packRunRef.current === run,
        signal: packController.current?.signal,
        onState: setPackProgress,
      });
      return generator;
    };

    try {
      const generator = await runGeneration();
      if (packRunRef.current === run) {
        setPackGenerator(generator);
        setPackStatus("ready");
      }
    } catch (cause) {
      if (packRunRef.current !== run) {
        return;
      }

      // The generator reads the persisted transcript, and the last segment's
      // write may still be settling when Stop fires. Retry a missing
      // transcript once after a short pause instead of dropping the pack; any
      // other failure is reported straight away.
      let failure = cause;
      if (
        failure instanceof StudyPackPipelineError &&
        failure.code === "no_segments"
      ) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, PACK_NO_SEGMENTS_RETRY_DELAY_MS);
        });
        if (packRunRef.current !== run) {
          return;
        }
        try {
          const generator = await runGeneration();
          if (packRunRef.current === run) {
            setPackGenerator(generator);
            setPackStatus("ready");
          }
          return;
        } catch (retryCause) {
          if (packRunRef.current !== run) {
            return;
          }
          failure = retryCause;
        }
      }

      setPackStatus("failed");
      setPackError(
        failure instanceof StudyPackPipelineError &&
          failure.code === "no_segments"
          ? PACK_NO_TRANSCRIPT_MESSAGE
          : `Study pack failed: ${messageOf(failure)}`,
      );
    } finally {
      packController.current = null;
    }
  }, []);

  const stop = useCallback(async (): Promise<void> => {
    const active = depsRef.current;
    if (!active) {
      return;
    }
    // One stop at a time: a Stop pressed again while the transcript is still
    // draining must not run the teardown twice.
    if (stopInProgressRef.current) {
      return;
    }
    stopInProgressRef.current = true;
    try {
      // The transcript drain below can take seconds: the screen must react
      // from the moment Stop is pressed, not only once the recorder stops.
      setStopPending(true);

      // The pack belongs to a session that was really running. A Stop pressed
      // while idle, before arming or after the session already ended must not
      // start (or retry) generation.
      const statusBeforeStop = active.recorder.getState().status;
      const wasRunning =
        statusBeforeStop === "recording" ||
        statusBeforeStop === "paused" ||
        statusBeforeStop === "stopping";

      setTranscriptionLoading(false);

      // Transcription stops first so nothing records after the recorder
      // stopped, and every step races a hard timeout: Stop must never hang in
      // "stopping". Each failure is caught and continued — the force-stop below
      // still ends the session.
      try {
        await withTimeout(
          active.transcript.stop(),
          TRANSCRIPT_STOP_TIMEOUT_MS,
          "Transcription stop timed out",
        );
      } catch {
        // A wedged or already-dead ASR engine must not block the session stop.
      }

      try {
        await withTimeout(
          active.recorder.stop(),
          RECORDER_STOP_TIMEOUT_MS,
          "Recorder stop timed out",
        );
      } catch {
        // A wedged recorder port must not block the session stop either.
      } finally {
        // Force the final state so the UI always leaves "stopping", even when
        // the port ignored its stop request.
        try {
          await active.recorder.forceStop?.();
        } catch {
          // Best effort: the session must end regardless of port failures.
        }
        // Both consumers are done: close the shared mic stream. The next
        // session re-acquires it (a fresh permission prompt if needed).
        try {
          depsRef.current?.releaseMic?.();
        } catch {
          // Releasing the mic must never fail the stop.
        }
      }

      // The recorder is stopped, so Stop returns now: the pack can take a long
      // time and is generated afterwards. `generatePack` never rejects, so the
      // fire-and-forget call leaves nothing unhandled.
      if (wasRunning) {
        void generatePack();
      }
    } finally {
      // The recorder has stopped: the recorder status drives the screen again.
      stopInProgressRef.current = false;
      setStopPending(false);
    }
  }, [generatePack]);

  const deleteSession = useCallback(async (): Promise<void> => {
    packController.current?.abort();
    const active = depsRef.current;
    if (!active) {
      return;
    }

    setTranscriptionLoading(false);

    try {
      await active.transcript.stop();
    } catch {
      // Deletion must proceed even when ASR is already stopped.
    }

    try {
      await active.recorder.deleteSession(sessionIdRef.current);
    } catch (cause) {
      setError(messageOf(cause));
      setDegraded("recorder_error");
      return;
    }

    // A generation still running for the deleted session is invalidated
    // here: the port is told through `isCurrent` and never registers its
    // late result, so nothing else needs to be cleaned up when it settles.
    resetPack();

    segmentsRef.current.clear();
    segmentIndexRef.current = 0;
    setRows([]);
    setElapsedMs(0);
    setCloudConsent(false);
    setDegraded(undefined);
    setError(undefined);
    setTranslationError(undefined);

    // The session's pack goes with the session.
    try {
      active.studyPack?.discard(sessionIdRef.current);
    } catch {
      // Discarding the pack must never fail the deletion.
    }

    // Deletion ends the session for good: close the shared mic stream too.
    try {
      depsRef.current?.releaseMic?.();
    } catch {
      // Releasing the mic must never fail the deletion.
    }
  }, [resetPack]);

  const toggleLang = useCallback((): void => {
    // en→zh has a single supported target lane: the control must not switch
    // the target to en/es, which would be an unsupported pair.
    if (langRef.current === "zh") {
      return;
    }
    depsRef.current?.language.toggle();
  }, []);

  const setMode = useCallback((mode: TranslationMode): void => {
    setTranslationMode(mode);
    depsRef.current?.setTranslationMode?.(mode);
  }, []);

  const actions = useMemo<LiveSessionActions>(
    () => ({
      arm,
      start,
      pause,
      resume,
      stop,
      toggleLang,
      setMode,
      generatePack,
      cancelPack: () => packController.current?.abort(),
      deleteSession,
    }),
    [
      arm,
      start,
      pause,
      resume,
      stop,
      toggleLang,
      setMode,
      generatePack,

      deleteSession,
    ],
  );

  if (deps === null) {
    return { ...EMPTY_VIEW, actions };
  }

  return {
    status,
    elapsedMs,
    rows: rowsSorted(rows),
    targetLang,
    translationMode,
    degraded: degraded ?? (offline ? "offline" : undefined),
    cloudConsent,
    asrLabel: asrUnavailable
      ? "ASR unavailable"
      : (deps.asrLabel ?? "Chinese ASR"),
    transcriptionLoading,
    stopPending,
    error,
    translationError,
    sessionId,
    packStatus,
    packError,
    packGenerator,
    packProgress,
    actions,
  };
}
