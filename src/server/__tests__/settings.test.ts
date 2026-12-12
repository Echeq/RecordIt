/**
 * Settings and provider-gating tests.
 *
 * Everything runs in-process: the credential store is exercised directly (the
 * /v1/settings routes delegate to it) and transcription runs through the pure
 * handler with the live OpenAI-compatible provider. No sockets, no network,
 * no real keys.
 */

import { describe, expect, it } from "@jest/globals";

import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
} from "../config";
import {
  createCredentialStore,
  DEFAULT_TRANSCRIPTION_BASE_URL,
  type CredentialStore,
} from "../credentials";
import { ApiError, type TranscribeRequestBody } from "../contracts";
import { handleTranscribe, type HandlerDeps } from "../handlers";
import { OpenAiProvider } from "../provider";

function credentialStore(): CredentialStore {
  return createCredentialStore({
    apiKey: undefined,
    baseUrl: DEFAULT_OPENAI_BASE_URL,
    chatModel: DEFAULT_OPENAI_MODEL,
    transcribeModel: DEFAULT_OPENAI_TRANSCRIBE_MODEL,
  });
}

function request(): TranscribeRequestBody {
  return {
    audio: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
    mimeType: "audio/webm",
    language: "zh",
    consent: true,
  };
}

describe("runtime settings provider", () => {
  it("defaults to the openai provider from the environment", () => {
    const credentials = credentialStore();

    expect(credentials.get().provider).toBe("openai");
    expect(credentials.publicView().provider).toBe("openai");
  });

  it("accepts provider=generic and exposes it in get and publicView", () => {
    const credentials = credentialStore();

    const updated = credentials.set({
      apiKey: "sk-test",
      baseUrl: "https://api.deepseek.com",
      chatModel: "deepseek-chat",
      provider: "generic",
    });

    expect(updated.provider).toBe("generic");
    expect(credentials.get().provider).toBe("generic");
    const view = credentials.publicView();
    expect(view.provider).toBe("generic");
    expect(view.configured).toBe(true);
    expect(view.baseUrl).toBe("https://api.deepseek.com");
    expect(view.chatModel).toBe("deepseek-chat");
    // The key never appears in the public projection.
    expect(JSON.stringify(view)).not.toContain("sk-test");
  });

  it("defaults the provider to openai when the update omits it", () => {
    const credentials = credentialStore();

    credentials.set({ apiKey: "sk-test" });

    expect(credentials.get().provider).toBe("openai");
  });

  it("rejects an unknown provider with 400 invalid_credentials", () => {
    const credentials = credentialStore();

    let caught: unknown;
    try {
      credentials.set({ apiKey: "sk-test", provider: "palm" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe("invalid_credentials");
    // The rejected update must not change the store.
    expect(credentials.get().provider).toBe("openai");
  });

  it("falls back to the environment provider (openai) after clear", () => {
    const credentials = credentialStore();
    credentials.set({ apiKey: "sk-test", provider: "generic" });
    expect(credentials.get().provider).toBe("generic");

    credentials.clear();

    expect(credentials.get().provider).toBe("openai");
    expect(credentials.publicView().provider).toBe("openai");
    expect(credentials.isConfigured()).toBe(false);
  });

  it("keeps live mode with a generic provider and a runtime key", () => {
    const credentials = credentialStore();

    credentials.set({ apiKey: "sk-test", provider: "generic" });

    // getMode() in main.ts switches to live exactly when the source is a
    // runtime key, regardless of the provider kind.
    expect(credentials.get().source).toBe("runtime");
    expect(credentials.isConfigured()).toBe(true);
  });
});

describe("transcription credentials", () => {
  it("keeps transcription credentials separate from the chat provider", () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: "sk-chat",
      baseUrl: "https://api.ppio.com/v1",
      provider: "generic",
      transcriptionApiKey: "sk-openai",
    });

    const current = credentials.get();
    expect(current.provider).toBe("generic");
    expect(current.apiKey).toBe("sk-chat");
    expect(current.transcriptionApiKey).toBe("sk-openai");
    expect(current.transcriptionBaseUrl).toBe(DEFAULT_TRANSCRIPTION_BASE_URL);

    const view = credentials.publicView();
    expect(view.provider).toBe("generic");
    expect(view.transcription).toEqual({
      configured: true,
      baseUrl: DEFAULT_TRANSCRIPTION_BASE_URL,
    });
    // Neither key appears in the public projection.
    expect(JSON.stringify(view)).not.toContain("sk-openai");
    expect(JSON.stringify(view)).not.toContain("sk-chat");
  });

  it("trims the transcription values and clears them with empty strings", () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: "sk-chat",
      transcriptionApiKey: "  sk-openai  ",
      transcriptionBaseUrl: "  https://api.openai.com/v1/  ",
    });

    expect(credentials.get().transcriptionApiKey).toBe("sk-openai");
    expect(credentials.get().transcriptionBaseUrl).toBe(
      "https://api.openai.com/v1",
    );

    credentials.set({
      apiKey: "sk-chat",
      transcriptionApiKey: "",
      transcriptionBaseUrl: "",
    });

    expect(credentials.get().transcriptionApiKey).toBe("");
    expect(credentials.get().transcriptionBaseUrl).toBe(
      DEFAULT_TRANSCRIPTION_BASE_URL,
    );
    expect(credentials.publicView().transcription.configured).toBe(false);
  });

  it("rejects an invalid transcription base URL with 400", () => {
    const credentials = credentialStore();

    let caught: unknown;
    try {
      credentials.set({
        apiKey: "sk-chat",
        transcriptionBaseUrl: "ftp://example.com",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe("invalid_credentials");
    // The rejected update must not change the store.
    expect(credentials.get().transcriptionApiKey).toBe("");
  });

  it("clears transcription credentials when the runtime settings are cleared", () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: "sk-chat",
      transcriptionApiKey: "sk-openai",
      transcriptionBaseUrl: "https://asr.example.com/v1",
    });

    credentials.clear();

    const view = credentials.publicView();
    expect(view.transcription).toEqual({
      configured: false,
      baseUrl: DEFAULT_TRANSCRIPTION_BASE_URL,
    });
    expect(credentials.get().transcriptionApiKey).toBe("");
  });

  it("keeps the key-missing 503 code when no key is available", async () => {
    const credentials = credentialStore();
    expect(credentials.get().apiKey).toBe("");
    const deps: HandlerDeps = {
      credentials,
      getMode: () => "live",
      provider: new OpenAiProvider(credentials),
    };

    const result = await handleTranscribe(request(), deps);

    expect(result.status).toBe(503);
    expect(result.body).toMatchObject({
      error: { code: "transcription_unavailable" },
    });
  });
});

