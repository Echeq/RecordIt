/**
 * Resumable, idempotent study pack job runner.
 *
 * Flow: load session + segments -> hash the payload -> reuse a completed pack
 * when the hash matches -> map each chunk (persisting every result) -> reduce
 * -> validate -> save pack -> mark the job complete. Interrupted runs leave the
 * claimed job failed with its error and every completed chunk persisted; a
 * retry skips those chunks and never re-calls the provider for them.
 */

import {
  LECTURE_PACK_SCHEMA_VERSION,
  validateLecturePack,
  type LecturePackGenerator,
  type LecturePackV1,
} from "../../domain/lecturepack";
import type { Repositories } from "../../domain/repositories";
import type { Job, Segment, SourceLanguage } from "../../domain/types";
import { chunkTranscript, type ChunkOptions } from "./chunker";
import { LocalExtractiveProvider } from "./local-provider";
import type {
  ChunkStore,
  PipelineProgress,
  PipelineResult,
  ProviderContext,
  ReduceContext,
  StudyPackProvider,
  TranscriptChunk,
} from "./types";
import { StudyPackPipelineError } from "./types";

const JOB_STAGE = "study_pack";
const MAP_ATTEMPTS = 3;

/** Consent input accepted by the runner. A bare boolean means `cloudSummary`. */
export type StudyPackConsent = boolean | { readonly cloudSummary: boolean };

/** All dependencies of one pipeline run. */
export interface RunStudyPackJobOptions {
  readonly sessionId: string;
  readonly consent: StudyPackConsent;
  readonly repos: Repositories;
  readonly provider: StudyPackProvider;
  readonly chunkStore: ChunkStore;
  readonly clock?: () => number;
  readonly chunkOptions?: ChunkOptions;
  readonly onProgress?: (progress: PipelineProgress) => void;
  /**
   * Source transcript language for this run. Overrides the session's own
   * `sourceLanguage`; falls back to the session, then to `"zh"`.
   */
  readonly sourceLanguage?: SourceLanguage;
}

function hasCloudConsent(consent: StudyPackConsent): boolean {
  if (typeof consent === "boolean") {
    return consent;
  }
  return consent.cloudSummary === true;
}

function payloadText(
  sessionId: string,
  segments: readonly Segment[],
): string {
  const parts = [sessionId];
  for (const segment of segments) {
    parts.push(`${segment.id}\u0001${segment.zh}`);
  }
  return parts.join("\u0002");
}

function fnv1a(text: string, seed: number, prime: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, prime) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Payload hash over the session id, ordered segment ids and transcript text.
 * Pure and stable across runs so resumed jobs reuse persisted chunk packs.
 */
export function computePayloadHash(
  sessionId: string,
  segments: readonly Segment[],
): string {
  const text = payloadText(sessionId, segments);
  const first = fnv1a(text, 0x811c9dc5, 0x01000193);
  const second = fnv1a(text, 0x9747b28c, 0x5bd1e995);
  return `${first.toString(16).padStart(8, "0")}${second
    .toString(16)
    .padStart(8, "0")}`;
}

/** Stable idempotency key for a session payload. */
export function computeIdempotencyKey(
  sessionId: string,
  segments: readonly Segment[],
): string {
  return `${JOB_STAGE}:${sessionId}:${computePayloadHash(sessionId, segments)}`;
}

function chunkKey(payloadHash: string, chunkIndex: number): string {
  return `${payloadHash}:${chunkIndex}`;
}

function requireValidPack(
  candidate: unknown,
  code: "invalid_provider_output" | "invalid_reduced_pack",
  message: string,
): LecturePackV1 {
  const validation = validateLecturePack(candidate);
  if (!validation.ok) {
    throw new StudyPackPipelineError(code, message, validation.errors);
  }
  return validation.value;
}

async function claimOwnJob(
  repos: Repositories,
  job: Job,
): Promise<Job> {
  if (job.status === "queued") {
    const claimed = await repos.jobs.claimNextJob();
    if (claimed === null || claimed.id !== job.id) {
      throw new StudyPackPipelineError(
        "job_queue_unavailable",
        "Could not claim the study pack job from the queue",
      );
    }
    return claimed;
  }
  return job;
}

/**
 * Runs (or resumes) the post-class pipeline for one session.
 *
 * The runner assumes it owns the job queue; it enqueues one job and claims it
 * immediately. Interruption calls `failJob`, which records `lastError` while
 * keeping the chunk store intact so the next call resumes.
 */
