/**
 * Tests for POST /v1/settings/test and the provider credential probes.
 *
 * The server runs on an ephemeral loopback port. fetch is replaced with a fake
 * so no request ever reaches a real provider and no real key is used.
 */

import { describe, expect, it } from "@jest/globals";
import {
  request as httpRequest,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";

import { loadConfig, type ServerConfig } from "../config";
import { createBingyanServer } from "../main";

const TOKEN = "TEST2345";
const CHAT_KEY = "sk-chat-secret-value";
const TRANSCRIBE_KEY = "sk-transcribe-secret-value";
const CHAT_BASE = "https://chat.example.com/v1";
const TRANSCRIBE_BASE = "https://asr.example.com/v1";

interface Running {
  readonly server: Server;
  readonly base: string;
}

interface HttpResult {
  readonly status: number;
  readonly body: string;
}

function configuredConfig(): ServerConfig {
  return loadConfig({
    SETTINGS_TOKEN: TOKEN,
    OPENAI_API_KEY: CHAT_KEY,
    OPENAI_BASE_URL: CHAT_BASE,
    OPENAI_MODEL: "chat-model-x",
    OPENAI_TRANSCRIBE_MODEL: "transcribe-model-x",
  });
}

function keylessConfig(): ServerConfig {
  return loadConfig({ SETTINGS_TOKEN: TOKEN, STUB_MODE: "true" });
}

async function startServer(config: ServerConfig): Promise<Running> {
  const server = createBingyanServer(config);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return { server, base: `http://127.0.0.1:${address.port}` };
}

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function call(
  base: string,
  path: string,
  method: string,
  headers: Record<string, string>,
  body?: string,
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      `${base}${path}`,
      { method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.on("error", reject);
    if (body !== undefined) {
      request.write(body);
    }
    request.end();
  });
}

function postTest(
  base: string,
  body: string,
  token = TOKEN,
): Promise<HttpResult> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token.length > 0) {
    headers["x-settings-token"] = token;
  }
  return call(base, "/v1/settings/test", "POST", headers, body);
}

interface FetchCall {
  readonly url: string;
  readonly authorization: string;
  readonly body: unknown;
}

/** Replaces the global fetch for one test and records outgoing calls. */
function useFakeFetch(
  respond: () => Response,
): { calls: FetchCall[]; restore: () => void } {
  const calls: FetchCall[] = [];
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
      body: init?.body,
    });
    return respond();
  };
  return {
    calls,
    restore: () => {
      globals.fetch = original;
    },
  };
}

function jsonResponse(status: number, payload: unknown): Response {
  const text = JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => payload,
  } as unknown as Response;
}

function saveTranscriptionCredentials(base: string): Promise<HttpResult> {
  return call(
    base,
    "/v1/settings",
    "POST",
    {
      "content-type": "application/json",
      "x-settings-token": TOKEN,
    },
    JSON.stringify({
      apiKey: CHAT_KEY,
      baseUrl: CHAT_BASE,
      chatModel: "chat-model-x",
      transcribeModel: "transcribe-model-x",
      transcriptionApiKey: TRANSCRIBE_KEY,
      transcriptionBaseUrl: TRANSCRIBE_BASE,
    }),
  );
}

