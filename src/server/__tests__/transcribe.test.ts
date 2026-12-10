/**
 * Contract tests for POST /v1/transcribe.
 *
 * Everything runs in-process: no sockets, no network, no real provider keys
 * and no audio ever leaves the test process.
 */

import { describe, expect, it } from "@jest/globals";

import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
} from "../config";
import {
  ApiError,
  MAX_TRANSCRIBE_AUDIO_BYTES,
  type TranscribeRequestBody,
} from "../contracts";
import {
  createCredentialStore,
  type CredentialStore,
} from "../credentials";
import { handleTranscribe, type HandlerDeps } from "../handlers";
import { OpenAiProvider, type Provider } from "../provider";

function credentialStore(): CredentialStore {
  return createCredentialStore({
    apiKey: undefined,
    baseUrl: DEFAULT_OPENAI_BASE_URL,
    chatModel: DEFAULT_OPENAI_MODEL,
    transcribeModel: DEFAULT_OPENAI_TRANSCRIBE_MODEL,
  });
}

function fakeProvider(
  text = "你好",
): { provider: Provider; calls: TranscribeRequestBody[] } {
  const calls: TranscribeRequestBody[] = [];
  const provider: Provider = {
    translate: async () => [],
    studyPack: async () => {
      throw new Error("studyPack is not used by transcribe tests");
    },
    mergeStudyPacks: async () => {
      throw new Error("mergeStudyPacks is not used by transcribe tests");
    },
    transcribe: async (audio, mimeType, language) => {
      calls.push({
        audio,
        mimeType,
        language,
        consent: true,
      });
      return { text };
    },
    testCredentials: async () => {
      throw new Error("testCredentials is not used by transcribe tests");
    },
  };
  return { provider, calls };
}

function deps(
  provider: Provider,
  credentials: CredentialStore = credentialStore(),
): HandlerDeps {
  return { credentials, getMode: () => "live", provider };
}

function request(
  overrides: Partial<TranscribeRequestBody> = {},
): TranscribeRequestBody {
  return {
    audio: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
    mimeType: "audio/webm",
    language: "zh",
    consent: true,
    ...overrides,
  };
}

interface CapturedFetch {
  readonly url: string;
  readonly authorization: string;
}

/** Replaces the global fetch for one test and records the outgoing call. */
function useFakeFetch(text = "hello"): {
  calls: CapturedFetch[];
  restore: () => void;
} {
  const calls: CapturedFetch[] = [];
  const globals = globalThis as unknown as { fetch: unknown };
  const original = globals.fetch;
  globals.fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const headers = (init?.headers ?? {}) as unknown as Record<string, string>;
    calls.push({
      url: String(input),
      authorization: headers.authorization ?? "",
    });
    return {
      ok: true,
      status: 200,
      json: async () => ({ text }),
    } as unknown as Response;
  };
  return {
    calls,
    restore: () => {
      globals.fetch = original;
    },
  };
}

describe("POST /v1/transcribe", () => {
  it("rejects a missing consent with 403", async () => {
    const { provider } = fakeProvider();
    const result = await handleTranscribe(
      request({ consent: false }),
      deps(provider),
    );
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({
      error: { code: "consent_required" },
    });
  });

  it("rejects an unsupported language with 400", async () => {
    const { provider } = fakeProvider();
    const result = await handleTranscribe(
      request({ language: "fr" }),
      deps(provider),
    );
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({
      error: { code: "validation_error" },
    });
  });

  it("rejects an unsupported MIME type with 400", async () => {
    const { provider } = fakeProvider();
    const result = await handleTranscribe(
      request({ mimeType: "audio/flac" }),
      deps(provider),
    );
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({
      error: { code: "validation_error" },
    });
  });

  it("rejects an empty audio body with 400", async () => {
    const { provider } = fakeProvider();
    const result = await handleTranscribe(
      request({ audio: Buffer.alloc(0) }),
      deps(provider),
    );
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({
      error: { code: "validation_error" },
    });
  });

  it("rejects audio larger than 10 MB with 400", async () => {
    const { provider } = fakeProvider();
    const result = await handleTranscribe(
      request({ audio: Buffer.alloc(MAX_TRANSCRIBE_AUDIO_BYTES + 1) }),
      deps(provider),
    );
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({
      error: { code: "validation_error" },
    });
  });

  it("returns 503 when the proxy has no OPENAI_API_KEY", async () => {
    const credentials = credentialStore();
    expect(credentials.get().apiKey).toBe("");
    const result = await handleTranscribe(
      request(),
      deps(new OpenAiProvider(credentials), credentials),
    );
    expect(result.status).toBe(503);
    expect(result.body).toMatchObject({
      error: { code: "transcription_unavailable" },
    });
  });

  it("uses the transcription key when the chat provider is generic", async () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: "sk-chat",
      baseUrl: "https://api.ppio.com/v1",
      provider: "generic",
      transcriptionApiKey: "sk-openai",
      transcriptionBaseUrl: "https://asr.example.com/v1",
    });

    const fake = useFakeFetch("hello world");
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "hello world" });
      expect(fake.calls).toEqual([
        {
          url: "https://asr.example.com/v1/audio/transcriptions",
          authorization: "Bearer sk-openai",
        },
      ]);
    } finally {
      fake.restore();
    }
  });

  it("falls back to the chat key and base URL when no transcription key is set", async () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: "sk-chat",
      baseUrl: "https://api.openai.com/v1",
      provider: "openai",
    });

    const fake = useFakeFetch("你好");
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "你好" });
      expect(fake.calls).toEqual([
        {
          url: "https://api.openai.com/v1/audio/transcriptions",
          authorization: "Bearer sk-chat",
        },
      ]);
    } finally {
      fake.restore();
    }
  });

  it("rejects an invalid transcription base URL with 400", () => {
    const credentials = credentialStore();

    let caught: unknown;
    try {
      credentials.set({
        apiKey: "sk-chat",
        transcriptionBaseUrl: "not a url",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe("invalid_credentials");
  });

  it("returns provider text with 200 for every allowed MIME type", async () => {
    const mimeTypes = [
      "audio/webm",
      "audio/mp4",
      "audio/ogg",
      "audio/wav",
    ];
    for (const mimeType of mimeTypes) {
      const { provider, calls } = fakeProvider();
      const audio = Buffer.from([1, 2, 3, 4]);
      const result = await handleTranscribe(
        request({ audio, mimeType }),
        deps(provider),
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "你好" });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        mimeType,
        language: "zh",
      });
      expect(Buffer.compare(calls[0].audio, audio)).toBe(0);
    }
  });

  it("accepts English as the transcription language", async () => {
    const { provider, calls } = fakeProvider("hello");
    const result = await handleTranscribe(
      request({ language: "en" }),
      deps(provider),
    );
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ text: "hello" });
    expect(calls[0].language).toBe("en");
  });
});
