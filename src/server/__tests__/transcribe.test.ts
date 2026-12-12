/**
 * Contract tests for POST /v1/transcribe.
 *
 * Everything runs in-process: no sockets, no network, no real provider keys
 * and no audio ever leaves the test process.
 */

import { describe, expect, it, jest } from "@jest/globals";

import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
} from "../config";
import {
  ApiError,
  MAX_TRANSCRIBE_AUDIO_BYTES,
  type ApiErrorBody,
  type TranscribeRequestBody,
} from "../contracts";
import {
  createCredentialStore,
  type CredentialStore,
} from "../credentials";
import {
  handleTranscribe,
  type HandlerDeps,
  type HandlerResult,
} from "../handlers";
import {
  OpenAiProvider,
  pcmToWav,
  setRealtimeSocketFactory,
  type Provider,
  type RealtimeSocket,
  type RealtimeSocketEvent,
  type RealtimeSocketFactory,
} from "../provider";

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
      "audio/pcm",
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

const QWEN_KEY = "sk-dashscope-secret";
const CHAT_KEY = "sk-chat";
const QWEN_BASE = "https://dashscope.aliyuncs.com/compatible-mode/v1";
const DASHSCOPE_BASE = "https://dashscope.aliyuncs.com/api/v1";
/** A workspace-specific host, the other form a native base URL can take. */
const DASHSCOPE_WORKSPACE_BASE =
  "https://ws-example.cn-beijing.maas.aliyuncs.com/api/v1";
const UNSUPPORTED_BASE_URL_MESSAGE =
  "The transcription base URL for Qwen3-ASR must end in /api/v1 or /compatible-mode/v1.";
const QWEN_ANSWER = {
  choices: [
    {
      message: { content: "你好，世界", role: "assistant" },
      finish_reason: "stop",
    },
  ],
};
const DASHSCOPE_ANSWER = {
  output: {
    choices: [
      {
        message: { role: "assistant", content: [{ text: "你好，世界" }] },
      },
    ],
  },
  usage: {},
  request_id: "request-1",
};

/** A credential store that transcribes through Alibaba Cloud Qwen3-ASR. */
function qwenCredentials(transcriptionBaseUrl: string = QWEN_BASE): CredentialStore {
  const credentials = credentialStore();
  credentials.set({
    apiKey: CHAT_KEY,
    baseUrl: "https://api.ppio.com/v1",
    provider: "generic",
    transcriptionApi: "qwen-asr",
    transcriptionApiKey: QWEN_KEY,
    transcriptionBaseUrl,
    transcribeModel: "qwen3-asr-flash",
  });
  return credentials;
}

interface QwenFetchCall {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
  readonly signal: AbortSignal | null | undefined;
}

/** Builds a provider answer with the shape the proxy reads. */
function providerResponse(status: number, payload: unknown): Response {
  const text = JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  } as unknown as Response;
}

