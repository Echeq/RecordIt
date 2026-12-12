/**
 * Language selection store and the translation coordinator.
 *
 * The language store is a tiny pure reducer + observable so the UI can read
 * and toggle the target lane (English by default, Spanish on demand).
 *
 * The coordinator owns the mutable runtime around the pure policy: it probes
 * engines, tracks latency and confidence, consults the consent provider,
 * persists results and emits a coarse status.
 */

import type {
  ConsentScope,
  Segment,
  TranslationLane,
} from "../../domain/types";
import type { TranslationRepository } from "../../domain/repositories";
import { ConfidenceTracker, LatencyTracker, decideEngine } from "./policy";
import { isSupportedPair } from "./types";
import type {
  SourceLang,
  TargetLang,
  TranslationEngine,
  TranslationMode,
  TranslationResult,
  TranslationStatus,
} from "./types";

/** Consent lookup, either as a function or as a provider object. */
export type ConsentProvider =
  | ((scope: ConsentScope, sessionId: string) => boolean | Promise<boolean>)
  | {
      hasConsent(
        scope: ConsentScope,
        sessionId: string,
      ): boolean | Promise<boolean>;
    };

/** Raised when the policy blocks a translation or no engine can serve it. */
export class TranslationUnavailableError extends Error {
  readonly status: TranslationStatus;

  constructor(status: TranslationStatus, message: string) {
    super(message);
    this.name = "TranslationUnavailableError";
    this.status = status;
  }
}

/** Options accepted by `createTranslationCoordinator`. */
export interface TranslationCoordinatorOptions {
  readonly mlkit: TranslationEngine | null;
  readonly cloud: TranslationEngine | null;
  readonly mock: TranslationEngine;
  readonly repo: TranslationRepository;
  readonly clock?: () => number;
  readonly consentProvider?: ConsentProvider;
  readonly mode?: TranslationMode | (() => TranslationMode);
  readonly online?: boolean | (() => boolean);
  readonly userWantsHighQuality?: boolean | (() => boolean);
  /** Demo escape hatch: bypass the policy and use the mock engine. */
  readonly forceMock?: boolean | (() => boolean);
  /** Language of the transcript being translated. Defaults to `"zh"`. */
  readonly sourceLanguage?: SourceLang;
}

/** Public coordinator surface. */
export interface TranslationCoordinator {
  translateSegment(
    segment: Segment,
    lang: TargetLang,
  ): Promise<TranslationResult>;
  retranslateHighQuality(
    segment: Segment,
    lang: TargetLang,
  ): Promise<TranslationResult>;
  getStatus(): TranslationStatus;
  subscribe(listener: (status: TranslationStatus) => void): () => void;
  /**
   * Provider/engine message from the last failed translation, or `null` when
   * the last translation succeeded. The UI surfaces this verbatim so a real
   * error (for example a provider 401) is not hidden behind a generic banner.
   */
  getLastError(): string | null;
  /** Subscribes to the last translation error; `null` clears it. */
  subscribeError(listener: (message: string | null) => void): () => void;
}

/** Language state and actions. */
export interface LanguageState {
  readonly target: TargetLang;
}

/** Actions accepted by the language reducer. */
export type LanguageAction =
  | { readonly type: "toggle" }
  | { readonly type: "set"; readonly lang: TargetLang };

/** Pure language reducer. */
export function languageReducer(
  state: LanguageState,
  action: LanguageAction,
): LanguageState {
  switch (action.type) {
    case "toggle":
      return { target: state.target === "en" ? "es" : "en" };
    case "set":
      return { target: action.lang };
    default:
      return state;
  }
}

/** Observable language store. */
export interface LanguageStore {
  get(): TargetLang;
  getState(): LanguageState;
  toggle(): TargetLang;
  set(lang: TargetLang): TargetLang;
  subscribe(listener: (lang: TargetLang) => void): () => void;
}

