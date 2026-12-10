/**
 * Companion-proxy study pack provider.
 *
 * Each chunk is sent to `POST {baseUrl}/v1/study-pack` with only that chunk's
 * segments. A lecture that fits in one chunk needs no reduction; the chunk
 * packs of a longer lecture are merged by `POST {baseUrl}/v1/study-pack/merge`,
 * so the model combines them with the whole lecture in view. Every answer is
 * validated as a LecturePack JSON v2 document before it is used.
 */

import { validateLecturePackV2, type LecturePackV2 } from "../../domain/lecturepack-v2";
import type { Segment, Session } from "../../domain/types";
import { apiBaseUrl } from "../recordit/ai-settings";
import type {
  ProviderContext,
  ReduceContext,
  StudyPackProvider,
  TranscriptChunk,
} from "./types";
import { StudyPackPipelineError } from "./types";

/** Options for the proxy-backed provider. */
export interface CloudStudyPackOptions {
  /**
   * Origin of the companion server, for example `http://localhost:8787`. An
   * empty or missing value falls back to `apiBaseUrl()`.
   */
  readonly baseUrl?: string;
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
}

interface ProxySegment {
  readonly id: string;
  readonly index: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly zh: string;
  readonly confidence: number;
}

interface ProxySession {
  readonly id: string;
  readonly title?: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly platform: "ios" | "android" | "web";
  readonly asrEngine: string;
  readonly sourceLanguage: "zh" | "en";
  readonly targetLanguage: "en" | "es" | "zh";
}

interface ProxyRequestBody {
  readonly session: ProxySession;
  readonly segments: readonly ProxySegment[];
  readonly consent: { readonly cloudSummary: true };
}

/** Body of `POST /v1/study-pack/merge`: the chunk packs in lecture order. */
interface ProxyMergeRequestBody {
  readonly session: ProxySession;
  readonly packs: readonly LecturePackV2[];
  readonly consent: { readonly cloudSummary: true };
}

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function resolveBaseUrl(explicit: string | undefined): string {
  if (explicit !== undefined && explicit.trim().length > 0) {
    return trimBase(explicit.trim());
  }
  return apiBaseUrl();
}

function buildSession(session: Session, ctx: ProviderContext): ProxySession {
  const endedAt =
    session.endedAt ?? session.startedAt + (session.durationMs ?? 0);
  const durationMs =
    session.durationMs ?? Math.max(0, endedAt - session.startedAt);
  return {
    id: session.id,
    ...(session.title !== undefined ? { title: session.title } : {}),
    startedAt: session.startedAt,
    endedAt,
    durationMs,
    platform: session.platform,
    asrEngine: session.asrEngine,
    sourceLanguage: ctx.sourceLanguage ?? "zh",
    targetLanguage: ctx.targetLanguage,
  };
}

function chunkSegments(
  chunk: TranscriptChunk,
  ctx: ProviderContext,
): readonly Segment[] {
  if (chunk.segments !== undefined && chunk.segments.length > 0) {
    return chunk.segments;
  }
  const lines = chunk.text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const total = Math.max(1, chunk.segmentIds.length);
  const span = Math.max(0, chunk.endMs - chunk.startMs);
  return chunk.segmentIds.map((id, index) => {
    const zh =
      lines.length === chunk.segmentIds.length
        ? lines[index]
        : lines.join(" ") || chunk.text;
    return {
      id,
      sessionId: ctx.session.id,
      index,
      startMs: chunk.startMs + Math.floor((span * index) / total),
      endMs: chunk.startMs + Math.floor((span * (index + 1)) / total),
      zh,
      confidence: 1,
      source: "mock",
      isFinal: true,
    };
  });
}

function toProxySegments(
  segments: readonly Segment[],
): ProxySegment[] {
  return segments.map((segment) => ({
    id: segment.id,
    index: segment.index,
    startMs: segment.startMs,
    endMs: segment.endMs,
    zh: segment.zh,
    confidence: segment.confidence,
  }));
}

/** Every segment id the packs cite in a note or a glossary entry. */
function citedSegmentIds(packs: readonly LecturePackV2[]): ReadonlySet<string> {
  const ids = new Set<string>();
  const cite = (segmentIds: readonly string[]): void => {
    for (const id of segmentIds) {
      ids.add(id);
    }
  };
  for (const pack of packs) {
    const notes = [
      ...pack.important.homework,
      ...pack.important.exams,
      ...pack.important.highlighted,
      ...pack.classContent.keyPoints,
      ...pack.extra,
    ];
    for (const note of notes) {
      cite(note.segmentIds);
    }
    for (const entry of pack.classContent.glossary) {
      cite(entry.segmentIds);
    }
  }
  return ids;
}