/** Replaces the global fetch with a Qwen3-ASR stand-in and records the call. */
function installQwenFetch(respond: () => Response): {
  calls: QwenFetchCall[];
  restore: () => void;
} {
  const calls: QwenFetchCall[] = [];
  const globals = globalThis as unknown as { fetch: unknown };
  const original = globals.fetch;
  globals.fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    calls.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      signal: init?.signal,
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

describe("POST /v1/transcribe with Alibaba Cloud Qwen3-ASR", () => {
  it("sends the audio as a data URI to chat/completions and returns the transcript", async () => {
    const credentials = qwenCredentials();
    const fake = installQwenFetch(() => providerResponse(200, QWEN_ANSWER));
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "你好，世界" });

      expect(fake.calls).toHaveLength(1);
      const call = fake.calls[0];
      expect(call.url).toBe(`${QWEN_BASE}/chat/completions`);
      expect(call.headers).toEqual({
        "content-type": "application/json",
        authorization: `Bearer ${QWEN_KEY}`,
      });
      expect(call.signal).toBeInstanceOf(AbortSignal);
      const audio = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).toString("base64");
      expect(call.body).toEqual({
        model: "qwen3-asr-flash",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "input_audio",
                input_audio: {
                  data: `data:audio/webm;base64,${audio}`,
                },
              },
            ],
          },
        ],
        stream: false,
        asr_options: { language: "zh", enable_itn: true },
      });
    } finally {
      fake.restore();
    }
  });

  it("uses the chat key and passes the request language when no transcription key is set", async () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: CHAT_KEY,
      baseUrl: "https://api.ppio.com/v1",
      provider: "generic",
      transcriptionApi: "qwen-asr",
      transcriptionBaseUrl: QWEN_BASE,
      transcribeModel: "qwen3-asr-flash",
    });
    const fake = installQwenFetch(() => providerResponse(200, QWEN_ANSWER));
    try {
      const result = await handleTranscribe(
        request({ language: "en" }),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "你好，世界" });
      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0].url).toBe(`${QWEN_BASE}/chat/completions`);
      expect(fake.calls[0].headers.authorization).toBe(`Bearer ${CHAT_KEY}`);
      expect(fake.calls[0].body).toMatchObject({
        asr_options: { language: "en", enable_itn: true },
      });
    } finally {
      fake.restore();
    }
  });

  it("maps a provider error to 502 provider_error and never echoes a key", async () => {
    const credentials = qwenCredentials();
    const fake = installQwenFetch(() =>
      providerResponse(401, {
        error: {
          message: `Invalid API key ${QWEN_KEY} saved next to ${CHAT_KEY}.`,
        },
      }),
    );
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(502);
      const body = result.body as ApiErrorBody;
      expect(body.error.code).toBe("provider_error");
      expect(body.error.message).toContain("HTTP 401");
      expect(body.error.message).toContain("Invalid API key");
      expect(JSON.stringify(result.body)).not.toContain(QWEN_KEY);
      expect(JSON.stringify(result.body)).not.toContain(CHAT_KEY);
    } finally {
      fake.restore();
    }
  });

  it("maps an answer without the expected shape to 502 invalid_provider_response", async () => {
    const cases: readonly {
      baseUrl: string;
      answers: readonly unknown[];
    }[] = [
      {
        baseUrl: QWEN_BASE,
        answers: [
          { choices: [] },
          { choices: [{ message: { content: 42 } }] },
          { text: "an answer in the shape of the audio endpoint" },
        ],
      },
      {
        baseUrl: DASHSCOPE_BASE,
        answers: [
          { output: { choices: [] } },
          { output: { choices: [{ message: { content: [{ text: 42 }] } }] } },
          {
            // An answer in the shape of the OpenAI-compatible protocol.
            choices: [{ message: { content: "你好，世界" } }],
          },
        ],
      },
    ];
    for (const { baseUrl, answers } of cases) {
      const credentials = qwenCredentials(baseUrl);
      const provider = new OpenAiProvider(credentials);
      for (const answer of answers) {
        const fake = installQwenFetch(() => providerResponse(200, answer));
        try {
          const result = await handleTranscribe(
            request(),
            deps(provider, credentials),
          );
          expect(result.status).toBe(502);
          expect(result.body).toMatchObject({
            error: { code: "invalid_provider_response" },
          });
        } finally {
          fake.restore();
        }
      }
    }
  });

  it("sends the audio as a data URI to the native DashScope endpoint of a workspace host", async () => {
    const credentials = qwenCredentials(DASHSCOPE_WORKSPACE_BASE);
    const fake = installQwenFetch(() =>
      providerResponse(200, DASHSCOPE_ANSWER),
    );
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(200);
      // The transcript is read from output.choices[0].message.content[0].text.
      expect(result.body).toEqual({ text: "你好，世界" });

      expect(fake.calls).toHaveLength(1);
      const call = fake.calls[0];
      expect(call.url).toBe(
        `${DASHSCOPE_WORKSPACE_BASE}/services/aigc/multimodal-generation/generation`,
      );
      expect(call.headers).toEqual({
        "content-type": "application/json",
        authorization: `Bearer ${QWEN_KEY}`,
        "x-dashscope-sse": "disable",
      });
      expect(call.signal).toBeInstanceOf(AbortSignal);
      const audio = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).toString("base64");
      expect(call.body).toEqual({
        model: "qwen3-asr-flash",
        input: {
          messages: [
            { role: "user", content: [{ audio: `data:audio/webm;base64,${audio}` }] },
          ],
        },
        parameters: {
          result_format: "message",
          asr_options: { language: "zh", enable_itn: true },
        },
      });
    } finally {
      fake.restore();
    }
  });

  it("maps a native DashScope error to 502 provider_error without echoing a key", async () => {
    const credentials = qwenCredentials(DASHSCOPE_BASE);
    const fake = installQwenFetch(() =>
      providerResponse(401, {
        code: "InvalidApiKey",
        message: `Invalid API key ${QWEN_KEY} saved next to ${CHAT_KEY}.`,
        request_id: "request-2",
      }),
    );
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(502);
      const body = result.body as ApiErrorBody;
      expect(body.error.code).toBe("provider_error");
      expect(body.error.message).toContain("HTTP 401");
      expect(body.error.message).toContain("Invalid API key");
      expect(JSON.stringify(result.body)).not.toContain(QWEN_KEY);
      expect(JSON.stringify(result.body)).not.toContain(CHAT_KEY);
    } finally {
      fake.restore();
    }
  });

  it("answers 502 transcription_provider_error when the base URL ends in neither protocol suffix", async () => {
    const credentials = qwenCredentials("https://dashscope.aliyuncs.com/v1");
    const fake = installQwenFetch(() => providerResponse(200, QWEN_ANSWER));
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(502);
      expect(result.body).toEqual({
        error: {
          code: "transcription_provider_error",
          message: UNSUPPORTED_BASE_URL_MESSAGE,
        },
      });
      // A base URL that names no protocol must not reach any provider.
      expect(fake.calls).toHaveLength(0);
    } finally {
      fake.restore();
    }
  });

  it("rejects audio whose base64 form would exceed 10 MB with 413 before sending it", async () => {
    const credentials = qwenCredentials();
    const fake = installQwenFetch(() => providerResponse(200, QWEN_ANSWER));
    try {
      // Three audio bytes become four base64 characters, so one byte more
      // than three quarters of 10 MB overflows the provider's limit.
      const tooLarge = (10 * 1024 * 1024 * 3) / 4 + 1;
      const result = await handleTranscribe(
        request({ audio: Buffer.alloc(tooLarge) }),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(413);
      expect(result.body).toEqual({
        error: {
          code: "payload_too_large",
          message: "Audio for Qwen3-ASR must stay under 7 MB before encoding.",
        },
      });
      expect(fake.calls).toHaveLength(0);
    } finally {
      fake.restore();
    }
  });

  it("maps a request that hits its 20 second deadline to 502 provider_timeout", async () => {
    const credentials = qwenCredentials();
    const fake = installQwenFetch(() => {
      throw new DOMException("The operation was aborted due to timeout", "AbortError");
    });
    try {
      const result = await handleTranscribe(
        request(),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(502);
      expect(result.body).toMatchObject({
        error: { code: "provider_timeout" },
      });
    } finally {
      fake.restore();
    }
  });
});

