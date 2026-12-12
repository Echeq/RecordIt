import { randomUUID } from "node:crypto";
import {
  generationPolicy,
  MAX_TEACHING_WINDOW_MS,
} from "../domain/generation-policy";
export interface GenerationEvent {
  stage: string;
  elapsedMs?: number;
  httpStatus?: number;
  headersMs?: number;
  bodyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  answerTokens?: number;
  reasoningEffort?: "low" | "high" | "max";
  finishReason?: string;
  ok?: boolean;
  attempt?: number;
  code?: string;
  maxTokens?: number;
  jsonMode?: boolean;
  responseCharacters?: number;
  normalizationCount?: number;
}
export interface GenerationContext {
  requestId: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onEvent?: (event: GenerationEvent) => void;
}
export const serverGenerationPolicy = () =>
  generationPolicy(
    Number(process.env.STUDY_PACK_TIMEOUT_MS ?? MAX_TEACHING_WINDOW_MS),
  );
export function safeModelName(name: string) {
  return /^[a-zA-Z0-9_./:-]{1,120}$/.test(name) ? name : "custom-model";
}
export function logGeneration(
  requestId: string,
  model: string,
  event: GenerationEvent,
  metadata: {
    characters?: number;
    segments?: number;
    chunkIndex?: number;
    chunkCount?: number;
    sourceLanguage?: "zh" | "en";
    studyPackLanguage?: "zh" | "en";
  } = {},
) {
  // Explicit field projection: never accept arbitrary request/provider objects for logging.
  const {
    stage,
    elapsedMs,
    httpStatus,
    headersMs,
    bodyMs,
    inputTokens,
    outputTokens,
    reasoningTokens,
    answerTokens,
    reasoningEffort,
    finishReason,
    ok,
    attempt,
    code,
    maxTokens,
    jsonMode,
    responseCharacters,
    normalizationCount,
  } = event;
  console.log(
    JSON.stringify({
      type: "study_pack",
      requestId,
      model: safeModelName(model),
      ...metadata,
      stage,
      elapsedMs,
      httpStatus,
      headersMs,
      bodyMs,
      inputTokens,
      outputTokens,
      reasoningTokens,
      answerTokens,
      reasoningEffort,
      finishReason,
      ok,
      attempt,
      code,
      maxTokens,
      jsonMode,
      responseCharacters,
      normalizationCount,
    }),
  );
}
export function contextId(header: unknown) {
  return typeof header === "string" && /^[a-zA-Z0-9-]{8,100}$/.test(header)
    ? header
    : randomUUID();
}
