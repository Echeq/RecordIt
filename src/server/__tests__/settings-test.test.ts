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
import {
  createSilentWav,
  setRealtimeSocketFactory,
  type RealtimeSocket,
  type RealtimeSocketEvent,
  type RealtimeSocketFactory,
} from "../provider";

const TOKEN = "TEST2345";
const CHAT_KEY = "sk-chat-secret-value";
const TRANSCRIBE_KEY = "sk-transcribe-secret-value";
const CHAT_BASE = "https://chat.example.com/v1";
const TRANSCRIBE_BASE = "https://asr.example.com/v1";
const QWEN_BASE = "https://dashscope.aliyuncs.com/compatible-mode/v1";
const DASHSCOPE_BASE = "https://dashscope.aliyuncs.com/api/v1";
const QWEN_MODEL = "qwen3-asr-flash";
const REALTIME_MODEL = "qwen3-asr-flash-realtime";
/** A workspace-specific host of Alibaba Cloud, with the DashScope suffix. */
const REALTIME_BASE =
  "https://ws-example.cn-beijing.maas.aliyuncs.com/api/v1";
/** The realtime WebSocket endpoint on the host of REALTIME_BASE. */
const REALTIME_URL =
  `wss://ws-example.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime` +
  `?model=${REALTIME_MODEL}`;
/** The server event that carries the final text of one utterance. */
const COMPLETED = "conversation.item.input_audio_transcription.completed";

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
  readonly headers: Record<string, string>;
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
      headers,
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

function saveTranscriptionCredentials(
  base: string,
  overrides: Record<string, unknown> = {},
): Promise<HttpResult> {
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
      ...overrides,
    }),
  );
}

/** Reads the top-level `transcriptionApi` field of a settings response. */
function transcriptionApiOf(result: HttpResult): unknown {
  return (JSON.parse(result.body) as { transcriptionApi?: unknown })
    .transcriptionApi;
}

/**
 * A WebSocket stand-in. It records what the proxy sends and lets a test play
 * the server.
 */
class FakeRealtimeSocket implements RealtimeSocket {
  readonly sent: string[] = [];

  private readonly listeners = new Map<
    string,
    ((event: RealtimeSocketEvent) => void)[]
  >();

  constructor(
    readonly url: string,
    readonly headers: Readonly<Record<string, string>>,
  ) {}

  addEventListener(
    type: "open" | "message" | "error" | "close",
    listener: (event: RealtimeSocketEvent) => void,
  ): void {
    const registered = this.listeners.get(type) ?? [];
    registered.push(listener);
    this.listeners.set(type, registered);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    // Nothing to release on a fake connection.
  }

  /** Plays the server accepting the connection. */
  open(): void {
    this.emit("open");
  }

  /** Plays one server event, as the JSON text the server sends it in. */
  receive(event: Record<string, unknown>): void {
    this.emit("message", { data: JSON.stringify(event) });
  }

  private emit(
    type: "open" | "message" | "error" | "close",
    event: RealtimeSocketEvent = {},
  ): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  /** The client events the proxy sent, decoded. */
  sentEvents(): Record<string, unknown>[] {
    return this.sent.map(
      (message) => JSON.parse(message) as Record<string, unknown>,
    );
  }
}

/** Plays the server for the proxy and reports every connection it opens. */
class FakeRealtimeSocketServer {
  private readonly waiting: ((socket: FakeRealtimeSocket) => void)[] = [];

  /** The factory the proxy calls for every connection. */
  readonly connect: RealtimeSocketFactory = (url, headers) => {
    const socket = new FakeRealtimeSocket(url, headers);
    this.waiting.shift()?.(socket);
    return socket;
  };

  /** Resolves with the next connection the proxy opens. */
  next(): Promise<FakeRealtimeSocket> {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
    });
  }
}

