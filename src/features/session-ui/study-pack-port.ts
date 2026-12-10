/**
 * Study-pack port for the live session.
 *
 * Bridges a finished recording and the post-class study-pack pipeline without
 * touching React or native modules. The port reads the persisted consent,
 * runs the cloud provider only when the API translation pipeline is selected,
 * the learner consented to cloud summaries and the companion proxy is not in
 * stub mode, and otherwise runs the on-device extractive provider. A proxy
 * without a provider key answers `GET /health` with `mode: "stub"` and would
 * return a canned pack that was not generated from the lecture, so that mode
 * sends the session straight to the on-device provider. A cloud run that
 * fails for a recoverable reason (an unreachable provider or unusable output)
 * is redone on-device instead of surfacing an error.
 */

import type { LecturePackV2 } from "@/domain/lecturepack-v2";
import type { Repositories } from "@/domain/repositories";
import type { ConsentScope, SourceLanguage } from "@/domain/types";
import type {
  ChunkStore,
  PipelineResult,
  StudyPackErrorCode,
} from "@/features/study-pack";
import {
  CloudStudyPackProvider,
  LocalExtractiveProvider,
  StudyPackPipelineError,
  computePayloadHash,
  runStudyPackJob,
} from "@/features/study-pack";
import {
  removeStudyPack,
  setLatestStudyPack,
} from "@/features/study-pack-ui/registry";
import type { TranslationMode } from "@/features/translation";

import type {
  StudyPackGenerateResult,
  StudyPackPort,
} from "./ports";

/**
 * Picks the study-pack generator for a session.
 *
 * The cloud provider runs only when the API translation pipeline is selected
 * and the learner consented to cloud summaries; every other combination uses
 * the on-device provider.
 */
export function selectStudyPackGenerator(
  translationMode: TranslationMode,
  hasSummaryConsent: boolean,
): "cloud" | "local" {
  return translationMode === "cloud" && hasSummaryConsent
    ? "cloud"
    : "local";
}

/** Dependencies of the study-pack port. */
export interface StudyPackPortOptions {
  readonly repos: Repositories;
  /** Reads the current translation pipeline mode. */
  readonly translationMode: () => TranslationMode;
  /** Companion proxy origin; empty string means same origin. */
  readonly baseUrl: string;
  readonly chunkStore: ChunkStore;
  readonly sourceLanguage: SourceLanguage;
  /** Injected for tests; defaults to the global fetch. */
  readonly fetchImpl?: typeof fetch;
  /** Receives each finished pack; defaults to registering it as a live pack. */
  readonly register?: (pack: LecturePackV2) => void;
  /** Called by discard; defaults to removing the session's registered pack. */
  readonly unregister?: (sessionId: string) => void;
}

/** Cloud pipeline failures that are redone with the on-device provider. */
const CLOUD_FALLBACK_CODES: ReadonlySet<StudyPackErrorCode> = new Set([
  "provider_http_error",
  "provider_network_error",
  "provider_invalid_payload",
  "invalid_reduced_pack",
]);

function isCloudFallback(error: unknown): boolean {
  return (
    error instanceof StudyPackPipelineError &&
    CLOUD_FALLBACK_CODES.has(error.code)
  );
}

/**
 * Asks the companion proxy whether a cloud run can produce a real pack.
 *
 * Only an explicit `mode: "stub"` answer from `GET /health` resolves to
 * `false`: a proxy in stub mode has no provider key and would return a canned
 * pack. A proxy that cannot be reached within 3 seconds, answers with a
 * non-OK status or does not answer with JSON resolves to `true`, so the cloud
 * attempt still happens and its own failure is handled by the regular
 * on-device fallback. Runtimes without `AbortSignal.timeout` send the probe
 * without a timeout instead of skipping the cloud attempt.
 */