function errorDetails(body: unknown): readonly string[] {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof (body as { error?: unknown }).error === "object" &&
    (body as { error?: unknown }).error !== null
  ) {
    const error = (body as { error: Record<string, unknown> }).error;
    const details: string[] = [];
    if (typeof error.code === "string") {
      details.push(`code: ${error.code}`);
    }
    if (typeof error.message === "string") {
      details.push(`message: ${error.message}`);
    }
    if (Array.isArray(error.details)) {
      for (const item of error.details) {
        if (typeof item === "string") {
          details.push(item);
        }
      }
    }
    return details;
  }
  return [];
}

/** Proxy-backed cloud provider. */
export class CloudStudyPackProvider implements StudyPackProvider {
  readonly name = "cloud-proxy";
  readonly generator = "cloud" as const;

  private readonly baseUrl: string;
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: CloudStudyPackOptions = {}) {
    this.baseUrl = resolveBaseUrl(options.baseUrl);
    this.endpoint = `${this.baseUrl}/v1/study-pack`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /**
   * Posts `body` to one proxy endpoint and returns the parsed payload of a
   * successful answer.
   *
   * A request that cannot be made raises `provider_network_error`, a non-2xx
   * answer `provider_http_error` with the error details the server sent, and
   * an answer that is not JSON `provider_invalid_payload`. `subject` names the
   * request in the messages, for example "Study pack" or "Study pack merge".
   */
  private async post(
    endpoint: string,
    body: ProxyRequestBody | ProxyMergeRequestBody,
    subject: string,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new StudyPackPipelineError(
        "provider_network_error",
        `${subject} request failed: ${message}`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new StudyPackPipelineError(
        "provider_invalid_payload",
        `${subject} response was not JSON (HTTP ${response.status})`,
      );
    }

    if (!response.ok) {
      throw new StudyPackPipelineError(
        "provider_http_error",
        `${subject} request failed with HTTP ${response.status}`,
        errorDetails(payload),
      );
    }
    return payload;
  }

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV2> {
    const segments = chunkSegments(chunk, ctx);
    if (segments.length === 0) {
      throw new StudyPackPipelineError(
        "no_segments",
        `Chunk ${chunk.index} contains no usable segments`,
      );
    }

    const body: ProxyRequestBody = {
      session: buildSession(ctx.session, ctx),
      segments: toProxySegments(segments),
      consent: { cloudSummary: true },
    };
    const payload = await this.post(this.endpoint, body, "Study pack");

    // The proxy may only cite the segments it was given for this chunk.
    const validation = validateLecturePackV2(
      payload,
      new Set(segments.map((segment) => segment.id)),
    );
    if (!validation.ok) {
      throw new StudyPackPipelineError(
        "provider_invalid_payload",
        "Study pack response failed schema validation",
        validation.errors,
      );
    }
    return validation.value;
  }

  async reduce(
    packs: readonly LecturePackV2[],
    ctx: ReduceContext,
  ): Promise<LecturePackV2> {
    // Nothing can come out of merging no pack, so the proxy is not asked.
    if (packs.length === 0) {
      throw new StudyPackPipelineError(
        "no_segments",
        "Cannot merge an empty list of packs",
      );
    }

    // One chunk is already the pack of the whole lecture: nothing to merge.
    const only = packs[0];
    if (packs.length === 1 && only !== undefined) {
      return only;
    }

    const body: ProxyMergeRequestBody = {
      session: buildSession(ctx.session, ctx),
      packs,
      consent: { cloudSummary: true },
    };
    const payload = await this.post(
      `${this.baseUrl}/v1/study-pack/merge`,
      body,
      "Study pack merge",
    );

    // The merged pack may only cite segments the chunk packs cited.
    const validation = validateLecturePackV2(payload, citedSegmentIds(packs));
    if (!validation.ok) {
      throw new StudyPackPipelineError(
        "provider_invalid_payload",
        "Study pack merge response failed schema validation",
        validation.errors,
      );
    }
    return validation.value;
  }
}