const REALTIME_MODEL = "qwen3-asr-flash-realtime";
/** The server event that carries the final text of one utterance. */
const COMPLETED = "conversation.item.input_audio_transcription.completed";
/** Five seconds of 16 kHz 16-bit mono audio, in bytes. */
const FIVE_SECONDS_OF_PCM = 5 * 32_000;
/** A workspace-specific host, with the native DashScope suffix. */
const REALTIME_WORKSPACE_BASE =
  "https://ws-example.cn-beijing.maas.aliyuncs.com/api/v1";
/** The audio data URI inside the request body of either HTTP protocol. */
const DATA_URI_PATTERN = /data:([^;]+);base64,([A-Za-z0-9+/=]+)/;

/** The realtime WebSocket endpoint on a host of Alibaba Cloud. */
function realtimeUrl(host: string): string {
  return `wss://${host}/api-ws/v1/realtime?model=${REALTIME_MODEL}`;
}

/**
 * Raw PCM with a byte pattern, so a test can tell where each byte came from.
 */
function patternBytes(length: number): Buffer {
  const bytes = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) {
    bytes[index] = (index * 7 + 3) % 256;
  }
  return bytes;
}

/** A credential store that transcribes through the Qwen3-ASR realtime model. */
function realtimeCredentials(
  transcriptionBaseUrl: string = QWEN_BASE,
): CredentialStore {
  const credentials = credentialStore();
  credentials.set({
    apiKey: CHAT_KEY,
    baseUrl: "https://api.ppio.com/v1",
    provider: "generic",
    transcriptionApi: "qwen-asr",
    transcriptionApiKey: QWEN_KEY,
    transcriptionBaseUrl,
    transcribeModel: REALTIME_MODEL,
  });
  return credentials;
}

