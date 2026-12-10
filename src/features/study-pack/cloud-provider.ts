/**
 * Companion-proxy study pack provider.
 *
 * Each chunk is sent to `POST {baseUrl}/v1/study-pack` with only that chunk's
 * segments. Reduction is the pure local `reducePacks`: it is deterministic,
 * needs no second round trip and still uses the server-validated chunk packs.
 */

import {
  validateLecturePack,
  type LecturePackV1,
} from "../../domain/lecturepack";
import type { Segment, Session } from "../../domain/types";
import { apiBaseUrl } from "../recordit/ai-settings";
import type {
  ProviderContext,
  ReduceContext,
  StudyPackProvider,
  TranscriptChunk,
} from "./types";
import { StudyPackPipelineError } from "./types";
import { reducePacks } from "./reduce";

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

  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: CloudStudyPackOptions = {}) {
    this.endpoint = `${resolveBaseUrl(options.baseUrl)}/v1/study-pack`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV1> {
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

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new StudyPackPipelineError(
        "provider_network_error",
        `Study pack request failed: ${message}`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new StudyPackPipelineError(
        "provider_invalid_payload",
        `Study pack response was not JSON (HTTP ${response.status})`,
      );
    }

    if (!response.ok) {
      throw new StudyPackPipelineError(
        "provider_http_error",
        `Study pack request failed with HTTP ${response.status}`,
        errorDetails(payload),
      );
    }

    const validation = validateLecturePack(payload);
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
    packs: readonly LecturePackV1[],
    ctx: ReduceContext,
  ): Promise<LecturePackV1> {
    // Documented choice: reduce locally, never with a second network call.
    return reducePacks(packs, ctx);
  }
}