describe("transcription API setting", () => {
  it("defaults to openai from the environment and restores it on clear", () => {
    const credentials = credentialStore();
    expect(credentials.get().transcriptionApi).toBe("openai");
    expect(credentials.publicView().transcriptionApi).toBe("openai");

    credentials.set({ apiKey: "sk-chat", transcriptionApi: "qwen-asr" });
    expect(credentials.get().transcriptionApi).toBe("qwen-asr");

    credentials.clear();

    expect(credentials.get().transcriptionApi).toBe("openai");
    expect(credentials.publicView().transcriptionApi).toBe("openai");
  });

  it("accepts qwen-asr and exposes it as a top-level field of the status", () => {
    const credentials = credentialStore();

    const updated = credentials.set({
      apiKey: "sk-chat",
      transcriptionApiKey: "sk-dashscope",
      transcriptionApi: "qwen-asr",
    });

    expect(updated.transcriptionApi).toBe("qwen-asr");
    const view = credentials.publicView();
    expect(view.transcriptionApi).toBe("qwen-asr");
    // The transcription summary itself keeps its shape.
    expect(view.transcription).toEqual({
      configured: true,
      baseUrl: DEFAULT_TRANSCRIPTION_BASE_URL,
    });
    expect(JSON.stringify(view)).not.toContain("sk-dashscope");
    expect(JSON.stringify(view)).not.toContain("sk-chat");
  });

  it("keeps the current transcription API when an update omits the field", () => {
    const credentials = credentialStore();
    credentials.set({ apiKey: "sk-chat", transcriptionApi: "qwen-asr" });

    credentials.set({ apiKey: "sk-chat" });

    expect(credentials.get().transcriptionApi).toBe("qwen-asr");
    expect(credentials.publicView().transcriptionApi).toBe("qwen-asr");
  });

  it("accepts a transcription-only update and preserves the chat credentials", () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: "sk-chat",
      baseUrl: "https://api.ppio.com/openai/v1",
      chatModel: "zai-org/glm-5.3-flash",
      provider: "generic",
    });

    credentials.set({
      transcriptionApiKey: "sk-asr",
      transcriptionBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
      transcriptionApi: "qwen-asr",
      transcribeModel: "qwen3-asr-flash",
    });

    const current = credentials.get();
    expect(current.apiKey).toBe("sk-chat");
    expect(current.baseUrl).toBe("https://api.ppio.com/openai/v1");
    expect(current.chatModel).toBe("zai-org/glm-5.3-flash");
    expect(current.provider).toBe("generic");
    expect(current.transcriptionApiKey).toBe("sk-asr");
    expect(current.transcriptionBaseUrl).toBe(
      "https://dashscope.aliyuncs.com/api/v1",
    );
    expect(current.transcriptionApi).toBe("qwen-asr");
    expect(current.transcribeModel).toBe("qwen3-asr-flash");
    expect(current.source).toBe("runtime");

    const view = credentials.publicView();
    expect(view.transcription.configured).toBe(true);
    expect(view.transcriptionApi).toBe("qwen-asr");
    expect(JSON.stringify(view)).not.toContain("sk-chat");
    expect(JSON.stringify(view)).not.toContain("sk-asr");
  });

  it("preserves the chat key when a clear-style update empties the transcription key", () => {
    const credentials = credentialStore();
    credentials.set({ apiKey: "sk-chat", transcriptionApiKey: "sk-asr" });

    credentials.set({ transcriptionApiKey: "" });

    expect(credentials.get().apiKey).toBe("sk-chat");
    expect(credentials.get().transcriptionApiKey).toBe("");
    expect(credentials.publicView().transcription.configured).toBe(false);
  });

  it("rejects an unknown value with 400 invalid_credentials and keeps the store", () => {
    const credentials = credentialStore();
    credentials.set({ apiKey: "sk-chat", transcriptionApi: "qwen-asr" });

    let caught: unknown;
    try {
      credentials.set({
        apiKey: "sk-chat",
        transcriptionApi: "whisper",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe("invalid_credentials");
    expect(apiError.details).toEqual([
      "transcriptionApi: expected one of openai, qwen-asr",
    ]);
    // The rejected update must not change the store.
    expect(credentials.get().transcriptionApi).toBe("qwen-asr");
  });
});