/** Creates a language store that defaults to English. */
export function createLanguageState(initial: TargetLang = "en"): LanguageStore {
  let state: LanguageState = { target: initial };
  const listeners = new Set<(lang: TargetLang) => void>();

  const emit = (): void => {
    for (const listener of listeners) {
      listener(state.target);
    }
  };

  const dispatch = (action: LanguageAction): TargetLang => {
    const next = languageReducer(state, action);
    if (next.target !== state.target) {
      state = next;
      emit();
    }
    return state.target;
  };

  return {
    get: () => state.target,
    getState: () => state,
    toggle: () => dispatch({ type: "toggle" }),
    set: (lang: TargetLang) => dispatch({ type: "set", lang }),
    subscribe: (listener: (lang: TargetLang) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function resolveValue<T>(value: T | (() => T)): T {
  return typeof value === "function" ? (value as () => T)() : value;
}

async function resolveConsent(
  provider: ConsentProvider | undefined,
  scope: ConsentScope,
  sessionId: string,
): Promise<boolean> {
  if (!provider) {
    return false;
  }
  try {
    const value =
      typeof provider === "function"
        ? provider(scope, sessionId)
        : provider.hasConsent(scope, sessionId);
    return Boolean(await value);
  } catch {
    return false;
  }
}

function translationId(segmentId: string, lang: TargetLang): string {
  return `${segmentId}:${lang}`;
}

async function engineCapabilities(
  engine: TranslationEngine | null,
  lang: TargetLang,
  source: SourceLang = "zh",
): Promise<{ hasModel: boolean; supportsPair: boolean }> {
  if (!engine) {
    return { hasModel: false, supportsPair: false };
  }
  try {
    const caps = await engine.capabilities(lang, source);
    return { hasModel: caps.hasModel, supportsPair: caps.supportsPair };
  } catch {
    return { hasModel: false, supportsPair: false };
  }
}

/** Creates the coordinator that runs the policy and persists results. */
export function createTranslationCoordinator(
  options: TranslationCoordinatorOptions,
): TranslationCoordinator {
  const {
    mlkit,
    cloud,
    mock,
    repo,
    clock = () => Date.now(),
    consentProvider,
  } = options;

  const modeOption = options.mode ?? "auto";
  const onlineOption = options.online ?? true;
  const highQualityOption = options.userWantsHighQuality ?? false;
  const forceMockOption = options.forceMock ?? false;
  const sourceLanguage = options.sourceLanguage ?? "zh";

  const latencyTracker = new LatencyTracker();
  const confidenceTracker = new ConfidenceTracker();
  const statusListeners = new Set<(status: TranslationStatus) => void>();
  const errorListeners = new Set<(message: string | null) => void>();

  let status: TranslationStatus = "idle";
  let lastError: string | null = null;

  const setStatus = (next: TranslationStatus): void => {
    if (next === status) {
      return;
    }
    status = next;
    for (const listener of statusListeners) {
      listener(status);
    }
  };

  const setLastError = (next: string | null): void => {
    if (next === lastError) {
      return;
    }
    lastError = next;
    for (const listener of errorListeners) {
      listener(lastError);
    }
  };

  const messageOf = (error: unknown, fallback: string): string =>
    error instanceof Error && error.message.length > 0
      ? error.message
      : fallback;

  const persist = async (
    lane: TranslationLane,
    segment: Segment,
    lang: TargetLang,
    text: string,
    confidence: number,
    createdAt: number,
  ): Promise<TranslationResult> => {
    const result: TranslationResult = {
      segmentId: segment.id,
      lang,
      text,
      lane,
      confidence,
      createdAt,
    };
    await repo.upsertTranslation({
      id: translationId(segment.id, lang),
      segmentId: segment.id,
      lang,
      text,
      lane: result.lane,
      confidence,
      createdAt,
    });
    return result;
  };

  const runEngine = async (
    engine: TranslationEngine,
    segment: Segment,
    lang: TargetLang,
    finalStatus: TranslationStatus,
  ): Promise<TranslationResult> => {
    const started = clock();
    const output = await engine.translate(segment.zh, lang, sourceLanguage);
    latencyTracker.record(Math.max(0, clock() - started));
    confidenceTracker.record(output.confidence);
    const result = await persist(
      output.lane ?? (engine.lane as TranslationLane),
      segment,
      lang,
      output.text,
      output.confidence,
      clock(),
    );
    setStatus(finalStatus);
    // A successful translation clears the last provider/engine error so a
    // later healthy row removes the global error card.
    setLastError(null);
    return result;
  };

  const fail = (message: string, status: TranslationStatus): void => {
    setLastError(message);
    setStatus(status);
  };

  const assertFinal = (segment: Segment): void => {
    if (!segment.isFinal) {
      throw new Error("Only finalized segments can be translated");
    }
  };

  const assertPair = (lang: TargetLang): void => {
    if (!isSupportedPair(sourceLanguage, lang)) {
      const message = `Unsupported language pair ${sourceLanguage}->${lang}`;
      fail(message, "error");
      throw new TranslationUnavailableError("error", message);
    }
  };

  const cloudAllowed = async (sessionId: string): Promise<boolean> => {
    const consent = await resolveConsent(
      consentProvider,
      "translation_cloud",
      sessionId,
    );
    return consent && resolveValue(onlineOption);
  };

  const translateSegment = async (
    segment: Segment,
    lang: TargetLang,
  ): Promise<TranslationResult> => {
    assertFinal(segment);
    if (sourceLanguage === lang)
      return {
        segmentId: segment.id,
        lang,
        text: segment.zh,
        lane: "on_device",
        confidence: 1,
        createdAt: Date.now(),
      };
    assertPair(lang);
    setStatus("translating");

    if (resolveValue(forceMockOption)) {
      return runEngine(mock, segment, lang, "degraded");
    }

    const [caps, consent, online] = await Promise.all([
      engineCapabilities(mlkit, lang, sourceLanguage),
      resolveConsent(consentProvider, "translation_cloud", segment.sessionId),
      Promise.resolve(resolveValue(onlineOption)),
    ]);

    const decision = decideEngine({
      mode: resolveValue(modeOption),
      sourceLanguage,
      targetLanguage: lang,
      hasOnDeviceModel: caps.hasModel,
      supportsPair: caps.supportsPair,
      p95LatencyMs: latencyTracker.p95(),
      consecutiveLowConfidence: confidenceTracker.consecutiveBelow(),
      userWantsHighQuality: resolveValue(highQualityOption),
      cloudConsentGranted: consent,
      online,
    });

    if (decision.engine === "none") {
      fail(decision.reason, decision.status);
      throw new TranslationUnavailableError(decision.status, decision.reason);
    }

    if (decision.engine === "on_device") {
      if (!mlkit) {
        fail("on-device engine is not configured", decision.status);
        throw new TranslationUnavailableError(
          decision.status,
          "on-device engine is not configured",
        );
      }
      try {
        return await runEngine(
          mlkit,
          segment,
          lang,
          decision.status === "degraded" ? "degraded" : "on_device",
        );
      } catch (error) {
        if (cloud && consent && online) {
          return runEngine(cloud, segment, lang, "cloud");
        }
        const message = messageOf(error, "on-device translation failed");
        fail(message, "error");
        throw error instanceof Error ? error : new Error(message);
      }
    }

    if (!cloud) {
      fail("cloud engine is not configured", "degraded");
      throw new TranslationUnavailableError(
        "degraded",
        "cloud engine is not configured",
      );
    }

    try {
      return await runEngine(cloud, segment, lang, "cloud");
    } catch (error) {
      const message = messageOf(error, "cloud translation failed");
      fail(message, "error");
      throw error instanceof Error ? error : new Error(message);
    }
  };

  const retranslateHighQuality = async (
    segment: Segment,
    lang: TargetLang,
  ): Promise<TranslationResult> => {
    assertFinal(segment);
    if (sourceLanguage === lang)
      return {
        segmentId: segment.id,
        lang,
        text: segment.zh,
        lane: "on_device",
        confidence: 1,
        createdAt: Date.now(),
      };
    assertPair(lang);
    setStatus("translating");

    if (!cloud) {
      fail("cloud engine is not configured", "degraded");
      throw new TranslationUnavailableError(
        "degraded",
        "cloud engine is not configured",
      );
    }

    if (!(await cloudAllowed(segment.sessionId))) {
      const consent = await resolveConsent(
        consentProvider,
        "translation_cloud",
        segment.sessionId,
      );
      const blocked = consent
        ? "offline"
        : "cloud translation consent not granted";
      const next: TranslationStatus = consent ? "degraded" : "blocked_consent";
      fail(blocked, next);
      throw new TranslationUnavailableError(next, blocked);
    }

    try {
      return await runEngine(cloud, segment, lang, "cloud");
    } catch (error) {
      const message = messageOf(error, "cloud translation failed");
      fail(message, "error");
      throw error instanceof Error ? error : new Error(message);
    }
  };

  return {
    translateSegment,
    retranslateHighQuality,
    getStatus: () => status,
    subscribe: (listener: (status: TranslationStatus) => void) => {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    getLastError: () => lastError,
    subscribeError: (listener: (message: string | null) => void) => {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
  };
}

/** Human-readable lane label for the UI. */
export function laneLabel(
  lane: TranslationLane,
): "On-device" | "Cloud" | "Mock" {
  switch (lane) {
    case "on_device":
      return "On-device";
    case "cloud":
      return "Cloud";
    case "mock":
      return "Mock";
  }
}
