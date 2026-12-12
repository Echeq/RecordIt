import type { IncomingMessage, ServerResponse } from "node:http";
import { ApiError } from "./contracts";
import type { HandlerDeps } from "./handlers";
import {
  readTeachingRequest,
  readTeachingMergeRequest,
} from "./teaching-contracts";
import {
  contextId,
  logGeneration,
  serverGenerationPolicy,
  type GenerationEvent,
} from "./generation-context";
import { deadline } from "../domain/generation-policy";
const active = new Map<string, string>();
const used = new Map<string, number>();
function reply(res: ServerResponse, status: number, body: unknown) {
  if (!res.destroyed && !res.writableEnded) {
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
    });
    res.end(JSON.stringify(body));
  }
}
function chunkHeader(value: unknown) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : undefined;
}
/** One in-process upstream operation per saved session. No transcript/credential cache. */
export async function serveTeaching(
  req: IncomingMessage,
  res: ServerResponse,
  raw: unknown,
  deps: HandlerDeps,
  merge: boolean,
) {
  const requestId = contextId(req.headers["x-recordit-request-id"]);
  res.setHeader("x-request-id", requestId);
  const start = Date.now();
  let key: string | undefined;
  let release = false;
  const metadata = {
    sourceLanguage: undefined as "zh" | "en" | undefined,
    studyPackLanguage: undefined as "zh" | "en" | undefined,
    characters: 0,
    segments: 0,
    chunkIndex: chunkHeader(req.headers["x-recordit-chunk-index"]),
    chunkCount: chunkHeader(req.headers["x-recordit-chunk-count"]),
  };
  const model = deps.credentials.publicView().chatModel;
  const emit = (event: GenerationEvent) =>
    logGeneration(
      requestId,
      model,
      { ...event, elapsedMs: Date.now() - start },
      metadata,
    );
  const cancelled = new AbortController();
  const disconnect = () => {
    if (!res.writableEnded) cancelled.abort(new Error("client disconnected"));
  };
  req.once("aborted", disconnect);
  res.once("close", disconnect);
  if (req.aborted || res.destroyed) disconnect();
  try {
    const input = merge
      ? readTeachingMergeRequest(raw)
      : readTeachingRequest(raw);
    metadata.sourceLanguage = input.session.sourceLanguage;
    metadata.studyPackLanguage = input.session.studyPackLanguage;
    metadata.characters = input.segments.reduce((n, s) => n + s.zh.length, 0);
    metadata.segments = input.segments.length;
    if (deps.getMode() !== "live")
      throw new ApiError(
        503,
        "provider_not_configured",
        "Configure Cloud AI or explicitly choose On-device Basic.",
      );
    for (const [id, expires] of used) if (expires < Date.now()) used.delete(id);
    key = input.session.id;
    if (active.has(key) || used.has(requestId))
      throw new ApiError(
        409,
        "generation_in_progress",
        "A generation is already running, or this request was already submitted. Wait or cancel before retrying manually.",
      );
    if (used.size >= 2000)
      throw new ApiError(
        429,
        "generation_busy",
        "Generation capacity is temporarily full. Try again later.",
      );
    active.set(key, requestId);
    used.set(requestId, Date.now() + 30 * 60 * 1000);
    release = true;
    emit({ stage: merge ? "merging" : "analyzing" });
    const policy = serverGenerationPolicy();
    const requested = Number(req.headers["x-recordit-timeout-ms"]);
    const timeoutMs = Math.min(
      merge ? policy.mergeMs : policy.extractMs,
      Number.isFinite(requested) && requested > 0
        ? requested
        : merge
          ? policy.mergeMs
          : policy.extractMs,
    );
    const bound = deadline(timeoutMs, cancelled.signal);
    let abortListener: () => void = () => undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      abortListener = () =>
        reject(
          new ApiError(
            cancelled.signal.aborted ? 499 : 504,
            cancelled.signal.aborted ? "client_cancelled" : "provider_timeout",
            cancelled.signal.aborted
              ? "Generation cancelled; transcript retained."
              : "AI generation timed out; transcript retained. Retry manually.",
          ),
        );
      if (bound.signal.aborted) abortListener();
      else
        bound.signal.addEventListener("abort", abortListener, { once: true });
    });
    try {
      const context = {
        requestId,
        signal: bound.signal,
        timeoutMs,
        onEvent: emit,
      };
      const result = merge
        ? deps.provider.teachingMerge?.(
            input as ReturnType<typeof readTeachingMergeRequest>,
            context,
          )
        : deps.provider.teachingPack?.(input, context);
      if (!result)
        throw new ApiError(
          503,
          "provider_not_configured",
          "Teaching provider is unavailable.",
        );
      const pack = await Promise.race([result, aborted]);
      emit({ stage: "completed", ok: true });
      reply(res, 200, pack);
    } finally {
      bound.dispose();
      bound.signal.removeEventListener("abort", abortListener);
    }
  } catch (error) {
    const e =
      error instanceof ApiError
        ? error
        : new ApiError(
            502,
            "provider_error",
            "Teaching generation failed. Retry manually.",
          );
    emit({
      stage:
        e.code === "client_cancelled"
          ? "client_cancelled"
          : e.code === "provider_timeout"
            ? "server_timeout"
            : "failed",
      code: e.code,
      ok: false,
    });
    reply(res, e.status, { ...e.toBody(), requestId });
  } finally {
    if (key && release && active.get(key) === requestId) active.delete(key);
    req.removeListener("aborted", disconnect);
    res.removeListener("close", disconnect);
  }
}
