import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type AiModule = typeof import("@/features/recordit/ai-settings");

const STORAGE_KEY = "recordit-ai-settings";
const QWEN_ASR_BASE_URL = "https://dashscope.aliyuncs.com/api/v1";

function createStorage(seed?: string): StorageLike {
  const values = new Map<string, string>();
  if (seed !== undefined) {
    values.set(STORAGE_KEY, seed);
  }
  return {
    getItem: jest.fn((key: string) => values.get(key) ?? null),
    setItem: jest.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: jest.fn((key: string) => {
      values.delete(key);
    }),
  };
}

function installStorage(storage: StorageLike): void {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
    writable: true,
  });
}

function installSessionStorage(storage: StorageLike): void {
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: storage,
    writable: true,
  });
}

function freshAi(): AiModule {
  jest.resetModules();
  return jest.requireActual("@/features/recordit/ai-settings") as AiModule;
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

interface FetchCallInit {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

const originalFetch = globalThis.fetch;
const originalEnv = process.env.EXPO_PUBLIC_API_BASE_URL;
const originalNodeEnv = process.env.NODE_ENV;
const originalStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "localStorage",
);
const originalSessionStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "sessionStorage",
);

beforeEach(() => {
  installStorage(createStorage());
  installSessionStorage(createStorage());
  (globalThis as { fetch?: unknown }).fetch = originalFetch;
});