describe("POST /v1/settings/test", () => {
  it("requires x-settings-token with 401", async () => {
    const { server, base } = await startServer(keylessConfig());
    try {
      const response = await postTest(
        base,
        JSON.stringify({ target: "chat" }),
        "",
      );
      expect(response.status).toBe(401);
      const body = JSON.parse(response.body) as { error: { code: string } };
      expect(body.error.code).toBe("settings_locked");
      expect(response.body).not.toContain(TOKEN);
    } finally {
      await stopServer(server);
    }
  });

  it("rejects an unknown target with 400", async () => {
    const { server, base } = await startServer(keylessConfig());
    try {
      const response = await postTest(
        base,
        JSON.stringify({ target: "embeddings" }),
      );
      expect(response.status).toBe(400);
      const body = JSON.parse(response.body) as { error: { code: string } };
      expect(body.error.code).toBe("validation_error");
    } finally {
      await stopServer(server);
    }
  });

  it("reports a successful chat probe without leaking the key", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() =>
      jsonResponse(200, { choices: [{ message: { content: "ok" } }] }),
    );
    try {
      const response = await postTest(
        base,
        JSON.stringify({ target: "chat" }),
      );
      expect(response.status).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        ok: true,
        detail: "Chat model responded.",
        model: "chat-model-x",
        baseUrl: CHAT_BASE,
      });
      expect(response.body).not.toContain(CHAT_KEY);
      expect(response.body).not.toContain(TRANSCRIBE_KEY);

      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0].url).toBe(`${CHAT_BASE}/chat/completions`);
      expect(fake.calls[0].authorization).toBe(`Bearer ${CHAT_KEY}`);
      expect(
        JSON.parse(String(fake.calls[0].body)) as Record<string, unknown>,
      ).toMatchObject({
        model: "chat-model-x",
        max_tokens: 1,
        messages: [{ role: "user", content: "ping" }],
      });
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });

  it("maps a chat provider failure to 502 provider_error", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() =>
      jsonResponse(401, {
        error: { message: "Invalid API key for this project." },
      }),
    );
    try {
      const response = await postTest(
        base,
        JSON.stringify({ target: "chat" }),
      );
      expect(response.status).toBe(502);
      expect(JSON.parse(response.body)).toEqual({
        error: {
          code: "provider_error",
          message: "Invalid API key for this project.",
        },
      });
      expect(response.body).not.toContain(CHAT_KEY);
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });

  it("reports a successful transcription probe without leaking the key", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() => jsonResponse(200, { text: "" }));
    try {
      const saved = await saveTranscriptionCredentials(base);
      expect(saved.status).toBe(200);

      const response = await postTest(
        base,
        JSON.stringify({ target: "transcription" }),
      );
      expect(response.status).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        ok: true,
        detail: "Transcription endpoint responded.",
        model: "transcribe-model-x",
        baseUrl: TRANSCRIBE_BASE,
      });
      expect(response.body).not.toContain(TRANSCRIBE_KEY);
      expect(response.body).not.toContain(CHAT_KEY);

      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0].url).toBe(`${TRANSCRIBE_BASE}/audio/transcriptions`);
      expect(fake.calls[0].authorization).toBe(`Bearer ${TRANSCRIBE_KEY}`);

      const form = fake.calls[0].body as FormData;
      expect(form.get("model")).toBe("transcribe-model-x");
      expect(form.get("language")).toBe("zh");
      expect(form.get("response_format")).toBe("json");
      const file = form.get("file") as Blob | null;
      expect(file).not.toBeNull();
      expect(file?.type).toBe("audio/wav");
      expect(file?.size).toBeGreaterThan(44);
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });

  it("maps a 404 transcription failure to 502 with the provider message", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() =>
      jsonResponse(404, {
        error: {
          message: "The model `transcribe-model-x` does not exist",
        },
      }),
    );
    try {
      const saved = await saveTranscriptionCredentials(base);
      expect(saved.status).toBe(200);

      const response = await postTest(
        base,
        JSON.stringify({ target: "transcription" }),
      );
      expect(response.status).toBe(502);
      const body = JSON.parse(response.body) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe("provider_error");
      expect(body.error.message).toContain("does not exist");
      expect(response.body).not.toContain(TRANSCRIBE_KEY);
      expect(response.body).not.toContain(CHAT_KEY);
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });

  it("returns 503 with a clear message when no key is saved", async () => {
    const { server, base } = await startServer(keylessConfig());
    try {
      const chat = await postTest(base, JSON.stringify({ target: "chat" }));
      expect(chat.status).toBe(503);
      const chatBody = JSON.parse(chat.body) as {
        error: { code: string; message: string };
      };
      expect(chatBody.error.code).toBe("provider_not_configured");
      expect(chatBody.error.message.length).toBeGreaterThan(0);

      const transcription = await postTest(
        base,
        JSON.stringify({ target: "transcription" }),
      );
      expect(transcription.status).toBe(503);
      const transcriptionBody = JSON.parse(transcription.body) as {
        error: { code: string; message: string };
      };
      expect(transcriptionBody.error.code).toBe("transcription_unavailable");
      expect(transcriptionBody.error.message.length).toBeGreaterThan(0);
    } finally {
      await stopServer(server);
    }
  });
});
