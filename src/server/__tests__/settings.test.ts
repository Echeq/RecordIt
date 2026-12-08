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

describe("transcription provider gating", () => {
  it("returns 503 transcription_unsupported_provider for generic even with a key", async () => {
    const credentials = credentialStore();
    credentials.set({ apiKey: "sk-test", provider: "generic" });
    const deps: HandlerDeps = {
      credentials,
      getMode: () => "live",
      provider: new OpenAiProvider(credentials),
    };

    const result = await handleTranscribe(request(), deps);

    expect(result.status).toBe(503);
    expect(result.body).toMatchObject({
      error: { code: "transcription_unsupported_provider" },
    });
  });

  it("refuses transcription on the provider itself for generic", async () => {
    const credentials = credentialStore();
    credentials.set({ apiKey: "sk-test", provider: "generic" });

    await expect(
      new OpenAiProvider(credentials).transcribe(
        request().audio,
        request().mimeType,
        "zh",
      ),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 503,
      code: "transcription_unsupported_provider",
    });
  });

  it("keeps the key-missing 503 code for the openai provider", async () => {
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