export async function runStudyPackJob(
  options: RunStudyPackJobOptions,
): Promise<PipelineResult> {
  const {
    sessionId,
    repos,
    provider,
    chunkStore,
    chunkOptions,
    onProgress,
  } = options;
  const now = options.clock ?? (() => Date.now());
  const startedAt = now();

  const session = await repos.sessions.getSession(sessionId);
  if (session === null) {
    throw new StudyPackPipelineError(
      "session_not_found",
      `Session not found: ${sessionId}`,
    );
  }

  const segments = await repos.segments.listSegments(sessionId);
  const usableSegments = segments.filter(
    (segment) => segment.zh.trim().length > 0,
  );
  if (usableSegments.length === 0) {
    throw new StudyPackPipelineError(
      "no_segments",
      `Session has no finalized transcript text: ${sessionId}`,
    );
  }

  const chunks = chunkTranscript(segments, chunkOptions);
  const payloadHash = computePayloadHash(sessionId, segments);
  const idempotencyKey = computeIdempotencyKey(sessionId, segments);

  const existingJob = await repos.jobs.findJobByIdempotencyKey(idempotencyKey);
  if (existingJob !== null && existingJob.status === "complete") {
    const record = await repos.studyPacks.getPack(sessionId);
    if (record !== null && record.status === "complete") {
      return {
        pack: record.content,
        generator: record.generator,
        fromCache: true,
        chunks: chunks.length,
        durationMs: 0,
      };
    }
  }

  let job: Job;
  if (existingJob === null) {
    const queued: Job = {
      id: `job-${payloadHash}`,
      sessionId,
      stage: JOB_STAGE,
      status: "queued",
      attempt: 0,
      idempotencyKey,
      payloadHash,
      createdAt: now(),
      updatedAt: now(),
    };
    await repos.jobs.enqueueJob(queued);
    job = await claimOwnJob(repos, queued);
  } else {
    job = await claimOwnJob(repos, existingJob);
  }

  const cloudAllowed = hasCloudConsent(options.consent);
  const localProvider = new LocalExtractiveProvider({ now });
  const effectiveProvider =
    provider.generator === "cloud" && !cloudAllowed
      ? localProvider
      : provider;
  let usedLocal = effectiveProvider.generator === "local_extractive";

  const sourceLanguage = options.sourceLanguage ?? session.sourceLanguage ?? "zh";
  const ctx: ProviderContext = {
    session,
    language: sourceLanguage,
    sourceLanguage,
    targetLanguage: session.targetLanguage,
  };

  await repos.sessions.updateSession(sessionId, { packStatus: "running" });

  try {
    const packs: LecturePackV1[] = [];
    let done = 0;
    for (const chunk of chunks) {
      const key = chunkKey(payloadHash, chunk.index);
      let pack = await chunkStore.get(key);
      if (pack === null) {
        pack = await mapChunkWithFallback(
          effectiveProvider,
          localProvider,
          chunk,
          ctx,
          () => {
            usedLocal = true;
          },
        );
        await chunkStore.set(key, pack);
      }
      if (pack.provenance.generator === "local_extractive") {
        usedLocal = true;
      }
      packs.push(pack);
      done += 1;
      onProgress?.({
        chunkIndex: chunk.index,
        total: chunks.length,
        done,
      });
    }

    const generator: LecturePackGenerator = usedLocal
      ? "local_extractive"
      : "cloud";
    const reduceCtx: ReduceContext = {
      ...ctx,
      generator,
      generatedAt: now(),
    };
    const reduced = await effectiveProvider.reduce(packs, reduceCtx);
    const finalPack: LecturePackV1 = {
      ...reduced,
      provenance: { ...reduced.provenance, generator },
    };
    requireValidPack(
      finalPack,
      "invalid_reduced_pack",
      "Reduced study pack failed schema validation",
    );

    await repos.studyPacks.savePack({
      sessionId,
      schemaVersion: LECTURE_PACK_SCHEMA_VERSION,
      content: finalPack,
      generator,
      status: "complete",
      updatedAt: now(),
    });
    await repos.jobs.completeJob(job.id, now());
    await repos.sessions.updateSession(sessionId, { packStatus: "complete" });

    return {
      pack: finalPack,
      generator,
      fromCache: false,
      chunks: chunks.length,
      durationMs: now() - startedAt,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await repos.jobs.failJob(job.id, message, now());
    await repos.sessions.updateSession(sessionId, { packStatus: "failed" });
    throw error;
  }
}

async function mapChunkWithFallback(
  provider: StudyPackProvider,
  localProvider: LocalExtractiveProvider,
  chunk: TranscriptChunk,
  ctx: ProviderContext,
  markLocal: () => void,
): Promise<LecturePackV1> {
  if (provider.generator === "local_extractive") {
    return requireValidPack(
      await provider.mapChunk(chunk, ctx),
      "invalid_provider_output",
      `Local provider produced an invalid pack for chunk ${chunk.index}`,
    );
  }

  let lastErrors: readonly string[] = [];
  for (let attempt = 0; attempt < MAP_ATTEMPTS; attempt += 1) {
    const candidate = await provider.mapChunk(chunk, ctx);
    const validation = validateLecturePack(candidate);
    if (validation.ok) {
      return validation.value;
    }
    lastErrors = validation.errors;
  }

  const fallback = await localProvider.mapChunk(chunk, ctx);
  const validation = validateLecturePack(fallback);
  if (!validation.ok) {
    throw new StudyPackPipelineError(
      "invalid_provider_output",
      `Cloud output for chunk ${chunk.index} was invalid and the local fallback also failed`,
      [...lastErrors, ...validation.errors],
    );
  }
  markLocal();
  return validation.value;
}