async function proxyAllowsCloudRun(
  baseUrl: string,
  fetchImpl: typeof fetch | undefined,
): Promise<boolean> {
  const healthUrl = `${baseUrl}/health`;
  try {
    // The timeout is optional: a runtime without `AbortSignal.timeout` must
    // still send the probe, so it is added only when the API exists.
    const init: RequestInit = {};
    if (typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(3000);
    }
    const response =
      fetchImpl === undefined
        ? await fetch(healthUrl, init)
        : await fetchImpl(healthUrl, init);
    if (!response.ok) {
      return true;
    }
    const body: unknown = await response.json();
    return !(
      typeof body === "object" &&
      body !== null &&
      "mode" in body &&
      body.mode === "stub"
    );
  } catch {
    return true;
  }
}

/**
 * Removes every chunk pack stored for one transcript payload.
 *
 * Chunk keys carry the payload hash but not the provider, so a run that must
 * not reuse another provider's chunks clears them before it starts.
 */
export async function clearPayloadChunks(
  chunkStore: ChunkStore,
  payloadHash: string,
): Promise<void> {
  const prefix = `${payloadHash}:`;
  const keys = await chunkStore.list();
  for (const key of keys) {
    if (key.startsWith(prefix)) {
      await chunkStore.clear(key);
    }
  }
}

/**
 * Builds the study-pack port over the app repositories.
 *
 * The port never rewrites pipeline errors: `no_segments` and every other
 * non-recoverable code reaches the caller unchanged so it can map them to
 * messages.
 */
export function createStudyPackPort(
  options: StudyPackPortOptions,
): StudyPackPort {
  const {
    repos,
    translationMode,
    baseUrl,
    chunkStore,
    sourceLanguage,
    fetchImpl,
    register,
    unregister,
  } = options;

  const registerPack = register ?? setLatestStudyPack;
  const removeSessionPack =
    unregister ??
    ((sessionId: string): void => removeStudyPack(sessionId));

  const hasScope = async (
    sessionId: string,
    scope: ConsentScope,
  ): Promise<boolean> => {
    const consent = await repos.consents.getConsentBySession(sessionId);
    return (
      consent !== null &&
      consent.granted &&
      consent.scopes.includes(scope)
    );
  };

  /**
   * Registers a finished pack unless its run is no longer current, and
   * returns the result either way.
   */
  const finish = (
    result: PipelineResult,
    isCurrent: (() => boolean) | undefined,
  ): StudyPackGenerateResult => {
    if (isCurrent === undefined || isCurrent()) {
      registerPack(result.pack);
    }
    return { pack: result.pack, generator: result.generator };
  };

  return {
    async generate({ sessionId, isCurrent }) {
      const runOptions = { sessionId, repos, chunkStore, sourceLanguage };
      const cloudAllowed =
        selectStudyPackGenerator(
          translationMode(),
          await hasScope(sessionId, "summary_cloud"),
        ) === "cloud";

      // A proxy in stub mode has no provider key and would answer with a
      // canned pack, so the health probe decides whether the cloud runs.
      // Skipping it here stores nothing, so the local run below needs no
      // chunk cleanup.
      if (cloudAllowed && (await proxyAllowsCloudRun(baseUrl, fetchImpl))) {
        try {
          return finish(
            await runStudyPackJob({
              ...runOptions,
              consent: { cloudSummary: true },
              provider: new CloudStudyPackProvider(
                fetchImpl === undefined ? { baseUrl } : { baseUrl, fetchImpl },
              ),
            }),
            isCurrent,
          );
        } catch (error) {
          if (!isCloudFallback(error)) {
            throw error;
          }
          // The failed cloud run may have stored chunk packs under the keys
          // the local run reads. Clearing them keeps the fallback a fully
          // on-device pack instead of a mix of cloud and local chunks.
          await clearPayloadChunks(
            chunkStore,
            computePayloadHash(
              sessionId,
              await repos.segments.listSegments(sessionId),
            ),
          );
        }
      }

      return finish(
        await runStudyPackJob({
          ...runOptions,
          consent: false,
          provider: new LocalExtractiveProvider(),
        }),
        isCurrent,
      );
    },
    discard(sessionId) {
      removeSessionPack(sessionId);
    },
  };
}
