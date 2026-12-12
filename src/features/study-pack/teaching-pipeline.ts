import { teachingLanguageMismatch } from "@/domain/teaching-output-language";
import {
  deadline,
  generationPolicy,
  HEALTH_TIMEOUT_MS,
  newGenerationId,
  type GenerationProgress,
  type GenerationStage,
} from "@/domain/generation-policy";
import type { Repositories } from "@/domain/repositories";
import {
  validateLecturePackV3,
  type LecturePackV3,
  type StudyPackLanguage,
} from "@/domain/lecturepack-v3";
import type { Session, Segment } from "@/domain/types";
import { chunkTranscript } from "./chunker";
import { extractLocalPack } from "./local-extractive";
import { StudyPackPipelineError } from "./types";
import type { TeachingRequest } from "@/server/teaching-contracts";

export type TeachingMode = "cloud" | "basic";
export function teachingLanguage(session: Session): StudyPackLanguage {
  return (
    session.studyPackLanguage ?? (session.targetLanguage === "zh" ? "zh" : "en")
  );
}
export function packSession(session: Session): LecturePackV3["session"] {
  return {
    id: session.id,
    ...(session.title ? { title: session.title } : {}),
    startedAt: session.startedAt,
    endedAt: session.endedAt ?? session.startedAt + (session.durationMs ?? 0),
    durationMs: session.durationMs ?? 0,
    platform: session.platform,
    asrEngine: session.asrEngine,
    sourceLanguage: session.sourceLanguage ?? "zh",
    studyPackLanguage: teachingLanguage(session),
  };
}
/** Basic mode quotes sources; it deliberately does not claim AI teaching or invent examples. */
export function basicTeachingPack(
  session: Session,
  segments: readonly Segment[],
  now = Date.now(),
): LecturePackV3 {
  const ctx = {
    session,
    language: session.sourceLanguage ?? "zh",
    sourceLanguage: session.sourceLanguage ?? "zh",
    targetLanguage: session.targetLanguage,
  };
  const local = extractLocalPack(segments, ctx, 0, now),
    summary = local.classContent;
  return {
    schemaVersion: "LecturePack JSON v3",
    session: packSession(session),
    courseSummary: {
      topic: summary.topic,
      overview: summary.summary,
      segmentIds: [...new Set(summary.keyPoints.flatMap((p) => p.segmentIds))],
      sections: summary.keyPoints.map((p, i) => ({
        id: `basic-section-${i}`,
        title: p.text,
        explanation: p.text,
        commonMistakes: [],
        basis: "lecture",
        segmentIds: p.segmentIds,
      })),
      keyConcepts: [],
    },
    reminders: [
      ...local.important.homework.map((p) => ({
        ...p,
        category: "homework" as const,
      })),
      ...local.important.exams.map((p) => ({
        ...p,
        category: "exam" as const,
      })),
    ]
      .filter((p) => {
        const original = segments
          .filter((s) => p.segmentIds.includes(s.id))
          .map((s) => s.zh)
          .join(" ");
        return p.category === "exam"
          ? /暂定|考试定在|考试时间|考试范围|考试安排|scheduled|exam date/i.test(
              original,
            )
          : /布置作业|请大家完成|今天的作业|作业.*交|homework|assignment/i.test(
              original,
            );
      })
      .map((p, i) => ({
        id: `basic-reminder-${i}`,
        category: p.category,
        title: p.text,
        details: segments
          .filter((s) => p.segmentIds.includes(s.id))
          .map((s) => s.zh)
          .join(" "),
        ...(p.date ? { date: p.date } : {}),
        tentative: segments.some(
          (s) =>
            p.segmentIds.includes(s.id) &&
            /暂定|待定|tentative|subject to/i.test(s.zh),
        ),
        segmentIds: p.segmentIds,
      })),
    classroomExamples: [],
    provenance: {
      generator: "local_extractive",
      model: "local-basic-v3",
      generatedAt: now,
    },
  };
}
export interface TeachingRunOptions {
  repos: Repositories;
  sessionId: string;
  mode: TeachingMode;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  isCurrent?: () => boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  onState?: (progress: GenerationProgress) => void;
}
export class TeachingGenerationError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly requestId?: string,
  ) {
    super(requestId ? `${message} [Request: ${requestId}]` : message);
    this.name = "TeachingGenerationError";
  }
}
const activeRuns = new Set<string>();
/** Current v3 flow. Deadline covers all chunks/merge, never automatically retries a paid call. */
export async function runTeachingPack(
  options: TeachingRunOptions,
): Promise<{ pack: LecturePackV3; generator: "cloud" | "local_extractive" }> {
  const { repos, sessionId, mode } = options,
    fetcher = options.fetchImpl ?? fetch,
    base = options.baseUrl ?? "";
  if (activeRuns.has(sessionId))
    throw new TeachingGenerationError(
      "Generation is already running.",
      "generation_in_progress",
    );
  activeRuns.add(sessionId);
  const startedAt = Date.now(),
    runId = newGenerationId();
  let completedChunks = 0,
    totalChunks = 0,
    requestId: string | undefined,
    whole: ReturnType<typeof deadline> | undefined;
  const state = (stage: GenerationStage) =>
    options.onState?.({
      stage,
      startedAt,
      elapsedMs: Date.now() - startedAt,
      completedChunks,
      totalChunks,
      requestId,
    });
  const check = () => {
    options.signal?.throwIfAborted();
    whole?.signal.throwIfAborted();
    if (options.isCurrent?.() === false)
      throw new Error("Study-pack generation is no longer active.");
  };
  try {
    check();
    const session = await repos.sessions.getSession(sessionId);
    if (!session) throw new Error("Session not found.");
    const segments = await repos.segments.listSegments(sessionId);
    if (!segments.length || !segments.some((s) => s.zh.trim()))
      throw new StudyPackPipelineError(
        "no_segments",
        "No finalized transcript.",
      );
    await repos.sessions.updateSession(sessionId, { packStatus: "running" });
    let pack: LecturePackV3;
    if (mode === "basic") {
      state("analyzing");
      pack = basicTeachingPack(session, segments);
    } else {
      const consent = await repos.consents.getConsentBySession(sessionId);
      if (!consent?.granted || !consent.scopes.includes("summary_cloud"))
        throw new Error(
          "Cloud summary consent is required. Choose On-device Basic or grant permission.",
        );
      state("checking");
      const healthBound = deadline(HEALTH_TIMEOUT_MS, options.signal);
      let health: { mode?: string; generationPolicy?: { windowMs?: number } };
      try {
        const response = await fetcher(`${base}/health`, {
          signal: healthBound.signal,
        });
        health = await response.json();
        if (!response.ok || health.mode !== "live")
          throw new Error(
            "Cloud AI is not configured. Configure a provider in Settings or choose On-device Basic.",
          );
      } finally {
        healthBound.dispose();
      }
      const policy = generationPolicy(health.generationPolicy?.windowMs);
      whole = deadline(
        Math.max(1, policy.windowMs - (Date.now() - startedAt)),
        options.signal,
      );
      state("analyzing");
      const chunks = chunkTranscript(segments),
        partials: LecturePackV3[] = [];
      totalChunks = chunks.length;
      async function post(
        path: string,
        body: unknown,
        index: number,
      ): Promise<LecturePackV3> {
        check();
        requestId = `${runId}-${index}`;
        const remaining = policy.windowMs - (Date.now() - startedAt);
        if (remaining <= policy.headroomMs)
          throw new TeachingGenerationError(
            "The generation window has ended. Transcript retained; retry manually.",
            "provider_timeout",
            requestId,
          );
        const merge = path.endsWith("/merge");
        state(merge ? "merging" : "generating");
        const wait = Math.min(
          remaining,
          (merge ? policy.mergeMs : policy.extractMs) + policy.headroomMs,
        );
        const bound = deadline(wait, whole!.signal);
        try {
          const response = await fetcher(`${base}${path}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-recordit-request-id": requestId,
              "x-recordit-chunk-index": String(index),
              "x-recordit-chunk-count": String(totalChunks),
              "x-recordit-timeout-ms": String(
                Math.max(1, wait - policy.headroomMs),
              ),
            },
            body: JSON.stringify(body),
            signal: bound.signal,
          });
          requestId = response.headers.get("x-request-id") ?? requestId;
          const result: unknown = await response.json();
          if (!response.ok) {
            const error = (
              result as {
                error?: { code?: string; message?: string; details?: string[] };
              }
            )?.error;
            throw new TeachingGenerationError(
              [
                error?.message ?? `Cloud request failed (${response.status}).`,
                ...(error?.details ?? []),
              ].join("\n"),
              error?.code ?? "provider_error",
              requestId,
            );
          }
          check();
          const checked = validateLecturePackV3(
            result,
            new Set(segments.map((s) => s.id)),
          );
          if (!checked.ok)
            throw new TeachingGenerationError(
              `Teaching pack validation failed: ${checked.errors.join("\n")}`,
              "invalid_provider_response",
              requestId,
            );
          if (checked.value.session.id !== sessionId || checked.value.session.studyPackLanguage !== teachingLanguage(session!))
            throw new TeachingGenerationError("The AI response does not match this session or the selected output language. Transcript retained; retry manually.", "invalid_provider_response", requestId);
          if (teachingLanguageMismatch(checked.value))
            throw new TeachingGenerationError("The AI returned teaching content in the wrong language. Transcript retained; retry manually.", "output_language_mismatch", requestId);
          return checked.value;
        } catch (error) {
          if (bound.signal.aborted)
            throw new TeachingGenerationError(
              options.signal?.aborted
                ? "Cancelled. Your transcript is saved. The provider may still charge for work already done."
                : "AI generation timed out. Your transcript is saved. Retry manually; a previous request may still be billed.",
              options.signal?.aborted ? "client_cancelled" : "provider_timeout",
              requestId,
            );
          if (error instanceof TeachingGenerationError) throw error;
          throw new TeachingGenerationError(
            "Could not receive the AI response. Your transcript is saved; retry manually.",
            "provider_unavailable",
            requestId,
          );
        } finally {
          bound.dispose();
        }
      }
      for (const [i, chunk] of chunks.entries()) {
        const body: TeachingRequest = {
          session: packSession(session),
          segments: (chunk.segments ?? []).map(
            ({ id, index, startMs, endMs, zh, confidence }) => ({
              id,
              index,
              startMs,
              endMs,
              zh,
              confidence,
            }),
          ),
          consent: { cloudSummary: true },
        };
        partials.push(await post("/v1/study-pack/v3", body, i + 1));
        completedChunks = i + 1;
        options.onProgress?.(completedChunks, totalChunks);
      }
      pack =
        partials.length === 1
          ? partials[0]
          : await post(
              "/v1/study-pack/v3/merge",
              {
                session: packSession(session),
                segments: segments.map(
                  ({ id, index, startMs, endMs, zh, confidence }) => ({
                    id,
                    index,
                    startMs,
                    endMs,
                    zh,
                    confidence,
                  }),
                ),
                consent: { cloudSummary: true },
                packs: partials,
              },
              totalChunks + 1,
            );
    }
    check();
    state("validating");
    const checked = validateLecturePackV3(
      pack,
      new Set(segments.map((s) => s.id)),
    );
    if (!checked.ok) throw new Error(checked.errors.join("\n"));
    const active = await repos.sessions.getSession(sessionId);
    check();
    if (!active || active.status === "deleted")
      throw new Error("Study-pack generation is no longer active.");
    await repos.studyPacks.savePack({
      sessionId,
      schemaVersion: pack.schemaVersion,
      content: pack,
      generator: pack.provenance.generator,
      status: "complete",
      updatedAt: Date.now(),
    });
    await repos.sessions.updateSession(sessionId, { packStatus: "complete" });
    state("saved");
    return { pack, generator: pack.provenance.generator };
  } catch (error) {
    if (await repos.sessions.getSession(sessionId))
      await repos.sessions.updateSession(sessionId, { packStatus: "failed" });
    if (error instanceof Error && error.name === "TimeoutError")
      throw new TeachingGenerationError(
        whole
          ? "AI generation timed out. Your transcript is saved; retry manually."
          : "The AI service check timed out. Your transcript is saved. Check the proxy and retry manually.",
        whole ? "provider_timeout" : "health_timeout",
        requestId,
      );
    if (options.signal?.aborted && !(error instanceof TeachingGenerationError))
      throw new TeachingGenerationError(
        "Cancelled. Your transcript is saved.",
        "client_cancelled",
        requestId,
      );
    throw error;
  } finally {
    whole?.dispose();
    activeRuns.delete(sessionId);
  }
}