/**
 * A WebSocket stand-in. It records what the proxy sends and lets a test play
 * the server.
 */
class FakeRealtimeSocket implements RealtimeSocket {
  readonly sent: string[] = [];
  readonly closeCalls: (number | undefined)[] = [];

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

  close(code?: number): void {
    this.closeCalls.push(code);
  }

  /** Plays the server accepting the connection. */
  open(): void {
    this.emit("open");
  }

  /** Plays one server event, as the JSON text the server sends it in. */
  receive(event: Record<string, unknown>): void {
    this.emit("message", { data: JSON.stringify(event) });
  }

  emit(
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
  readonly sockets: FakeRealtimeSocket[] = [];

  private readonly waiting: ((socket: FakeRealtimeSocket) => void)[] = [];

  /** The factory the proxy calls for every connection. */
  readonly connect: RealtimeSocketFactory = (url, headers) => {
    const socket = new FakeRealtimeSocket(url, headers);
    this.sockets.push(socket);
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

/**
 * Sends five seconds of PCM to the realtime model, then accepts the
 * connection on behalf of the server, which is when the proxy sends its
 * events.
 */
async function startRealtimeSession(
  credentials: CredentialStore,
  server: FakeRealtimeSocketServer,
  overrides: Partial<TranscribeRequestBody> = {},
): Promise<{ pending: Promise<HandlerResult>; socket: FakeRealtimeSocket }> {
  // Asked for first, so the connection cannot be opened before it is.
  const connection = server.next();
  const pending = handleTranscribe(
    request({
      audio: patternBytes(FIVE_SECONDS_OF_PCM),
      mimeType: "audio/pcm",
      ...overrides,
    }),
    deps(new OpenAiProvider(credentials), credentials),
  );
  // A request answered without a connection is reported instead of left
  // to time out.
  const answered = pending.then((result) => {
    const body = JSON.stringify(result.body);
    throw new Error(
      `The request was answered before any connection was opened: ${body}`,
    );
  });
  const socket = await Promise.race([connection, answered]);
  socket.open();
  return { pending, socket };
}

/** Replaces the global fetch and keeps the body of every call. */
function useBodyCaptureFetch(): { bodies: unknown[]; restore: () => void } {
  const bodies: unknown[] = [];
  const globals = globalThis as unknown as { fetch: unknown };
  const original = globals.fetch;
  globals.fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    bodies.push(init?.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ text: "hello" }),
    } as unknown as Response;
  };
  return {
    bodies,
    restore: () => {
      globals.fetch = original;
    },
  };
}

