import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type AiModule = typeof import("@/features/recordit/ai-settings");

const STORAGE_KEY = "recordit-ai-settings";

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
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
  installStorage(createStorage());
  (globalThis as { fetch?: unknown }).fetch = originalFetch;
});

afterEach(() => {
  (globalThis as { fetch?: unknown }).fetch = originalFetch;
  if (originalEnv === undefined) {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  } else {
    process.env.EXPO_PUBLIC_API_BASE_URL = originalEnv;
  }
  if (originalStorage !== undefined) {
    Object.defineProperty(globalThis, "localStorage", originalStorage);
  } else {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

describe("recordit AI settings", () => {
  it("exposes OpenAI-compatible defaults", () => {
    const ai = freshAi();

    expect(ai.DEFAULT_AI_SETTINGS).toEqual({
      apiKey: "",
      baseUrl: "https://api.openai.com/v1",
      chatModel: "gpt-4o-mini",
      transcribeModel: "whisper-1",
      remember: true,
    });
    expect(ai.loadAiSettings()).toEqual(ai.DEFAULT_AI_SETTINGS);
  });

  it("saves and reloads from localStorage when remembered", () => {
    const storage = createStorage();
    installStorage(storage);
    const ai = freshAi();

    ai.saveAiSettings({
      apiKey: "sk-test",
      baseUrl: "https://api.example.test/v1",
      chatModel: "gpt-4o",
      transcribeModel: "whisper-large-v3",
      remember: true,
    });

    expect(storage.setItem).toHaveBeenCalledWith(
      STORAGE_KEY,
      expect.any(String),
    );
    const raw = storage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? "{}")).toMatchObject({ apiKey: "sk-test" });

    const reloaded = freshAi();
    expect(reloaded.loadAiSettings()).toEqual({
      apiKey: "sk-test",
      baseUrl: "https://api.example.test/v1",
      chatModel: "gpt-4o",
      transcribeModel: "whisper-large-v3",
      remember: true,
    });
  });

  it("POSTs the stored key and provider settings to /v1/settings", async () => {
    installStorage(
      createStorage(
        JSON.stringify({
          apiKey: "sk-test",
          baseUrl: "https://api.example.test/v1",
          chatModel: "gpt-4o",
          transcribeModel: "whisper-1",
          remember: true,
        }),
      ),
    );
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://proxy.test/";
    const fetchMock = jest.fn(
      async (_input: string, _init?: FetchCallInit) =>
        jsonResponse({
          configured: true,
          baseUrl: "https://api.example.test/v1",
          chatModel: "gpt-4o",
          transcribeModel: "whisper-1",
          source: "runtime",
        }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();

    const result = await ai.syncAiSettingsToProxy();

    expect(result.kind).toBe("synced");
    expect(ai.apiBaseUrl()).toBe("https://proxy.test");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://proxy.test/v1/settings");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(init?.body ?? "{}")).toEqual({
      apiKey: "sk-test",
      baseUrl: "https://api.example.test/v1",
      chatModel: "gpt-4o",
      transcribeModel: "whisper-1",
    });
    if (result.kind === "synced") {
      expect(result.status.configured).toBe(true);
      expect(result.status.source).toBe("runtime");
    }
  });

  it("DELETEs /v1/settings and removes the remembered key", async () => {
    const storage = createStorage(
      JSON.stringify({
        apiKey: "sk-test",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
        transcribeModel: "whisper-1",
        remember: true,
      }),
    );
    installStorage(storage);
    process.env.EXPO_PUBLIC_API_BASE_URL = "";
    const fetchMock = jest.fn(
      async (_input: string, _init?: FetchCallInit) =>
        jsonResponse({ configured: false }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();

    const result = await ai.clearAiSettings();

    expect(result).toEqual({ kind: "cleared" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/v1/settings");
    expect(init?.method).toBe("DELETE");
    expect(storage.removeItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();

    const reloaded = freshAi();
    expect(reloaded.loadAiSettings().apiKey).toBe("");
  });

  it("does not call the proxy when no key is stored", async () => {
    installStorage(createStorage());
    const fetchMock = jest.fn(
      async (_input: string, _init?: FetchCallInit) =>
        jsonResponse({ configured: false }),
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    const ai = freshAi();

    const result = await ai.syncAiSettingsToProxy();

    expect(result).toEqual({ kind: "skipped", reason: "no_key" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the key in memory only when remember is off", () => {
    const storage = createStorage(
      JSON.stringify({
        apiKey: "sk-old",
        baseUrl: "https://api.openai.com/v1",
        chatModel: "gpt-4o-mini",
        transcribeModel: "whisper-1",
        remember: true,
      }),
    );
    installStorage(storage);
    const ai = freshAi();

    const saved = ai.saveAiSettings({
      apiKey: "sk-memory",
      baseUrl: "https://api.openai.com/v1",
      chatModel: "gpt-4o-mini",
      transcribeModel: "whisper-1",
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
});
