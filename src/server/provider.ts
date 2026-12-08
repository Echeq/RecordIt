/**
 * Live provider: an OpenAI-compatible chat completion endpoint.
 *
 * The provider owns the API key and never exposes it to callers. Output is
 * forced to JSON and validated with the shared LecturePack validator; any
 * malformed response becomes a typed 502 instead of crashing the server.
 */

import { validateLecturePack, type LecturePackV1 } from "../domain/lecturepack";
import type { CredentialStore } from "./credentials";
import {
  ApiError,
  type StudyPackRequestBody,
  type TranslateRequestBody,
  type TranslationItem,
} from "./contracts";

/** Provider abstraction used by handlers so tests can inject a fake. */
export interface Provider {
  translate(input: TranslateRequestBody): Promise<TranslationItem[]>;
  studyPack(input: StudyPackRequestBody): Promise<LecturePackV1>;
  transcribe(
    audio: Buffer,
    mimeType: string,
    language: "zh" | "en",
  ): Promise<{ text: string }>;
}

interface ChatCompletionChoice {
  readonly message?: { readonly content?: unknown };
}

interface ChatCompletionResponse {
  readonly choices?: readonly ChatCompletionChoice[];
}

const TRANSLATE_SYSTEM_PROMPT = (
  sourceLang: string,
  targetLang: string,
): string =>
  [
    `You are a professional ${languageName(sourceLang)} to ${languageName(
      targetLang,
    )} translator for lecture transcripts.`,
    `Translate each ${languageName(
      sourceLang,
    )} segment faithfully and return only JSON.`,
    'The JSON shape is {"translations":[{"id":"<segment id>","text":"<translation>","confidence":<0..1>}]}.',
    "Return exactly one entry per input segment, preserving the input ids and order.",
    "Do not add commentary, explanations or extra keys.",
  ].join(" ");

const STUDY_PACK_SYSTEM_PROMPT = [
  "You are a study-pack generator for lecture transcripts in the request's source language.",
  "Return only one JSON object matching LecturePack JSON v1 exactly.",
  'Top-level keys: "schemaVersion" (always "LecturePack JSON v1"), "session", "summary", "glossary", "dates", "flashcards", "quiz", "offTopic", "provenance".',
  '"session" must copy the provided session, including its "sourceLanguage" (default "zh") and "targetLanguage".',
  '"summary" has "text" and 3-5 "keyPoints".',
  '"glossary" has 5 entries with "term","zh","en", optional "es", and non-empty "segmentIds".',
  '"dates" has 0-2 entries with "label","value","kind" ("exam"|"deadline"|"other") and non-empty "segmentIds".',
  '"flashcards" has exactly 12 entries with "id","front","back" and non-empty "segmentIds".',
  '"quiz" has exactly 5 entries with "id","question","options" (exactly 4 strings), "answerIndex" (0-3) and non-empty "segmentIds".',
  '"offTopic" has 0-1 entries with "id","text" and non-empty "segmentIds".',
  '"provenance" is {"generator":"cloud","model":"<model name>","generatedAt":<epoch ms>}.',
  "Every segmentIds value must reference ids that exist in the provided segments.",
  "Do not add commentary or extra keys.",
].join(" ");

function languageName(language: string): string {
  if (language === "en") return "English";
  if (language === "es") return "Spanish";
  return "Chinese";
}

function extractContent(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider returned a non-object response.",
    );
  }
  const choices = (payload as ChatCompletionResponse).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider returned no completion choices.",
    );
  }
  const content = choices[0].message?.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider returned empty completion content.",
    );
  }
  return content;
}

function parseJsonContent(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    throw new ApiError(
      502,
      "invalid_provider_response",
      "The provider returned content that is not valid JSON.",
    );
  }
}

/** Live OpenAI-compatible provider. */
export class OpenAiProvider implements Provider {
  private readonly credentials: CredentialStore;

  constructor(credentials: CredentialStore) {
    this.credentials = credentials;
  }

