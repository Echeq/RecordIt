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
    transcribe: async (audio, mimeType, language) => {
      calls.push({
        audio,
        mimeType,
        language,
        consent: true,
      });
      return { text };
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
