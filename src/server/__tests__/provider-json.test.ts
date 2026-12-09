/**
 * Provider JSON-mode compatibility tests.
 *
 * Some OpenAI-compatible chat providers reject `response_format` or wrap JSON
 * in prose/fences. These tests fake fetch, so no key or network is involved.
 */

import { afterEach, describe, expect, it } from "@jest/globals";

import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
} from "../config";
import { ApiError } from "../contracts";
import {
  createCredentialStore,
  type CredentialStore,
} from "../credentials";
import { OpenAiProvider } from "../provider";

const KEY = "sk-provider-secret-123";

function credentials(): CredentialStore {
  const store = createCredentialStore({
    apiKey: undefined,
    baseUrl: DEFAULT_OPENAI_BASE_URL,
    chatModel: DEFAULT_OPENAI_MODEL,
    transcribeModel: DEFAULT_OPENAI_TRANSCRIBE_MODEL,
  });
  store.set({
    apiKey: KEY,
    baseUrl: "https://chat.example.com/v1",
    chatModel: "chat-model-x",
  });
  return store;
}

function okResponse(content: string): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content } }],
    }),
    text: async () => "",
  } as unknown as Response;
}

function errorResponse(status: number, message: string): Response {
  const payload = { error: { message } };
  return {
    ok: false,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

function translation(content: string): string {
  return JSON.stringify({
    translations: [{ id: "seg-1", text: content, confidence: 0.9 }],
  });
}

const INPUT = {
  targetLang: "en" as const,
  segments: [{ id: "seg-1", zh: "你好" }],
  consent: { cloudTranslation: true as const },
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  (globalThis as { fetch: unknown }).fetch = originalFetch;
});

describe("OpenAiProvider JSON mode", () => {
  it("retries once without response_format when a provider rejects it", async () => {
    const bodies: Record<string, unknown>[] = [];
    let call = 0;
    (globalThis as { fetch: unknown }).fetch = async (
      _input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      call += 1;
      if (call === 1) {
        return errorResponse(400, "Unsupported parameter: response_format");
      }
      return okResponse(translation("hello"));
    };

    const result = await new OpenAiProvider(credentials()).translate(INPUT);

    expect(result[0].text).toBe("hello");
    expect(bodies).toHaveLength(2);
    expect(bodies[0].response_format).toEqual({ type: "json_object" });
    expect(bodies[1].response_format).toBeUndefined();
  });

  it("does not retry a 400 that is unrelated to JSON mode", async () => {
    let calls = 0;
    (globalThis as { fetch: unknown }).fetch = async (): Promise<Response> => {
      calls += 1;
      return errorResponse(400, "The model does not exist.");
    };

    await expect(
      new OpenAiProvider(credentials()).translate(INPUT),
    ).rejects.toBeInstanceOf(ApiError);
    expect(calls).toBe(1);
  });

  it("parses JSON wrapped in a ```json fence", async () => {
    (globalThis as { fetch: unknown }).fetch = async (): Promise<Response> =>
      okResponse("```json\n" + translation("fenced") + "\n```");

    const result = await new OpenAiProvider(credentials()).translate(INPUT);
    expect(result[0].text).toBe("fenced");
  });

  it("parses JSON surrounded by leading and trailing prose", async () => {
    (globalThis as { fetch: unknown }).fetch = async (): Promise<Response> =>
      okResponse(
        `Here is the result:\n${translation("prose")}\nLet me know if you need more.`,
      );

    const result = await new OpenAiProvider(credentials()).translate(INPUT);
    expect(result[0].text).toBe("prose");
  });

  it("calls the PPIO v1 chat completions URL for the PPIO preset base", async () => {
    const store = createCredentialStore({
      apiKey: undefined,
      baseUrl: DEFAULT_OPENAI_BASE_URL,
      chatModel: DEFAULT_OPENAI_MODEL,
      transcribeModel: DEFAULT_OPENAI_TRANSCRIBE_MODEL,
    });
    store.set({
      apiKey: KEY,
      baseUrl: "https://api.ppio.com/openai/v1",
      chatModel: "zai-org/glm-5.3-flash",
      provider: "generic",
    });

    let requested = "";
    (globalThis as { fetch: unknown }).fetch = async (
      input: string | URL | Request,
    ): Promise<Response> => {
      requested = String(input);
      return okResponse(translation("hello"));
    };

    await new OpenAiProvider(store).translate(INPUT);

    expect(requested).toBe(
      "https://api.ppio.com/openai/v1/chat/completions",
    );
  });

  it("includes the provider message in a non-2xx error and redacts the key", async () => {
    (globalThis as { fetch: unknown }).fetch = async (): Promise<Response> =>
      errorResponse(401, `Invalid key ${KEY} for this project.`);

    let caught: unknown;
    try {
      await new OpenAiProvider(credentials()).translate(INPUT);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const message = (caught as ApiError).message;
    expect(message).toContain("Invalid key");
    expect(message).toContain("for this project.");
    expect(message).toContain("[redacted]");
    expect(message).not.toContain(KEY);
  });
});