afterEach(() => {
  (globalThis as { fetch?: unknown }).fetch = originalFetch;
  if (originalEnv === undefined) {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  } else {
    process.env.EXPO_PUBLIC_API_BASE_URL = originalEnv;
  }
  if (originalNodeEnv === undefined) {
    Reflect.deleteProperty(process.env, "NODE_ENV");
  } else {
    process.env.NODE_ENV = originalNodeEnv;
  }
  if (originalStorage !== undefined) {
    Object.defineProperty(globalThis, "localStorage", originalStorage);
  } else {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
  if (originalSessionStorage !== undefined) {
    Object.defineProperty(globalThis, "sessionStorage", originalSessionStorage);
  } else {
    Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});

describe("recordit AI settings", () => {
  it("exposes Qwen3-ASR transcription defaults beside the OpenAI chat defaults", () => {
    const ai = freshAi();

    expect(ai.QWEN_ASR_BASE_URL).toBe("https://dashscope.aliyuncs.com/api/v1");
    expect(ai.QWEN_ASR_MODEL).toBe("qwen3-asr-flash");
    expect(ai.QWEN_ASR_REALTIME_MODEL).toBe("qwen3-asr-flash-realtime");
    expect(ai.DEFAULT_AI_SETTINGS).toEqual({
      apiKey: "",
      baseUrl: "https://api.openai.com/v1",
      chatModel: "gpt-4o-mini",
      transcribeModel: "qwen3-asr-flash",
      transcriptionApiKey: "",
      transcriptionBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
      transcriptionApi: "qwen-asr",
      provider: "openai",
      remember: true,
    });
    expect(ai.loadAiSettings()).toEqual(ai.DEFAULT_AI_SETTINGS);
  });

  it("returns provider presets for the Settings pills", () => {
    const ai = freshAi();

    expect(ai.providerPresets()).toEqual([
      {
        id: "openai",
        label: "OpenAI",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
      },
      {
        id: "deepseek",
        label: "DeepSeek",
        baseUrl: "https://api.deepseek.com",
        chatModel: "deepseek-chat",
      },
      {
        id: "ppio",
        label: "PPIO",
        baseUrl: "https://api.ppio.com/openai/v1",
        chatModel: "zai-org/glm-5.3-flash",
      },
      {
        id: "generic",
        label: "Generic (custom URL)",
        baseUrl: "",
        chatModel: "",
      },
    ]);
  });

  it("persists provider metadata but never API secrets", () => {
    const storage = createStorage();
    installStorage(storage);
    const ai = freshAi();

    ai.saveAiSettings({
      apiKey: "sk-test",
      baseUrl: "https://api.example.test/v1",
      chatModel: "gpt-4o",
      transcribeModel: "qwen3-asr-flash",
      transcriptionApiKey: "sk-transcribe",
      transcriptionBaseUrl: "https://asr.example.test/v1",
      transcriptionApi: "qwen-asr",
      provider: "openai",
      remember: true,
    });

    expect(storage.setItem).toHaveBeenCalledWith(
      STORAGE_KEY,
      expect.any(String),
    );
    const raw = storage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? "{}")).toMatchObject({
      apiKey: "",
      transcriptionApiKey: "",
      remember: false,
    });

    const reloaded = freshAi();
    expect(reloaded.loadAiSettings()).toEqual({
      apiKey: "",
      baseUrl: "https://api.example.test/v1",
      chatModel: "gpt-4o",
      transcribeModel: "qwen3-asr-flash",
      transcriptionApiKey: "",
      transcriptionBaseUrl: "https://asr.example.test/v1",
      transcriptionApi: "qwen-asr",
      provider: "openai",
      remember: false,
    });
  });

  it("round-trips a generic provider with chat-only defaults", () => {
    const storage = createStorage();
    installStorage(storage);
    const ai = freshAi();

    const saved = ai.saveAiSettings({
      apiKey: "sk-ds",
      baseUrl: "https://api.deepseek.com",
      chatModel: "deepseek-chat",
      transcribeModel: "qwen3-asr-flash",
      transcriptionApiKey: "sk-openai",
      transcriptionBaseUrl: "https://api.openai.com/v1",
      transcriptionApi: "openai",
      provider: "generic",
      remember: true,
    });

    expect(saved.provider).toBe("generic");
    const reloaded = freshAi();
    expect(reloaded.loadAiSettings().provider).toBe("generic");
  });

  it("migrates the legacy PPInfra base URL on load", () => {
    const storage = createStorage();
    installStorage(storage);
    const ai = freshAi();

    const saved = ai.saveAiSettings({
      apiKey: "sk-ppio",
      baseUrl: "https://api.ppinfra.com/v3/openai",
      chatModel: "zai-org/glm-5.3-flash",
      transcribeModel: "qwen3-asr-flash",
      transcriptionApiKey: "",
      transcriptionBaseUrl: "https://api.openai.com/v1",
      transcriptionApi: "openai",
      provider: "generic",
      remember: true,
    });

    expect(saved.provider).toBe("generic");
    expect(saved.baseUrl).toBe("https://api.ppio.com/openai/v1");
    const reloaded = freshAi();
    const settings = reloaded.loadAiSettings();
    expect(settings.provider).toBe("generic");
    expect(settings.baseUrl).toBe("https://api.ppio.com/openai/v1");
    expect(settings.chatModel).toBe("zai-org/glm-5.3-flash");
  });

  it("normalizes PPIO base URLs so the proxy can append /chat/completions", () => {
    const ai = freshAi();

    expect(ai.normalizePpioBaseUrl("https://api.ppio.com/openai")).toBe(
      "https://api.ppio.com/openai/v1",
    );
    expect(ai.normalizePpioBaseUrl("https://api.ppio.com/openai/")).toBe(
      "https://api.ppio.com/openai/v1",
    );
    expect(ai.normalizePpioBaseUrl("https://api.ppio.com/openai/v1")).toBe(
      "https://api.ppio.com/openai/v1",
    );
    expect(ai.normalizePpioBaseUrl("https://api.ppinfra.com/v3/openai")).toBe(
      "https://api.ppio.com/openai/v1",
    );
    expect(ai.normalizePpioBaseUrl("https://api.deepseek.com")).toBe(
      "https://api.deepseek.com",
    );
    expect(ai.isPpioBaseUrl("https://api.ppio.com/openai")).toBe(true);
    expect(ai.ppioBaseUrlNeedsV1("https://api.ppio.com/openai")).toBe(true);
    expect(ai.ppioBaseUrlNeedsV1("https://api.ppio.com/openai/v1")).toBe(false);
  });

  it("normalizes a stored PPIO base URL while loading", () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-ppio",
          baseUrl: "https://api.ppio.com/openai",
          chatModel: "zai-org/glm-5.3-flash",
          transcribeModel: "qwen3-asr-flash",
          provider: "generic",
          remember: true,
        }),
      ),
    );
    const ai = freshAi();

    expect(ai.loadAiSettings().baseUrl).toBe("https://api.ppio.com/openai/v1");
  });

  it("exposes the three PPIO chat model tiers", () => {
    const ai = freshAi();

    expect(ai.PPIO_CHAT_MODEL_PRESETS.map((preset) => preset.id)).toEqual([
      "zai-org/autoglm-phone-9b-multilingual",
      "tencent/hy4-flash",
      "zai-org/glm-5.3-flash",
    ]);
    expect(ai.PPIO_CHAT_MODEL_PRESETS[0].price).toContain("¥0.25");
    expect(ai.PPIO_CHAT_MODEL_PRESETS[1].price).toContain("¥0.5");
    expect(ai.PPIO_CHAT_MODEL_PRESETS[2].price).toContain("¥0.8");
  });

  it("falls back to openai when stored JSON has an unknown provider", () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-test",
          baseUrl: "https://api.openai.com/v1",
          chatModel: "gpt-4o-mini",
          transcribeModel: "qwen3-asr-flash",
          provider: "palm",
          remember: true,
        }),
      ),
    );
    const ai = freshAi();

    expect(ai.loadAiSettings().provider).toBe("openai");
  });

  it("POSTs the stored key and provider settings to /v1/settings", async () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-test",
          baseUrl: "https://api.example.test/v1",
          chatModel: "gpt-4o",
          transcribeModel: "qwen3-asr-flash",
          provider: "generic",
          remember: true,
        }),
      ),
    );
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({
        configured: true,
        baseUrl: "https://api.example.test/v1",
        chatModel: "gpt-4o",
        transcribeModel: "qwen3-asr-flash",
        provider: "generic",
        source: "runtime",
      }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.syncAiSettingsToProxy();

    expect(result.kind).toBe("synced");
    expect(ai.apiBaseUrl()).toBe("https://proxy.test");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://proxy.test/v1/settings");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "content-type": "application/json",
      "x-settings-token": "TEST2345",
    });
    expect(JSON.parse(init?.body ?? "{}")).toEqual({
      apiKey: "sk-test",
      baseUrl: "https://api.example.test/v1",
      chatModel: "gpt-4o",
      transcribeModel: "qwen3-asr-flash",
      transcriptionBaseUrl: QWEN_ASR_BASE_URL,
      transcriptionApi: "qwen-asr",
      provider: "generic",
    });
    if (result.kind === "synced") {
      expect(result.status.configured).toBe(true);
      expect(result.status.source).toBe("runtime");
      expect(result.status.provider).toBe("generic");
    }
  });

  describe("apiBaseUrl", () => {
    it("defaults to the development proxy in development", () => {
      delete process.env.EXPO_PUBLIC_API_BASE_URL;
      process.env.NODE_ENV = "development";
      const ai = freshAi();

      expect(ai.DEFAULT_DEV_PROXY_BASE_URL).toBe("http://localhost:8787");
      expect(ai.apiBaseUrl()).toBe("http://localhost:8787");
    });

    it("stays same-origin outside development", () => {
      delete process.env.EXPO_PUBLIC_API_BASE_URL;
      process.env.NODE_ENV = "production";
      const ai = freshAi();

      expect(ai.apiBaseUrl()).toBe("");
    });

    it("keeps an empty value on same origin, even in development", () => {
      process.env.EXPO_PUBLIC_API_BASE_URL = "";
      process.env.NODE_ENV = "development";
      const ai = freshAi();

      expect(ai.apiBaseUrl()).toBe("");
    });

    it("prefers an explicit value and removes its trailing slash", () => {
      process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
      process.env.NODE_ENV = "development";
      const ai = freshAi();

      expect(ai.apiBaseUrl()).toBe("https://proxy.test");
    });
  });

  it("POSTs provider generic with the normalized PPIO v1 base URL", async () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-ppio",
          baseUrl: "https://api.ppio.com/openai",
          chatModel: "zai-org/glm-5.3-flash",
          transcribeModel: "qwen3-asr-flash",
          provider: "generic",
          remember: true,
        }),
      ),
    );
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({
        configured: true,
        baseUrl: "https://api.ppio.com/openai/v1",
        chatModel: "zai-org/glm-5.3-flash",
        transcribeModel: "qwen3-asr-flash",
        provider: "generic",
        source: "runtime",
      }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.syncAiSettingsToProxy();

    expect(result.kind).toBe("synced");
    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body ?? "{}");
    expect(body).toMatchObject({
      baseUrl: "https://api.ppio.com/openai/v1",
      chatModel: "zai-org/glm-5.3-flash",
      provider: "generic",
    });
    if (result.kind === "synced") {
      expect(result.status.provider).toBe("generic");
      expect(result.status.baseUrl).toBe("https://api.ppio.com/openai/v1");
    }
  });

  it("defaults the provider to openai for stored settings without one", async () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-test",
          baseUrl: "https://api.openai.com/v1",
          chatModel: "gpt-4o-mini",
          transcribeModel: "qwen3-asr-flash",
          remember: true,
        }),
      ),
    );
    process.env.EXPO_PUBLIC_API_BASE_URL = "";
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({
        configured: true,
        provider: "openai",
        source: "runtime",
      }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.syncAiSettingsToProxy();

    expect(result.kind).toBe("synced");
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body ?? "{}")).toMatchObject({
      provider: "openai",
    });
    if (result.kind === "synced") {
      expect(result.status.provider).toBe("openai");
    }
  });

  it("DELETEs /v1/settings and removes the remembered key", async () => {
    const storage = createStorage(
      JSON.stringify({
        apiKey: "sk-test",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
        transcribeModel: "qwen3-asr-flash",
        remember: true,
      }),
    );
    installStorage(storage);
    process.env.EXPO_PUBLIC_API_BASE_URL = "";
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ configured: false }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.clearAiSettings();

    expect(result).toEqual({ kind: "cleared" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/v1/settings");
    expect(init?.method).toBe("DELETE");
    expect(init?.headers).toEqual({ "x-settings-token": "TEST2345" });
    expect(storage.removeItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();

    const reloaded = freshAi();
    expect(reloaded.loadAiSettings().apiKey).toBe("");
  });

  it("does not call the proxy when no key is stored", async () => {
    installStorage(createStorage());
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ configured: false }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();

    const result = await ai.syncAiSettingsToProxy();

    expect(result).toEqual({ kind: "skipped", reason: "no_key" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stores the admin token in sessionStorage, not localStorage", () => {
    const session = createStorage();
    const storage = createStorage();
    installSessionStorage(session);
    installStorage(storage);
    const ai = freshAi();

    expect(ai.getSettingsToken()).toBe("");
    ai.setSettingsToken("  TEST2345  ");

    expect(session.setItem).toHaveBeenCalledWith(
      "recordit-settings-token",
      "TEST2345",
    );
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(freshAi().getSettingsToken()).toBe("TEST2345");

    ai.clearSettingsToken();
    expect(session.removeItem).toHaveBeenCalledWith("recordit-settings-token");
    expect(freshAi().getSettingsToken()).toBe("");
  });

  it("skips the proxy push when no admin token is stored", async () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-test",
          baseUrl: "https://api.openai.com/v1",
          chatModel: "gpt-4o-mini",
          transcribeModel: "qwen3-asr-flash",
          remember: true,
        }),
      ),
    );
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ configured: false }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();

    const result = await ai.syncAiSettingsToProxy();

    expect(result).toEqual({ kind: "skipped", reason: "no_token" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a 401 to a typed locked result with the admin header", async () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-test",
          baseUrl: "https://api.openai.com/v1",
          chatModel: "gpt-4o-mini",
          transcribeModel: "qwen3-asr-flash",
          remember: true,
        }),
      ),
    );
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse(
        {
          error: {
            code: "settings_locked",
            message:
              "Settings are locked. Enter the admin token from the proxy logs (Settings → AI API → Admin token).",
          },
        },
        401,
      ),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.syncAiSettingsToProxy();

    expect(result).toEqual({
      kind: "locked",
      error:
        "Settings are locked. Enter the admin token from the proxy logs (Settings → AI API → Admin token).",
    });
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
      "x-settings-token": "TEST2345",
    });
  });

  it("does not fire DELETE without an admin token and still clears locally", async () => {
    const storage = createStorage(
      JSON.stringify({
        apiKey: "sk-test",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
        transcribeModel: "qwen3-asr-flash",
        remember: true,
      }),
    );
    installStorage(storage);
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ configured: false }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();

    const result = await ai.clearAiSettings();

    expect(result).toEqual({ kind: "skipped", reason: "no_token" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storage.removeItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("keeps the key in memory only when remember is off", () => {
    const storage = createStorage(
      JSON.stringify({
        apiKey: "sk-old",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
        transcribeModel: "qwen3-asr-flash",
        remember: true,
      }),
    );
    installStorage(storage);
    const ai = freshAi();

    const saved = ai.saveAiSettings({
      apiKey: "sk-memory",
      baseUrl: "https://api.openai.com/v1",
      chatModel: "gpt-4o-mini",
      transcribeModel: "qwen3-asr-flash",
      transcriptionApiKey: "",
      transcriptionBaseUrl: "https://api.openai.com/v1",
      transcriptionApi: "openai",
      provider: "openai",
      remember: false,
    });

    expect(saved.remember).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    expect(ai.loadAiSettings().apiKey).toBe("sk-memory");

    // A fresh module (the next process) has no persisted key to restore.
    const reloaded = freshAi();
    expect(reloaded.loadAiSettings().apiKey).toBe("");
  });

  it("masks a key with a fixed placeholder", () => {
    const ai = freshAi();

    expect(ai.maskKeyDisplay("sk-1234abcd")).toBe("sk-*****************");
    expect(ai.maskKeyDisplay("  sk-1234abcd  ")).toBe("sk-*****************");
    expect(ai.maskKeyDisplay("")).toBe("");
    expect(ai.maskKeyDisplay()).toBe("");
    expect(ai.maskKeyDisplay("abc")).toBe("sk-*****************");
    // The alias follows the same fixed mask so no tail is exposed.
    expect(ai.maskSecret("sk-1234abcd")).toBe("sk-*****************");
    expect(ai.maskSecret("")).toBe("");
  });

  it("POSTs a chat credential test and returns a typed ok result", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({
        ok: true,
        detail: "Chat model responded.",
        model: "gpt-4o-mini",
        baseUrl: "https://api.openai.com/v1",
      }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.testAiConnection("chat");

    expect(result).toEqual({
      kind: "ok",
      detail: "Chat model responded.",
      model: "gpt-4o-mini",
      baseUrl: "https://api.openai.com/v1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://proxy.test/v1/settings/test");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "content-type": "application/json",
      "x-settings-token": "TEST2345",
    });
    expect(JSON.parse(init?.body ?? "{}")).toEqual({ target: "chat" });
    expect(init?.body ?? "").not.toContain("TEST2345");
  });

  it("maps a 401 credential test to locked", async () => {
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ error: { code: "settings_locked" } }, 401),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.testAiConnection("transcription");

    expect(result).toEqual({ kind: "locked" });
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body ?? "{}")).toEqual({
      target: "transcription",
    });
  });

  it("maps a provider error credential test to a typed message", async () => {
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse(
        {
          error: {
            code: "provider_error",
            message: "The model `qwen3-asr-flash` does not exist.",
          },
        },
        502,
      ),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.testAiConnection("transcription");

    expect(result).toEqual({
      kind: "error",
      message: "The model `qwen3-asr-flash` does not exist.",
    });
  });

  it("clears only the transcription credentials while keeping the chat fields", async () => {
    const storage = createStorage(
      JSON.stringify({
        apiKey: "sk-chat",
        baseUrl: "https://api.example.test/v1",
        chatModel: "chat-model-x",
        transcribeModel: "qwen3-asr-flash",
        transcriptionApiKey: "sk-transcribe",
        transcriptionBaseUrl: "https://asr.example.test/v1",
        provider: "generic",
        remember: true,
      }),
    );
    installStorage(storage);
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({
        configured: true,
        baseUrl: "https://api.example.test/v1",
        chatModel: "chat-model-x",
        transcribeModel: "qwen3-asr-flash",
        provider: "generic",
        transcription: {
          configured: false,
          baseUrl: QWEN_ASR_BASE_URL,
        },
        source: "runtime",
      }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.clearTranscriptionApi(ai.loadAiSettings());

    expect(result.kind).toBe("cleared");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://proxy.test/v1/settings");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "content-type": "application/json",
      "x-settings-token": "TEST2345",
    });
    expect(JSON.parse(init?.body ?? "{}")).toEqual({
      transcriptionApiKey: "",
      transcriptionBaseUrl: QWEN_ASR_BASE_URL,
      transcriptionApi: "qwen-asr",
      transcribeModel: "qwen3-asr-flash",
    });

    const stored = JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored).toEqual({
      apiKey: "",
      baseUrl: "https://api.example.test/v1",
      chatModel: "chat-model-x",
      transcribeModel: "qwen3-asr-flash",
      transcriptionApiKey: "",
      transcriptionBaseUrl: QWEN_ASR_BASE_URL,
      transcriptionApi: "qwen-asr",
      provider: "generic",
      remember: false,
    });
  });

  it("maps a 401 from the transcription clear to locked", async () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-chat",
          baseUrl: "https://api.openai.com/v1",
          chatModel: "gpt-4o-mini",
          transcribeModel: "qwen3-asr-flash",
          transcriptionApiKey: "sk-transcribe",
          transcriptionBaseUrl: "https://api.openai.com/v1",
          provider: "openai",
          remember: true,
        }),
      ),
    );
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ error: { message: "Settings are locked." } }, 401),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.clearTranscriptionApi(ai.loadAiSettings());

    expect(result).toEqual({ kind: "locked", error: "Settings are locked." });
    // A rejected clear leaves the stored transcription key untouched.
    expect(ai.loadAiSettings().transcriptionApiKey).toBe("sk-transcribe");
  });

  it("returns locked without a request when no admin token is set", async () => {
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ ok: true }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();

    const result = await ai.testAiConnection("chat");

    expect(result).toEqual({ kind: "locked" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("transcription API", () => {
    const QWEN_BASE_URL = "https://dashscope.aliyuncs.com/api/v1";
    const QWEN_MODEL = "qwen3-asr-flash";

    it("returns only the Qwen3-ASR preset", () => {
      const ai = freshAi();

      expect(ai.QWEN_ASR_BASE_URL).toBe(QWEN_BASE_URL);
      expect(ai.QWEN_ASR_MODEL).toBe("qwen3-asr-flash");
      expect(ai.transcriptionApiPresets()).toEqual([
        {
          id: "qwen-asr",
          label: "Alibaba Cloud Bailian (Qwen3-ASR)",
          baseUrl: QWEN_BASE_URL,
          model: "qwen3-asr-flash",
        },
      ]);
    });

    it("defaults to qwen-asr on a fresh install", () => {
      const ai = freshAi();
      const settings = ai.loadAiSettings();

      expect(settings.transcriptionApi).toBe("qwen-asr");
      expect(settings.transcriptionBaseUrl).toBe(QWEN_BASE_URL);
      expect(settings.transcribeModel).toBe("qwen3-asr-flash");
    });

    it("loads settings stored without the field as qwen-asr", () => {
      installStorage(
        createStorage(
          JSON.stringify({
            apiKey: "sk-test",
            baseUrl: "https://api.openai.com/v1",
            chatModel: "gpt-4o-mini",
            transcribeModel: "qwen3-asr-flash",
            transcriptionApiKey: "sk-transcribe",
            provider: "openai",
            remember: true,
          }),
        ),
      );

      // No transcription endpoint was stored, so the DashScope default applies.
      expect(freshAi().loadAiSettings()).toMatchObject({
        transcriptionApiKey: "sk-transcribe",
        transcriptionApi: "qwen-asr",
        transcriptionBaseUrl: QWEN_BASE_URL,
        transcribeModel: "qwen3-asr-flash",
      });
    });

    it("migrates a stored OpenAI-compatible setup to qwen-asr", () => {
      installStorage(
        createStorage(
          JSON.stringify({
            apiKey: "sk-test",
            transcriptionApiKey: "sk-transcribe",
            transcribeModel: "whisper-1",
            transcriptionApi: "openai",
            provider: "openai",
            remember: true,
          }),
        ),
      );

      // A legacy OpenAI-era setting never keeps an OpenAI endpoint or model.
      expect(freshAi().loadAiSettings()).toMatchObject({
        transcriptionApiKey: "sk-transcribe",
        transcriptionApi: "qwen-asr",
        transcriptionBaseUrl: QWEN_BASE_URL,
        transcribeModel: "qwen3-asr-flash",
      });
    });

    it("maps retired OpenAI-era transcription models to qwen3-asr-flash", () => {
      for (const retired of ["whisper-1", "gpt-4o-transcribe"]) {
        installStorage(
          createStorage(JSON.stringify({ transcribeModel: retired })),
        );
        expect(freshAi().loadAiSettings().transcribeModel).toBe(
          "qwen3-asr-flash",
        );
      }
    });

    it("falls back to qwen-asr for an unknown stored transcription API", () => {
      installStorage(
        createStorage(
          JSON.stringify({
            apiKey: "sk-test",
            baseUrl: "https://api.openai.com/v1",
            chatModel: "gpt-4o-mini",
            transcribeModel: "qwen3-asr-flash",
            transcriptionApiKey: "sk-transcribe",
            transcriptionApi: "palm",
            provider: "openai",
            remember: true,
          }),
        ),
      );

      expect(freshAi().loadAiSettings().transcriptionApi).toBe("qwen-asr");
    });

    it("round-trips qwen-asr through localStorage", () => {
      const storage = createStorage();
      installStorage(storage);
      const ai = freshAi();

      const saved = ai.saveAiSettings({
        apiKey: "sk-chat",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
        transcribeModel: "qwen3-asr-flash",
        transcriptionApiKey: "sk-qwen",
        transcriptionBaseUrl: QWEN_BASE_URL,
        transcriptionApi: "qwen-asr",
        provider: "openai",
        remember: true,
      });

      expect(saved.transcriptionApi).toBe("qwen-asr");
      expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}")).toMatchObject({
        transcriptionApi: "qwen-asr",
      });
      const settings = freshAi().loadAiSettings();
      expect(settings.transcriptionApi).toBe("qwen-asr");
      expect(settings.transcriptionBaseUrl).toBe(QWEN_BASE_URL);
    });

    it("keeps the transcription API when clearing the transcription key", async () => {
      installStorage(
        createStorage(
          JSON.stringify({
            apiKey: "sk-chat",
            baseUrl: "https://api.openai.com/v1",
            chatModel: "gpt-4o-mini",
            transcribeModel: QWEN_MODEL,
            transcriptionApiKey: "sk-qwen",
            transcriptionBaseUrl: "https://asr.example.test/v1",
            transcriptionApi: "qwen-asr",
            provider: "openai",
            remember: true,
          }),
        ),
      );
      const fetchMock = jest.fn(
        async (_input: string, _init?: FetchCallInit) =>
          jsonResponse({
            configured: true,
            transcriptionApi: "qwen-asr",
            source: "runtime",
          }),
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;
      const ai = freshAi();
      ai.setSettingsToken("TEST2345");

      const result = await ai.clearTranscriptionApi(ai.loadAiSettings());

      expect(result.kind).toBe("cleared");
      expect(JSON.parse(fetchMock.mock.calls[0][1]?.body ?? "{}")).toMatchObject(
        {
          transcriptionApiKey: "",
          // The API choice and model survive; only the custom endpoint resets,
          // to the default of the kept API rather than the OpenAI one.
          transcriptionApi: "qwen-asr",
          transcriptionBaseUrl: QWEN_BASE_URL,
          transcribeModel: QWEN_MODEL,
        },
      );
      expect(ai.loadAiSettings()).toMatchObject({
        transcriptionApiKey: "",
        transcriptionApi: "qwen-asr",
        transcriptionBaseUrl: QWEN_BASE_URL,
        transcribeModel: QWEN_MODEL,
      });
    });

    it("POSTs the stored transcription API to /v1/settings", async () => {
      installStorage(
        createStorage(
          JSON.stringify({
            apiKey: "sk-test",
            transcriptionApiKey: "sk-qwen",
            transcriptionApi: "qwen-asr",
            remember: true,
          }),
        ),
      );
      process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
      const fetchMock = jest.fn(
        async (_input: string, _init?: FetchCallInit) =>
          jsonResponse({ configured: true, source: "runtime" }),
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;
      const ai = freshAi();
      ai.setSettingsToken("TEST2345");

      const result = await ai.syncAiSettingsToProxy();

      expect(result.kind).toBe("synced");
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://proxy.test/v1/settings");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(init?.body ?? "{}")).toMatchObject({
        transcriptionApiKey: "sk-qwen",
        transcriptionApi: "qwen-asr",
        // Nothing else was stored, so the Qwen defaults fill in.
        transcriptionBaseUrl: QWEN_BASE_URL,
        transcribeModel: "qwen3-asr-flash",
      });
    });

    it("POSTs only the transcription fields for a transcription-card save", async () => {
      installStorage(
        createStorage(
          JSON.stringify({
            apiKey: "sk-chat",
            baseUrl: "https://api.example.test/v1",
            chatModel: "chat-model-x",
            transcribeModel: "qwen3-asr-flash",
            transcriptionApiKey: "sk-qwen",
            transcriptionBaseUrl: "https://asr.example.test/v1",
            transcriptionApi: "qwen-asr",
            provider: "generic",
            remember: true,
          }),
        ),
      );
      process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
      const fetchMock = jest.fn(
        async (_input: string, _init?: FetchCallInit) =>
          jsonResponse({ configured: true, source: "runtime" }),
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;
      const ai = freshAi();
      ai.setSettingsToken("TEST2345");

      const result = await ai.syncAiSettingsToProxy({
        source: "transcription",
      });

      expect(result.kind).toBe("synced");
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://proxy.test/v1/settings");
      expect(init?.method).toBe("POST");
      const body = JSON.parse(init?.body ?? "{}");
      expect(body).toEqual({
        transcriptionApiKey: "sk-qwen",
        transcriptionBaseUrl: "https://asr.example.test/v1",
        transcriptionApi: "qwen-asr",
        transcribeModel: "qwen3-asr-flash",
      });
      expect(body).not.toHaveProperty("apiKey");
      expect(body).not.toHaveProperty("baseUrl");
      expect(body).not.toHaveProperty("chatModel");
      expect(body).not.toHaveProperty("provider");
    });

    it("sends only transcription fields when clearing the transcription key", async () => {
      installStorage(
        createStorage(
          JSON.stringify({
            apiKey: "sk-chat",
            baseUrl: "https://api.example.test/v1",
            chatModel: "chat-model-x",
            transcribeModel: "qwen3-asr-flash",
            transcriptionApiKey: "sk-qwen",
            transcriptionBaseUrl: "https://asr.example.test/v1",
            transcriptionApi: "qwen-asr",
            provider: "generic",
            remember: true,
          }),
        ),
      );
      process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
      const fetchMock = jest.fn(
        async (_input: string, _init?: FetchCallInit) =>
          jsonResponse({ configured: true, source: "runtime" }),
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;
      const ai = freshAi();
      ai.setSettingsToken("TEST2345");

      await ai.clearTranscriptionApi(ai.loadAiSettings());

      const body = JSON.parse(fetchMock.mock.calls[0][1]?.body ?? "{}");
      expect(body).toEqual({
        transcriptionApiKey: "",
        transcriptionBaseUrl: QWEN_ASR_BASE_URL,
        transcriptionApi: "qwen-asr",
        transcribeModel: "qwen3-asr-flash",
      });
      expect(body).not.toHaveProperty("apiKey");
      expect(body).not.toHaveProperty("baseUrl");
      expect(body).not.toHaveProperty("chatModel");
      expect(body).not.toHaveProperty("provider");
    });

    it("reads the top-level transcription API from the proxy status", async () => {
      process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
      const fetchMock = jest.fn(
        async (_input: string, _init?: FetchCallInit) =>
          jsonResponse({
            configured: true,
            transcriptionApi: "qwen-asr",
            source: "runtime",
          }),
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;
      const ai = freshAi();

      const result = await ai.fetchSettingsStatus();

      expect(result.kind).toBe("ok");
      if (result.kind === "ok") {
        expect(result.status.transcriptionApi).toBe("qwen-asr");
      }
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://proxy.test/v1/settings");
      expect(init?.method).toBe("GET");
    });

    it("defaults the status transcription API to qwen-asr when absent", async () => {
      const fetchMock = jest.fn(
        async (_input: string, _init?: FetchCallInit) =>
          jsonResponse({ configured: true, source: "runtime" }),
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;
      const ai = freshAi();

      const result = await ai.fetchSettingsStatus();

      expect(result.kind).toBe("ok");
      if (result.kind === "ok") {
        expect(result.status.transcriptionApi).toBe("qwen-asr");
      }
    });

    it("falls back to qwen-asr for an unknown status transcription API", async () => {
      const fetchMock = jest.fn(
        async (_input: string, _init?: FetchCallInit) =>
          jsonResponse({
            configured: true,
            transcriptionApi: "palm",
            source: "runtime",
          }),
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;
      const ai = freshAi();

      const result = await ai.fetchSettingsStatus();

      expect(result.kind).toBe("ok");
      if (result.kind === "ok") {
        expect(result.status.transcriptionApi).toBe("qwen-asr");
      }
    });
  });
});

describe("recordit local model choice", () => {
  const LOCAL_MODEL_KEY = "recordit-local-model";

  it("maps choices onto vendored Transformers.js model ids", () => {
    const ai = freshAi();

    expect(ai.vendoredModelId("base")).toBe("Xenova/whisper-base");
    expect(ai.vendoredModelId("small")).toBe("Xenova/whisper-small");
  });

  it("defaults to base without storage or a stored key", () => {
    Reflect.deleteProperty(globalThis, "localStorage");
    const ai = freshAi();
    expect(ai.loadLocalModelChoice()).toBe("base");

    installStorage(createStorage());
    expect(freshAi().loadLocalModelChoice()).toBe("base");
  });

  it("round-trips the choice through localStorage", () => {
    const storage = createStorage();
    installStorage(storage);
    const ai = freshAi();

    expect(ai.saveLocalModelChoice("small")).toBe("small");
    expect(storage.setItem).toHaveBeenCalledWith(
      LOCAL_MODEL_KEY,
      expect.any(String),
    );
    expect(JSON.parse(storage.getItem(LOCAL_MODEL_KEY) ?? "null")).toBe(
      "small",
    );

    const reloaded = freshAi();
    expect(reloaded.loadLocalModelChoice()).toBe("small");

    // Switching back persists "base" over "small".
    expect(reloaded.saveLocalModelChoice("base")).toBe("base");
    expect(freshAi().loadLocalModelChoice()).toBe("base");
  });

  it("falls back to base for corrupt or unknown stored values", () => {
    const storage = createStorage();
    installStorage(storage);
    storage.setItem(LOCAL_MODEL_KEY, "not-json");
    expect(freshAi().loadLocalModelChoice()).toBe("base");

    storage.setItem(LOCAL_MODEL_KEY, JSON.stringify("tiny"));
    expect(freshAi().loadLocalModelChoice()).toBe("base");

    storage.setItem(LOCAL_MODEL_KEY, JSON.stringify(2));
    expect(freshAi().loadLocalModelChoice()).toBe("base");
  });

  it("never sends the local model choice to the proxy", async () => {
    const storage = createStorage(
      JSON.stringify({
        apiKey: "sk-test",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
        transcribeModel: "qwen3-asr-flash",
        provider: "openai",
        remember: true,
      }),
    );
    installStorage(storage);
    storage.setItem(LOCAL_MODEL_KEY, JSON.stringify("small"));
    process.env.EXPO_PUBLIC_API_BASE_URL = "";
    const fetchMock = jest.fn(async (_input: string, _init?: FetchCallInit) =>
      jsonResponse({ configured: true, provider: "openai", source: "runtime" }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();
    ai.setSettingsToken("TEST2345");

    const result = await ai.syncAiSettingsToProxy();

    expect(result.kind).toBe("synced");
    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body ?? "{}");
    expect(body).toEqual({
      apiKey: "sk-test",
      baseUrl: "https://api.openai.com/v1",
      chatModel: "gpt-4o-mini",
      transcribeModel: "qwen3-asr-flash",
      transcriptionBaseUrl: QWEN_ASR_BASE_URL,
      transcriptionApi: "qwen-asr",
      provider: "openai",
    });
    expect("localModel" in body).toBe(false);
  });
});