describe("POST /v1/transcribe with raw PCM", () => {
  it("accepts audio/pcm at 16000 Hz and passes the audio on unchanged", async () => {
    const pcm = patternBytes(1600);
    // The rate may be left out, written plainly or quoted.
    const contentTypes = [
      "audio/pcm",
      "audio/pcm; rate=16000",
      'Audio/PCM; Rate="16000"',
    ];
    for (const mimeType of contentTypes) {
      const { provider, calls } = fakeProvider();
      const result = await handleTranscribe(
        request({ audio: pcm, mimeType }),
        deps(provider),
      );
      expect(result.status).toBe(200);
      expect(calls).toHaveLength(1);
      // The provider, not the handler, decides what to do with PCM.
      expect(calls[0].mimeType).toBe("audio/pcm");
      expect(calls[0].audio.equals(pcm)).toBe(true);
    }
  });

  it("rejects a rate other than 16000 Hz and an odd number of bytes with 400", async () => {
    const cases: readonly {
      mimeType: string;
      audio: Buffer;
      detail: string;
    }[] = [
      {
        mimeType: "audio/pcm; rate=8000",
        audio: Buffer.alloc(2),
        detail: "16000 Hz",
      },
      {
        mimeType: "audio/pcm;rate=44100",
        audio: Buffer.alloc(2),
        detail: "16000 Hz",
      },
      { mimeType: "audio/pcm", audio: Buffer.alloc(3), detail: "even" },
      {
        mimeType: "audio/pcm; rate=16000",
        audio: Buffer.alloc(101),
        detail: "even",
      },
    ];
    for (const { mimeType, audio, detail } of cases) {
      const { provider, calls } = fakeProvider();
      const result = await handleTranscribe(
        request({ audio, mimeType }),
        deps(provider),
      );
      expect(result.status).toBe(400);
      const body = result.body as ApiErrorBody;
      expect(body.error.code).toBe("validation_error");
      expect(body.error.details).toEqual([expect.stringContaining(detail)]);
      expect(calls).toHaveLength(0);
    }
  });

  it("wraps PCM in a WAV file before sending it to the OpenAI-compatible audio endpoint", async () => {
    const credentials = credentialStore();
    credentials.set({
      apiKey: "sk-chat",
      baseUrl: "https://api.ppio.com/v1",
      provider: "generic",
      transcriptionApiKey: "sk-openai",
      transcriptionBaseUrl: "https://asr.example.com/v1",
    });
    const fake = useBodyCaptureFetch();
    try {
      const pcm = patternBytes(1600);
      const result = await handleTranscribe(
        request({ audio: pcm, mimeType: "audio/pcm" }),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "hello" });

      expect(fake.bodies).toHaveLength(1);
      const file = (fake.bodies[0] as FormData).get("file") as Blob;
      expect(file.type).toBe("audio/wav");
      const wav = Buffer.from(await file.arrayBuffer());
      expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(wav.subarray(8, 12).toString("ascii")).toBe("WAVE");
      // The header describes the wrapped audio: 16 kHz, and its exact size.
      expect(wav.readUInt32LE(24)).toBe(16000);
      expect(wav.readUInt32LE(40)).toBe(pcm.length);
      expect(Buffer.compare(wav, pcmToWav(pcm))).toBe(0);
    } finally {
      fake.restore();
    }
  });

  it("wraps PCM in a WAV data URI for both HTTP protocols of Qwen3-ASR", async () => {
    const answers: readonly (readonly [string, unknown])[] = [
      [QWEN_BASE, QWEN_ANSWER],
      [DASHSCOPE_BASE, DASHSCOPE_ANSWER],
    ];
    for (const [baseUrl, answer] of answers) {
      const credentials = qwenCredentials(baseUrl);
      const fake = installQwenFetch(() => providerResponse(200, answer));
      try {
        const pcm = patternBytes(1600);
        const result = await handleTranscribe(
          request({ audio: pcm, mimeType: "audio/pcm; rate=16000" }),
          deps(new OpenAiProvider(credentials), credentials),
        );
        expect(result.status).toBe(200);
        expect(result.body).toEqual({ text: "你好，世界" });

        const dataUri = DATA_URI_PATTERN.exec(
          JSON.stringify(fake.calls[0].body),
        );
        if (dataUri === null) {
          throw new Error("The request carries no audio data URI.");
        }
        expect(dataUri[1]).toBe("audio/wav");
        const sent = Buffer.from(dataUri[2], "base64");
        expect(sent.subarray(0, 4).toString("ascii")).toBe("RIFF");
        expect(Buffer.compare(sent, pcmToWav(pcm))).toBe(0);
      } finally {
        fake.restore();
      }
    }
  });
});