/** Replaces the WebSocket client with fake sockets for one test. */
function installFakeRealtimeSockets(): {
  server: FakeRealtimeSocketServer;
  restore: () => void;
} {
  const globals = globalThis as unknown as { WebSocket?: unknown };
  const runtimeClient = globals.WebSocket;
  // The proxy answers 503 when the runtime has no WebSocket client, which
  // not every test environment provides. The fake sockets never use it.
  if (typeof runtimeClient !== "function") {
    globals.WebSocket = class {};
  }
  const server = new FakeRealtimeSocketServer();
  setRealtimeSocketFactory(server.connect);
  return {
    server,
    restore: () => {
      setRealtimeSocketFactory(undefined);
      globals.WebSocket = runtimeClient;
    },
  };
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

  it("probes Qwen3-ASR through chat/completions without leaking the key", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() =>
      jsonResponse(200, { choices: [{ message: { content: "" } }] }),
    );
    try {
      const saved = await saveTranscriptionCredentials(base, {
        transcriptionApi: "qwen-asr",
        transcribeModel: QWEN_MODEL,
        transcriptionBaseUrl: QWEN_BASE,
      });
      expect(saved.status).toBe(200);

      const response = await postTest(
        base,
        JSON.stringify({ target: "transcription" }),
      );
      expect(response.status).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        ok: true,
        detail: "Transcription endpoint responded.",
        model: QWEN_MODEL,
        baseUrl: QWEN_BASE,
      });
      expect(response.body).not.toContain(TRANSCRIBE_KEY);
      expect(response.body).not.toContain(CHAT_KEY);

      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0].url).toBe(`${QWEN_BASE}/chat/completions`);
      expect(fake.calls[0].authorization).toBe(`Bearer ${TRANSCRIBE_KEY}`);

      const body = JSON.parse(String(fake.calls[0].body)) as {
        model: string;
        stream: boolean;
        asr_options: { language: string; enable_itn: boolean };
        messages: {
          content: { type: string; input_audio: { data: string } }[];
        }[];
      };
      expect(body.model).toBe(QWEN_MODEL);
      expect(body.stream).toBe(false);
      expect(body.asr_options).toEqual({ language: "zh", enable_itn: true });
      const part = body.messages[0].content[0];
      expect(part.type).toBe("input_audio");
      // The probe sends the same short silence as the OpenAI-compatible one,
      // carried as a data URI instead of a multipart file.
      const prefix = "data:audio/wav;base64,";
      expect(part.input_audio.data.startsWith(prefix)).toBe(true);
      const audio = Buffer.from(
        part.input_audio.data.slice(prefix.length),
        "base64",
      );
      expect(Buffer.compare(audio, createSilentWav())).toBe(0);
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });

  it("probes Qwen3-ASR through the native DashScope endpoint", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() =>
      jsonResponse(200, {
        output: { choices: [{ message: { content: [{ text: "" }] } }] },
      }),
    );
    try {
      const saved = await saveTranscriptionCredentials(base, {
        transcriptionApi: "qwen-asr",
        transcribeModel: QWEN_MODEL,
        transcriptionBaseUrl: DASHSCOPE_BASE,
      });
      expect(saved.status).toBe(200);

      const response = await postTest(
        base,
        JSON.stringify({ target: "transcription" }),
      );
      expect(response.status).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        ok: true,
        detail: "Transcription endpoint responded.",
        model: QWEN_MODEL,
        baseUrl: DASHSCOPE_BASE,
      });
      expect(response.body).not.toContain(TRANSCRIBE_KEY);
      expect(response.body).not.toContain(CHAT_KEY);

      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0].url).toBe(
        `${DASHSCOPE_BASE}/services/aigc/multimodal-generation/generation`,
      );
      expect(fake.calls[0].headers).toEqual({
        "content-type": "application/json",
        authorization: `Bearer ${TRANSCRIBE_KEY}`,
        "x-dashscope-sse": "disable",
      });

      const body = JSON.parse(String(fake.calls[0].body)) as {
        model: string;
        input: { messages: { content: { audio: string }[] }[] };
        parameters: { result_format: string; asr_options: unknown };
      };
      expect(body.model).toBe(QWEN_MODEL);
      expect(body.parameters).toEqual({
        result_format: "message",
        asr_options: { language: "zh", enable_itn: true },
      });
      const audio = body.input.messages[0].content[0].audio;
      const prefix = "data:audio/wav;base64,";
      expect(audio.startsWith(prefix)).toBe(true);
      expect(
        Buffer.compare(
          Buffer.from(audio.slice(prefix.length), "base64"),
          createSilentWav(),
        ),
      ).toBe(0);
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });

  it("reports a Qwen3-ASR base URL with an unsupported ending as 502", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() => jsonResponse(200, {}));
    try {
      const saved = await saveTranscriptionCredentials(base, {
        transcriptionApi: "qwen-asr",
        transcribeModel: QWEN_MODEL,
        transcriptionBaseUrl: "https://dashscope.aliyuncs.com/v1",
      });
      expect(saved.status).toBe(200);

      const response = await postTest(
        base,
        JSON.stringify({ target: "transcription" }),
      );
      expect(response.status).toBe(502);
      expect(JSON.parse(response.body)).toEqual({
        error: {
          code: "transcription_provider_error",
          message:
            "The transcription base URL for Qwen3-ASR must end in /api/v1 or /compatible-mode/v1.",
        },
      });
      expect(fake.calls).toHaveLength(0);
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });

  it("probes the realtime model over WebSocket and succeeds when the session finishes", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() => jsonResponse(500, {}));
    const realtime = installFakeRealtimeSockets();
    try {
      const saved = await saveTranscriptionCredentials(base, {
        transcriptionApi: "qwen-asr",
        transcribeModel: REALTIME_MODEL,
        transcriptionBaseUrl: REALTIME_BASE,
      });
      expect(saved.status).toBe(200);

      // Silence normally yields no transcript, but a transcript before the
      // finished session must be accepted as well.
      const transcripts: readonly (readonly string[])[] = [[], ["你好"]];
      for (const recognised of transcripts) {
        // Asked for first, so the connection cannot be opened before it is.
        const connection = realtime.server.next();
        const probing = postTest(
          base,
          JSON.stringify({ target: "transcription" }),
        );
        const socket = await connection;
        expect(socket.url).toBe(REALTIME_URL);
        expect(socket.headers).toEqual({
          authorization: `Bearer ${TRANSCRIBE_KEY}`,
          "openai-beta": "realtime=v1",
        });

        socket.open();
        // The probe streams the samples of the silent WAV, without its
        // 44-byte header, through the same session as a transcription.
        const events = socket.sentEvents();
        expect(events.map((event) => event.type)).toEqual([
          "session.update",
          "input_audio_buffer.append",
          "input_audio_buffer.commit",
          "session.finish",
        ]);
        expect(events[0].session).toMatchObject({
          input_audio_transcription: { language: "zh" },
          turn_detection: null,
        });
        const silence = createSilentWav();
        const audio = Buffer.from(String(events[1].audio), "base64");
        expect(audio.length).toBe(silence.length - 44);
        expect(Buffer.compare(audio, silence.subarray(44))).toBe(0);

        for (const transcript of recognised) {
          socket.receive({ type: COMPLETED, transcript });
        }
        socket.receive({ type: "session.finished" });

        const response = await probing;
        expect(response.status).toBe(200);
        expect(JSON.parse(response.body)).toEqual({
          ok: true,
          detail: "Transcription endpoint responded.",
          model: REALTIME_MODEL,
          baseUrl: REALTIME_BASE,
        });
        expect(response.body).not.toContain(TRANSCRIBE_KEY);
        expect(response.body).not.toContain(CHAT_KEY);
      }
      // Nothing is sent over HTTP for the realtime model.
      expect(fake.calls).toHaveLength(0);
    } finally {
      realtime.restore();
      fake.restore();
      await stopServer(server);
    }
  });

  it("reports an error event of the realtime model as 502 provider_error without leaking the key", async () => {
    const { server, base } = await startServer(configuredConfig());
    const realtime = installFakeRealtimeSockets();
    try {
      const saved = await saveTranscriptionCredentials(base, {
        transcriptionApi: "qwen-asr",
        transcribeModel: REALTIME_MODEL,
        transcriptionBaseUrl: QWEN_BASE,
      });
      expect(saved.status).toBe(200);

      const connection = realtime.server.next();
      const probing = postTest(
        base,
        JSON.stringify({ target: "transcription" }),
      );
      const socket = await connection;
      socket.open();
      socket.receive({
        type: "error",
        error: { message: `Invalid API key ${TRANSCRIBE_KEY}` },
      });

      const response = await probing;
      expect(response.status).toBe(502);
      expect(JSON.parse(response.body)).toMatchObject({
        error: { code: "provider_error" },
      });
      expect(response.body).toContain("Invalid API key");
      expect(response.body).not.toContain(TRANSCRIBE_KEY);
      expect(response.body).not.toContain(CHAT_KEY);
    } finally {
      realtime.restore();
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

describe("POST /v1/transcribe with raw PCM", () => {
  it("checks the rate of the content type and sends accepted PCM as a WAV file", async () => {
    const { server, base } = await startServer(configuredConfig());
    const fake = useFakeFetch(() => jsonResponse(200, { text: "hello" }));
    try {
      const transcribe = (
        contentType: string,
        body: string,
      ): Promise<HttpResult> =>
        call(base, "/v1/transcribe", "POST", {
          "content-type": contentType,
          "x-language": "zh",
          "x-consent": "true",
        }, body);

      // The rate parameter must reach the handler for it to be checked.
      const wrongRate = await transcribe("audio/pcm; rate=8000", "ab");
      expect(wrongRate.status).toBe(400);
      expect(JSON.parse(wrongRate.body)).toMatchObject({
        error: {
          code: "validation_error",
          details: [expect.stringContaining("16000 Hz")],
        },
      });

      const odd = await transcribe("audio/pcm", "abc");
      expect(odd.status).toBe(400);
      expect(JSON.parse(odd.body)).toMatchObject({
        error: {
          code: "validation_error",
          details: [expect.stringContaining("even")],
        },
      });
      expect(fake.calls).toHaveLength(0);

      // At 16000 Hz the audio reaches the provider wrapped as a WAV file.
      const accepted = await transcribe("audio/pcm; rate=16000", "ab");
      expect(accepted.status).toBe(200);
      expect(JSON.parse(accepted.body)).toEqual({ text: "hello" });
      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0].url).toMatch(/\/audio\/transcriptions$/);
      const file = (fake.calls[0].body as FormData).get("file");
      if (!(file instanceof Blob)) {
        throw new Error("The request carries no file part.");
      }
      expect(file.type).toBe("audio/wav");
      const wav = Buffer.from(await file.arrayBuffer());
      expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(wav.subarray(44).toString("ascii")).toBe("ab");
    } finally {
      fake.restore();
      await stopServer(server);
    }
  });
});

describe("transcriptionApi round trip through /v1/settings", () => {
  it("stores qwen-asr and returns it in every settings status", async () => {
    const { server, base } = await startServer(configuredConfig());
    const authorized = { "x-settings-token": TOKEN };
    const post = (body: Record<string, unknown>): Promise<HttpResult> =>
      call(base, "/v1/settings", "POST", {
        "content-type": "application/json",
        ...authorized,
      }, JSON.stringify(body));
    try {
      // The environment only configures the OpenAI-compatible endpoint.
      const initial = await call(base, "/v1/settings", "GET", {});
      expect(transcriptionApiOf(initial)).toBe("openai");

      // POST with qwen-asr is accepted and its status returns the value.
      const saved = await post({
        apiKey: CHAT_KEY,
        transcriptionApiKey: TRANSCRIBE_KEY,
        transcriptionApi: "qwen-asr",
        transcriptionBaseUrl: QWEN_BASE,
        transcribeModel: QWEN_MODEL,
      });
      expect(saved.status).toBe(200);
      expect(transcriptionApiOf(saved)).toBe("qwen-asr");

      // GET returns the stored value.
      const loaded = await call(base, "/v1/settings", "GET", {});
      expect(transcriptionApiOf(loaded)).toBe("qwen-asr");

      // An unknown value is a 400 validation error that changes nothing.
      const rejected = await post({
        apiKey: CHAT_KEY,
        transcriptionApi: "whisper",
      });
      expect(rejected.status).toBe(400);
      expect(JSON.parse(rejected.body)).toMatchObject({
        error: { code: "invalid_credentials" },
      });
      expect(transcriptionApiOf(await call(base, "/v1/settings", "GET", {}))).toBe(
        "qwen-asr",
      );

      // Omitting the field keeps the current API instead of resetting it.
      const omitted = await post({ apiKey: CHAT_KEY });
      expect(omitted.status).toBe(200);
      expect(transcriptionApiOf(omitted)).toBe("qwen-asr");

      // DELETE restores the environment default.
      const cleared = await call(base, "/v1/settings", "DELETE", authorized);
      expect(cleared.status).toBe(200);
      expect(transcriptionApiOf(cleared)).toBe("openai");
    } finally {
      await stopServer(server);
    }
  });
});