  private async complete(
    system: string,
    user: string,
    maxTokens: number,
  ): Promise<unknown> {
    // Read on every request so a runtime key set through Settings takes
    // effect without restarting the proxy.
    const credentials = this.credentials.get();
    if (credentials.apiKey.length === 0) {
      throw new ApiError(
        500,
        "provider_not_configured",
        "The live provider is not configured with an API key.",
      );
    }

    let response: Response;
    try {
      response = await fetch(`${credentials.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${credentials.apiKey}`,
        },
        body: JSON.stringify({
          model: credentials.chatModel,
          temperature: 0,
          max_tokens: maxTokens,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
    } catch {
      throw new ApiError(
        502,
        "provider_unavailable",
        "The translation provider could not be reached.",
      );
    }

    if (!response.ok) {
      throw new ApiError(
        502,
        "provider_error",
        `The translation provider returned HTTP ${response.status}.`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The provider returned a response that is not valid JSON.",
      );
    }

    return parseJsonContent(extractContent(payload));
  }

  async translate(input: TranslateRequestBody): Promise<TranslationItem[]> {
    const sourceLang = input.sourceLang ?? "zh";
    const content = await this.complete(
      TRANSLATE_SYSTEM_PROMPT(sourceLang, input.targetLang),
      JSON.stringify({
        sourceLang,
        targetLang: input.targetLang,
        segments: input.segments,
      }),
      2000,
    );

    if (
      typeof content !== "object" ||
      content === null ||
      !Array.isArray((content as { translations?: unknown }).translations)
    ) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The provider translation payload has no translations array.",
      );
    }

    const raw = (content as { translations: unknown[] }).translations;
    const byId = new Map<string, TranslationItem>();
    for (const entry of raw) {
      if (typeof entry !== "object" || entry === null) {
        throw new ApiError(
          502,
          "invalid_provider_response",
          "A provider translation entry is not an object.",
        );
      }
      const candidate = entry as {
        id?: unknown;
        text?: unknown;
        confidence?: unknown;
      };
      if (typeof candidate.id !== "string" || typeof candidate.text !== "string") {
        throw new ApiError(
          502,
          "invalid_provider_response",
          "A provider translation entry is missing id or text.",
        );
      }
      const confidence =
        typeof candidate.confidence === "number" &&
        candidate.confidence >= 0 &&
        candidate.confidence <= 1
          ? candidate.confidence
          : 1;
      byId.set(candidate.id, {
        id: candidate.id,
        text: candidate.text,
        lane: "cloud",
        confidence,
      });
    }

    const translations = input.segments.map((segment) => {
      const match = byId.get(segment.id);
      if (match === undefined) {
        throw new ApiError(
          502,
          "invalid_provider_response",
          `The provider omitted translation for segment ${segment.id}.`,
        );
      }
      return match;
    });

    return translations;
  }

  async transcribe(
    audio: Buffer,
    mimeType: string,
    language: "zh" | "en",
  ): Promise<{ text: string }> {
    const credentials = this.credentials.get();
    if (credentials.provider === "generic") {
      // Generic OpenAI-compatible endpoints (e.g. DeepSeek) only serve chat:
      // they have no /audio/transcriptions route, so fail fast and typed
      // instead of posting audio into a 404.
      throw new ApiError(
        503,
        "transcription_unsupported_provider",
        "The selected provider does not support audio transcription. Use an OpenAI key or the on-device model.",
      );
    }
    if (credentials.apiKey.length === 0) {
      throw new ApiError(
        503,
        "transcription_unavailable",
        "Server transcription requires an API key. Set it in the proxy settings.",
      );
    }

    const form = new FormData();
    // Copy into a fresh Uint8Array so the Blob owns an ArrayBuffer-backed view.
    const audioPart = new Uint8Array(audio);
    form.append(
      "file",
      new Blob([audioPart], { type: mimeType }),
      "segment.webm",
    );
    form.append("model", credentials.transcribeModel);
    form.append("language", language);
    form.append("response_format", "json");

    let response: Response;
    try {
      response = await fetch(
        `${credentials.baseUrl}/audio/transcriptions`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${credentials.apiKey}` },
          body: form,
        },
      );
    } catch {
      throw new ApiError(
        502,
        "provider_unavailable",
        "The transcription provider could not be reached.",
      );
    }

    if (!response.ok) {
      throw new ApiError(
        502,
        "provider_error",
        `The transcription provider returned HTTP ${response.status}.`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The transcription provider returned a response that is not valid JSON.",
      );
    }

    const text =
      typeof payload === "object" && payload !== null
        ? (payload as { text?: unknown }).text
        : undefined;
    if (typeof text !== "string" || text.trim().length === 0) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The transcription provider returned no text.",
      );
    }
    return { text };
  }

  async studyPack(input: StudyPackRequestBody): Promise<LecturePackV1> {
    const content = await this.complete(
      STUDY_PACK_SYSTEM_PROMPT,
      JSON.stringify({
        session: input.session,
        segments: input.segments,
        model: this.credentials.get().chatModel,
      }),
      4000,
    );

    const validation = validateLecturePack(content);
    if (!validation.ok) {
      throw new ApiError(
        502,
        "invalid_provider_response",
        "The provider study pack failed schema validation.",
        validation.errors,
      );
    }
    return validation.value;
  }
}