describe("POST /v1/transcribe with Alibaba Cloud Qwen3-ASR-Realtime", () => {
  it("connects to the realtime endpoint with both headers and sends the session in manual mode", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const pcm = patternBytes(FIVE_SECONDS_OF_PCM);
      const { pending, socket } = await startRealtimeSession(
        realtimeCredentials(),
        server,
        { audio: pcm, language: "en" },
      );

      expect(socket.url).toBe(realtimeUrl("dashscope.aliyuncs.com"));
      expect(socket.headers).toEqual({
        authorization: `Bearer ${QWEN_KEY}`,
        "openai-beta": "realtime=v1",
      });

      // The proxy sends the whole session as soon as the connection is open.
      const events = socket.sentEvents();
      expect(events.map((event) => event.type)).toEqual([
        "session.update",
        "input_audio_buffer.append",
        "input_audio_buffer.append",
        "input_audio_buffer.append",
        "input_audio_buffer.append",
        "input_audio_buffer.append",
        "input_audio_buffer.commit",
        "session.finish",
      ]);
      expect(
        events.every(
          (event) =>
            typeof event.event_id === "string" && event.event_id.length > 0,
        ),
      ).toBe(true);
      // Manual mode: turn detection is off and the language is the request's.
      expect(events[0]).toEqual({
        event_id: expect.any(String),
        type: "session.update",
        session: {
          modalities: ["text"],
          input_audio_format: "pcm",
          sample_rate: 16000,
          input_audio_transcription: { language: "en" },
          turn_detection: null,
        },
      });

      // Five seconds of audio travel as five one-second pieces that decode
      // back to the original bytes, in order.
      const pieces = events
        .slice(1, 6)
        .map((event) => Buffer.from(String(event.audio), "base64"));
      expect(pieces.map((piece) => piece.length)).toEqual([
        32_000, 32_000, 32_000, 32_000, 32_000,
      ]);
      expect(Buffer.concat(pieces).equals(pcm)).toBe(true);

      // A recognition alone does not answer the request.
      let answered = false;
      pending.then(() => {
        answered = true;
      });
      socket.receive({ type: COMPLETED, transcript: "你好" });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(answered).toBe(false);

      socket.receive({ type: "session.finished" });
      const result = await pending;
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "你好" });
      // The connection is released once the session is over.
      expect(socket.closeCalls).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it("joins the transcript of every completed recognition with a space", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const { pending, socket } = await startRealtimeSession(
        realtimeCredentials(),
        server,
      );
      // Events the proxy does not act on leave the session running.
      socket.receive({ type: "session.created", session: { id: "s1" } });
      socket.receive({ type: COMPLETED, transcript: "你好" });
      socket.receive({ type: COMPLETED, transcript: "世界" });
      socket.receive({ type: "session.finished" });

      const result = await pending;
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "你好 世界" });
    } finally {
      restore();
    }
  });

  it("returns an empty transcript when the session finishes without recognising anything", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const { pending, socket } = await startRealtimeSession(
        realtimeCredentials(),
        server,
      );
      // Pure silence produces no recognition before the session ends.
      socket.receive({ type: "session.finished" });

      const result = await pending;
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ text: "" });
    } finally {
      restore();
    }
  });

  it("uses the chat key when no transcription key is set", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const credentials = credentialStore();
      credentials.set({
        apiKey: CHAT_KEY,
        baseUrl: "https://api.ppio.com/v1",
        provider: "generic",
        transcriptionApi: "qwen-asr",
        transcriptionBaseUrl: QWEN_BASE,
        transcribeModel: REALTIME_MODEL,
      });
      const { pending, socket } = await startRealtimeSession(
        credentials,
        server,
      );
      expect(socket.headers.authorization).toBe(`Bearer ${CHAT_KEY}`);

      socket.receive({ type: "session.finished" });
      expect((await pending).status).toBe(200);
    } finally {
      restore();
    }
  });

  it("connects to the host of either base URL ending and keeps 502 for any other ending", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const workspace = await startRealtimeSession(
        realtimeCredentials(REALTIME_WORKSPACE_BASE),
        server,
      );
      expect(workspace.socket.url).toBe(
        realtimeUrl("ws-example.cn-beijing.maas.aliyuncs.com"),
      );
      workspace.socket.receive({ type: "session.finished" });
      expect((await workspace.pending).status).toBe(200);

      const credentials = realtimeCredentials(
        "https://dashscope.aliyuncs.com/v1",
      );
      const result = await handleTranscribe(
        request({ audio: Buffer.alloc(2), mimeType: "audio/pcm" }),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(502);
      expect(result.body).toEqual({
        error: {
          code: "transcription_provider_error",
          message: UNSUPPORTED_BASE_URL_MESSAGE,
        },
      });
      // A base URL that names no protocol must not open a connection.
      expect(server.sockets).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it("rejects audio that is not raw PCM with 400, because the realtime model takes PCM only", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const credentials = realtimeCredentials();
      const result = await handleTranscribe(
        request({ audio: Buffer.from([0x1a, 0x45]), mimeType: "audio/webm" }),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({
        error: { code: "validation_error" },
      });
      expect(server.sockets).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("answers 503 transcription_unavailable when the runtime has no WebSocket client", async () => {
    const globals = globalThis as unknown as { WebSocket?: unknown };
    const original = globals.WebSocket;
    globals.WebSocket = undefined;
    try {
      const credentials = realtimeCredentials();
      const result = await handleTranscribe(
        request({ audio: Buffer.alloc(2), mimeType: "audio/pcm" }),
        deps(new OpenAiProvider(credentials), credentials),
      );
      expect(result.status).toBe(503);
      expect(result.body).toEqual({
        error: {
          code: "transcription_unavailable",
          message: "Realtime transcription needs Node.js 22.4 or newer.",
        },
      });
    } finally {
      globals.WebSocket = original;
    }
  });

  it("maps an error event to 502 provider_error and never echoes a key", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const { pending, socket } = await startRealtimeSession(
        realtimeCredentials(),
        server,
      );
      socket.receive({
        type: "error",
        error: {
          type: "invalid_request_error",
          message: `Invalid API key ${QWEN_KEY} saved next to ${CHAT_KEY}.`,
        },
      });

      const result = await pending;
      expect(result.status).toBe(502);
      const body = result.body as ApiErrorBody;
      expect(body.error.code).toBe("provider_error");
      expect(body.error.message).toContain("Invalid API key");
      expect(JSON.stringify(result.body)).not.toContain(QWEN_KEY);
      expect(JSON.stringify(result.body)).not.toContain(CHAT_KEY);
    } finally {
      restore();
    }
  });

  it("maps a connection that closes before the session finishes to 502 provider_unavailable", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const { pending, socket } = await startRealtimeSession(
        realtimeCredentials(),
        server,
      );
      // A transcript that arrived is not returned: the session did not end.
      socket.receive({ type: COMPLETED, transcript: "半句话" });
      socket.emit("close", { code: 1006 });

      const result = await pending;
      expect(result.status).toBe(502);
      expect(result.body).toMatchObject({
        error: { code: "provider_unavailable" },
      });
    } finally {
      restore();
    }
  });

  it("maps a connection failure before any transcript to 502 provider_unavailable", async () => {
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const { pending, socket } = await startRealtimeSession(
        realtimeCredentials(),
        server,
      );
      // A connection failure comes from the socket, not from the server, so
      // it carries no server message.
      socket.emit("error", {});
      // A failed connection is closed right after, which changes nothing.
      socket.emit("close", { code: 1006 });

      const result = await pending;
      expect(result.status).toBe(502);
      expect(result.body).toMatchObject({
        error: {
          code: "provider_unavailable",
          message: "The transcription provider could not be reached.",
        },
      });
    } finally {
      restore();
    }
  });

  it("maps a session that misses its 20 second deadline to 502 provider_timeout", async () => {
    jest.useFakeTimers();
    const { server, restore } = installFakeRealtimeSockets();
    try {
      const { pending, socket } = await startRealtimeSession(
        realtimeCredentials(),
        server,
      );
      // The server neither answers nor closes the connection.
      jest.advanceTimersByTime(20_000);

      const result = await pending;
      expect(result.status).toBe(502);
      expect(result.body).toMatchObject({
        error: {
          code: "provider_timeout",
          message: expect.stringContaining("timed out after 20 seconds"),
        },
      });
      // The connection is released when the request gives up.
      expect(socket.closeCalls).toHaveLength(1);
    } finally {
      restore();
      jest.useRealTimers();
    }
  });
});
