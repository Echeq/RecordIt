import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { Platform } from "react-native";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import SettingsScreen from "@/app/recordit/settings";
import {
  ADMIN_TOKEN_INCORRECT_MESSAGE,
  DEFAULT_AI_SETTINGS,
  DEFAULT_TRANSCRIPTION_BASE_URL,
  QWEN_ASR_BASE_URL,
  QWEN_ASR_MODEL,
  QWEN_ASR_REALTIME_MODEL,
  SETTINGS_TOKEN_REQUIRED_MESSAGE,
  clearSettingsToken,
  saveAiSettings,
  setSettingsToken,
} from "@/features/recordit/ai-settings";
import { setSettings } from "@/features/recordit/settings";

jest.mock("expo-router", () => ({
  router: {
    back: () => undefined,
    canGoBack: () => true,
    replace: () => undefined,
  },
}));

/**
 * The native module is unavailable in Jest; the settings store must fall
 * back to its in-memory value without throwing.
 */
jest.mock("expo-file-system", () => ({
  get Paths(): never {
    throw new Error("expo-file-system is unavailable in tests");
  },
}));

const LOCAL_MODEL_KEY = "recordit-local-model";

/** Help text under the transcription model tabs. */
const TRANSCRIBE_MODEL_HELP =
  "qwen3-asr-flash sends each 5-second clip in one request. qwen3-asr-flash-realtime uses the realtime service.";

/** Caption under the transcription model tabs. */
const TRANSCRIBE_CAPTION =
  "Create an API key at bailian.console.aliyun.com. If your console shows a workspace address, paste it as the base URL; it must end in /api/v1 or /compatible-mode/v1.";

function createStorage(): Map<string, string> {
  return new Map<string, string>();
}

const originalFetch = globalThis.fetch;
const originalStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "localStorage",
);
const originalSessionStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "sessionStorage",
);

let values: Map<string, string>;
let sessionValues: Map<string, string>;

const originalOS = Platform.OS;

describe("RecordIt settings screen", () => {
  beforeEach(() => {
    // The local-model card is web-only; jest-expo defaults to a native OS.
    (Platform as { OS: string }).OS = "web";
    values = createStorage();
    sessionValues = createStorage();
    clearSettingsToken();
    // The store is module-level memory: reset both pipelines between cases.
    setSettings({ asrMode: "local", translationMode: "local" });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
        removeItem: (key: string) => {
          values.delete(key);
        },
      },
    });
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => sessionValues.get(key) ?? null,
        setItem: (key: string, value: string) => {
          sessionValues.set(key, value);
        },
        removeItem: (key: string) => {
          sessionValues.delete(key);
        },
      },
    });
    // The AI store is module-level memory too: reset it between cases.
    saveAiSettings({ ...DEFAULT_AI_SETTINGS });
    // Keep the status probe off the network: the proxy is unreachable in Jest.
    (globalThis as { fetch?: unknown }).fetch = jest.fn(
      async () => ({
        ok: true,
        status: 200,
        json: async () => ({ configured: false }),
      }),
    );
  });

  afterEach(() => {
    (Platform as { OS: string }).OS = originalOS;
    clearSettingsToken();
    (globalThis as { fetch?: unknown }).fetch = originalFetch;
    if (originalStorage !== undefined) {
      Object.defineProperty(globalThis, "localStorage", originalStorage);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
    if (originalSessionStorage !== undefined) {
      Object.defineProperty(
        globalThis,
        "sessionStorage",
        originalSessionStorage,
      );
    } else {
      Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  });

  it("renders both pipeline groups, defaulting to local/local", async () => {
    const view = await render(<SettingsScreen />);

    expect(view.getByTestId("asr-pipeline")).toBeTruthy();
    expect(view.getByTestId("translation-pipeline")).toBeTruthy();

    // Voice → Transcription starts on Local and shows the web model selector.
    expect(
      view.getByTestId("asr-option-local").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("asr-option-api").props.accessibilityState.selected,
    ).toBe(false);
    expect(view.getByTestId("asr-local-config")).toBeTruthy();
    expect(view.queryByTestId("asr-api-config")).toBeNull();
    expect(view.getByTestId("local-model")).toBeTruthy();
    expect(view.getByText("Balanced (base, ~50 MB)")).toBeTruthy();
    expect(view.getByText("Accurate (small, ~250 MB)")).toBeTruthy();
    expect(
      view.getByTestId("local-model-note").props.children,
    ).toBe("Applies to the next recording. Stored on this device.");

    // Translation + Study Pack starts on Local: only the native-only note,
    // never the AI API card. On web the Local card is marked unavailable and
    // the group shows the switch-to-API banner.
    expect(
      view.getByTestId("translation-option-local").props.accessibilityState
        .selected,
    ).toBe(true);
    expect(view.getByTestId("translation-option-local-sublabel")).toBeTruthy();
    expect(
      view.getByTestId("translation-option-local-sublabel").props.children,
    ).toBe("Unavailable in browsers");
    expect(view.getByTestId("translation-web-banner")).toBeTruthy();
    expect(
      view.getByText(
        "On-device translation is native-only. Switch this group to API to translate on the web.",
      ),
    ).toBeTruthy();
    expect(view.getByTestId("translation-local-note")).toBeTruthy();
    expect(view.queryByTestId("translation-api-config")).toBeNull();
    expect(view.queryByTestId("ai-provider")).toBeNull();
    expect(view.queryByTestId("ai-admin-token")).toBeNull();
  });

  it("selecting ASR API shows the transcription model selector and hides the local config", async () => {
    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("asr-option-api"));

    expect(
      view.getByTestId("asr-option-api").props.accessibilityState.selected,
    ).toBe(true);
    expect(view.getByTestId("asr-api-config")).toBeTruthy();
    expect(view.getByTestId("ai-transcribe-model-tabs")).toBeTruthy();
    expect(
      view.getByTestId(`tab-${QWEN_ASR_MODEL}`).props.accessibilityState
        .selected,
    ).toBe(true);
    expect(
      view.getByTestId(`tab-${QWEN_ASR_REALTIME_MODEL}`).props
        .accessibilityState.selected,
    ).toBe(false);
    // The free-text field is hidden until Custom is chosen.
    expect(view.queryByTestId("ai-transcribe-model")).toBeNull();
    expect(view.queryByTestId("asr-local-config")).toBeNull();
    expect(view.queryByTestId("local-model")).toBeNull();
    // The API card for translation is still hidden while translation is local.
    expect(view.queryByTestId("translation-api-config")).toBeNull();
    expect(view.getByTestId("translation-local-note")).toBeTruthy();
  });

  it("offers only the Qwen3-ASR models and no transcription API pills", async () => {
    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("asr-option-api"));

    expect(view.queryByTestId("transcription-api-openai")).toBeNull();
    expect(view.queryByTestId("transcription-api-qwen-asr")).toBeNull();
    expect(view.getByText("Alibaba Cloud API key")).toBeTruthy();
    expect(view.getByTestId("asr-api-sublabel").props.children).toBe(
      "Qwen3-ASR through the companion proxy",
    );
    // qwen3-asr-flash is the default; the realtime model and Custom follow.
    expect(
      view.getByTestId(`tab-${QWEN_ASR_MODEL}`).props.accessibilityState
        .selected,
    ).toBe(true);
    expect(view.getByTestId(`tab-${QWEN_ASR_REALTIME_MODEL}`)).toBeTruthy();
    expect(view.getByTestId("tab-custom")).toBeTruthy();
    expect(view.queryByTestId("tab-whisper-1")).toBeNull();
    expect(view.queryByTestId("tab-gpt-4o-transcribe")).toBeNull();
    expect(view.getByTestId("ai-transcribe-model-help").props.children).toBe(
      TRANSCRIBE_MODEL_HELP,
    );
    expect(view.getByTestId("asr-api-caption").props.children).toBe(
      TRANSCRIBE_CAPTION,
    );
    // A fresh install uses the native DashScope endpoint.
    await fireEvent.press(view.getByTestId("asr-advanced-toggle"));
    expect(view.getByTestId("asr-api-base-url").props.value).toBe(
      QWEN_ASR_BASE_URL,
    );
  });

  it.each([QWEN_ASR_MODEL, QWEN_ASR_REALTIME_MODEL])(
    "saves the transcription card with %s through Alibaba Cloud Bailian",
    async (model) => {
      setSettingsToken("TEST2345");
      const posts: Record<string, unknown>[] = [];
      const fetchMock = jest.fn(
        async (
          _input: string,
          init?: { readonly method?: string; readonly body?: string },
        ) => {
          if (init?.method === "POST") {
            posts.push(
              JSON.parse(init.body ?? "{}") as Record<string, unknown>,
            );
            return {
              ok: true,
              status: 200,
              json: async () => ({
                configured: false,
                transcribeModel: model,
                provider: "openai",
                transcriptionApi: "qwen-asr",
                transcription: {
                  configured: true,
                  baseUrl: QWEN_ASR_BASE_URL,
                },
              }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ configured: false }),
          };
        },
      );
      (globalThis as { fetch?: unknown }).fetch = fetchMock;

      const view = await render(<SettingsScreen />);
      await fireEvent.press(view.getByTestId("asr-option-api"));
      await fireEvent.press(view.getByTestId(`tab-${model}`));
      expect(
        view.getByTestId(`tab-${model}`).props.accessibilityState.selected,
      ).toBe(true);

      await fireEvent.changeText(view.getByTestId("asr-api-key"), "sk-qwen");
      await fireEvent.press(view.getByTestId("asr-api-save"));

      await waitFor(() => {
        expect(posts.length).toBe(1);
      });
      const postCall = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      expect(postCall?.[0]).toBe("/v1/settings");
      expect(posts[0]).toMatchObject({
        transcriptionApiKey: "sk-qwen",
        transcriptionApi: "qwen-asr",
        transcriptionBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
        transcribeModel: model,
      });
    },
  );

  it("opens a stored OpenAI transcription setting on the qwen3-asr-flash tab", async () => {
    saveAiSettings({
      ...DEFAULT_AI_SETTINGS,
      transcribeModel: "whisper-1",
      transcriptionApi: "openai",
      transcriptionBaseUrl: DEFAULT_TRANSCRIPTION_BASE_URL,
    });
    let view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("asr-option-api"));
    expect(
      view.getByTestId(`tab-${QWEN_ASR_MODEL}`).props.accessibilityState
        .selected,
    ).toBe(true);
    expect(view.queryByTestId("ai-transcribe-model")).toBeNull();
    // The form opens on the Qwen endpoint; opening the card writes nothing.
    await fireEvent.press(view.getByTestId("asr-advanced-toggle"));
    expect(view.getByTestId("asr-api-base-url").props.value).toBe(
      QWEN_ASR_BASE_URL,
    );
    expect(
      JSON.parse(values.get("recordit-ai-settings") ?? "{}"),
    ).toMatchObject({
      transcribeModel: "whisper-1",
      transcriptionApi: "openai",
    });

    // A genuinely custom stored model stays on the Custom tab.
    saveAiSettings({ ...DEFAULT_AI_SETTINGS, transcribeModel: "my-asr-model" });
    view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("asr-option-api"));
    expect(
      view.getByTestId("tab-custom").props.accessibilityState.selected,
    ).toBe(true);
    expect(view.getByTestId("ai-transcribe-model").props.value).toBe(
      "my-asr-model",
    );
  });

  it("selecting Translation API shows the AI card and hides the local note", async () => {
    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("translation-option-api"));

    expect(view.getByTestId("translation-api-config")).toBeTruthy();
    expect(view.getByTestId("ai-provider")).toBeTruthy();
    expect(view.getByTestId("ai-api-key")).toBeTruthy();
    expect(view.getByTestId("ai-autofill-caption")).toBeTruthy();
    // Base URL is under a collapsed Advanced section by default.
    expect(view.getByTestId("chat-advanced-toggle")).toBeTruthy();
    expect(view.queryByTestId("ai-base-url")).toBeNull();
    await fireEvent.press(view.getByTestId("chat-advanced-toggle"));
    expect(view.getByTestId("ai-base-url")).toBeTruthy();
    expect(view.getByTestId("ai-chat-model-tabs")).toBeTruthy();
    expect(view.getByTestId("ai-admin-token")).toBeTruthy();
    expect(view.getByTestId("ai-save")).toBeTruthy();
    expect(view.queryByTestId("translation-local-note")).toBeNull();
    // Transcription is independent and stays local.
    expect(view.getByTestId("asr-local-config")).toBeTruthy();
  });

  it("shows per-provider chat model presets and reveals a Custom input", async () => {
    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));

    // OpenAI starts on its first preset; the text input stays hidden.
    expect(
      view.getByTestId("tab-gpt-4o-mini").props.accessibilityState.selected,
    ).toBe(true);
    expect(view.getByTestId("tab-gpt-4o")).toBeTruthy();
    expect(view.queryByTestId("ai-chat-model")).toBeNull();

    // Switching provider swaps in that provider's presets and default model.
    await fireEvent.press(view.getByTestId("tab-deepseek"));
    expect(
      view.getByTestId("tab-deepseek-chat").props.accessibilityState.selected,
    ).toBe(true);
    expect(view.getByTestId("tab-deepseek-reasoner")).toBeTruthy();
    expect(view.queryByTestId("tab-gpt-4o-mini")).toBeNull();

    // PPIO tabs are the exact model ids, with no tier or price labels.
    await fireEvent.press(view.getByTestId("tab-ppio"));
    expect(
      view.getByTestId("tab-zai-org/glm-5.3-flash").props.accessibilityState
        .selected,
    ).toBe(true);
    expect(
      view.getByTestId("tab-zai-org/autoglm-phone-9b-multilingual"),
    ).toBeTruthy();
    expect(view.getByTestId("tab-tencent/hy4-flash")).toBeTruthy();
    expect(
      view.getByText("zai-org/autoglm-phone-9b-multilingual"),
    ).toBeTruthy();
    expect(view.getByText("tencent/hy4-flash")).toBeTruthy();
    expect(view.queryByText(/Ultra cheap|Cheap \+ fast|Standard fast/)).toBeNull();
    // Selecting the provider fills the base URL and default model.
    expect(view.queryByTestId("ai-base-url")).toBeNull();
    await fireEvent.press(view.getByTestId("chat-advanced-toggle"));
    expect(view.getByTestId("ai-base-url").props.value).toBe(
      "https://api.ppio.com/openai/v1",
    );
    expect(view.getByTestId("ppio-base-hint").props.children).toBe(
      "PPIO base URL: https://api.ppio.com/openai/v1 (the proxy appends /chat/completions).",
    );

    // Custom reveals the editable id and keeps what is typed.
    await fireEvent.press(view.getByTestId("tab-custom"));
    expect(view.getByTestId("ai-chat-model")).toBeTruthy();
    await fireEvent.changeText(
      view.getByTestId("ai-chat-model"),
      "zai-org/glm-5.3-flash-preview",
    );
    expect(view.getByTestId("ai-chat-model").props.value).toBe(
      "zai-org/glm-5.3-flash-preview",
    );
  });

  it("saves the exact model id for each PPIO tier", async () => {
    setSettingsToken("TEST2345");
    const posts: Record<string, unknown>[] = [];
    const fetchMock = jest.fn(
      async (
        _input: string,
        init?: { readonly method?: string; readonly body?: string },
      ) => {
        if (init?.method === "POST") {
          posts.push(JSON.parse(init.body ?? "{}") as Record<string, unknown>);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              configured: true,
              baseUrl: "https://api.ppio.com/openai/v1",
              chatModel: "zai-org/glm-5.3-flash",
              provider: "generic",
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: false }),
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("tab-ppio"));
    await fireEvent.changeText(view.getByTestId("ai-api-key"), "sk-ppio");

    const tiers = [
      "zai-org/autoglm-phone-9b-multilingual",
      "tencent/hy4-flash",
      "zai-org/glm-5.3-flash",
    ];
    for (const [index, tier] of tiers.entries()) {
      await fireEvent.press(view.getByTestId(`tab-${tier}`));
      expect(
        view.getByTestId(`tab-${tier}`).props.accessibilityState.selected,
      ).toBe(true);
      await fireEvent.press(view.getByTestId("ai-save"));
      await waitFor(() => {
        expect(posts.length).toBe(index + 1);
      });
      expect(posts[index]).toMatchObject({ chatModel: tier });
    }
  });

  it("warns when a PPIO base URL misses /v1 and clears it once fixed", async () => {
    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("tab-ppio"));
    await fireEvent.press(view.getByTestId("chat-advanced-toggle"));

    await fireEvent.changeText(
      view.getByTestId("ai-base-url"),
      "https://api.ppio.com/openai",
    );
    expect(view.getByTestId("ppio-base-warning").props.children).toBe(
      "PPIO base URL must end with /v1.",
    );

    await fireEvent.changeText(
      view.getByTestId("ai-base-url"),
      "https://api.ppio.com/openai/v1",
    );
    expect(view.queryByTestId("ppio-base-warning")).toBeNull();
  });

  it("warns about an embedding model and disables Save until it changes", async () => {
    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("tab-custom"));
    await fireEvent.changeText(
      view.getByTestId("ai-chat-model"),
      "baai/bge-m3",
    );

    expect(
      view.getByText(
        "This looks like an embedding/rerank model, not a chat model. Use a chat model such as zai-org/glm-5.3-flash.",
      ),
    ).toBeTruthy();
    expect(
      view.getByTestId("ai-save").props.accessibilityState.disabled,
    ).toBe(true);

    await fireEvent.press(view.getByTestId("tab-gpt-4o-mini"));
    expect(view.queryByTestId("ai-chat-model-warning")).toBeNull();
    expect(
      view.getByTestId("ai-save").props.accessibilityState.disabled,
    ).toBe(false);
  });

  it("keeps local-model and admin-token drafts across combination switches", async () => {
    const view = await render(<SettingsScreen />);

    // Change the local model while ASR is local.
    await fireEvent.press(view.getByTestId("tab-small"));
    expect(
      view.getByTestId("tab-small").props.accessibilityState.selected,
    ).toBe(true);
    expect(values.get(LOCAL_MODEL_KEY)).toBe(JSON.stringify("small"));

    // Switch to API and back: the local-model choice survives.
    await fireEvent.press(view.getByTestId("asr-option-api"));
    expect(view.queryByTestId("local-model")).toBeNull();
    await fireEvent.press(view.getByTestId("asr-option-local"));
    expect(
      view.getByTestId("tab-small").props.accessibilityState.selected,
    ).toBe(true);

    // Type an admin token in the Translation API card, then hide it.
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.changeText(view.getByTestId("ai-admin-token"), "secret");
    await fireEvent.press(view.getByTestId("translation-option-local"));
    expect(view.queryByTestId("ai-admin-token")).toBeNull();

    // Back to API: the screen-level draft is intact.
    await fireEvent.press(view.getByTestId("translation-option-api"));
    expect(view.getByTestId("ai-admin-token").props.value).toBe("secret");
  });

  it("persists a changed local-model choice and reloads it", async () => {
    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("tab-small"));

    expect(
      view.getByTestId("tab-small").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("tab-base").props.accessibilityState.selected,
    ).toBe(false);
    expect(values.get(LOCAL_MODEL_KEY)).toBe(JSON.stringify("small"));

    // A fresh load picks the persisted choice back up.
    const reloaded = await render(<SettingsScreen />);
    expect(
      reloaded.getByTestId("tab-small").props.accessibilityState.selected,
    ).toBe(true);
  });

  it("retains AI status across translation switches without refetching", async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ configured: true }),
    }));
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("translation-option-api"));
    expect(view.getByTestId("translation-api-config")).toBeTruthy();
    expect(await view.findByText("Configured")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await fireEvent.press(view.getByTestId("translation-option-local"));
    expect(view.queryByTestId("translation-api-config")).toBeNull();

    await fireEvent.press(view.getByTestId("translation-option-api"));
    expect(view.getByTestId("translation-api-config")).toBeTruthy();
    expect(view.getByText("Configured")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("renders a secure Admin token field with the podman hint", async () => {
    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("translation-option-api"));

    const field = view.getByTestId("ai-admin-token");
    expect(field.props.placeholder).toBe("From podman logs");
    expect(field.props.secureTextEntry).toBe(true);
    expect(view.getByText(/podman logs bingyan-host/)).toBeTruthy();
  });

  it("blocks Save and prompts for the admin token when none is stored", async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ configured: false }),
    }));
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.changeText(view.getByTestId("ai-api-key"), "sk-test");

    await fireEvent.press(view.getByTestId("ai-save"));

    expect(await view.findByText(SETTINGS_TOKEN_REQUIRED_MESSAGE)).toBeTruthy();
    // Only the mount-time status GET ran; Save did not fire a locked POST.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the admin-token message when POST returns 401", async () => {
    setSettingsToken("TEST2345");
    const fetchMock = jest.fn(
      async (
        _input: string,
        init?: {
          readonly method?: string;
          readonly headers?: Record<string, string>;
        },
      ) => {
        if (init?.method === "POST") {
          return {
            ok: false,
            status: 401,
            json: async () => ({
              error: {
                code: "settings_locked",
                message: "Settings are locked.",
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: false }),
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.changeText(view.getByTestId("ai-api-key"), "sk-test");

    await fireEvent.press(view.getByTestId("ai-save"));

    expect(
      await view.findByText(ADMIN_TOKEN_INCORRECT_MESSAGE),
    ).toBeTruthy();
    const postCall = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "POST",
    );
    expect(postCall?.[1]?.headers).toMatchObject({
      "x-settings-token": "TEST2345",
    });
  });

  it("saves the selected qwen3-asr-flash-realtime model from the chat card", async () => {
    saveAiSettings({
      ...DEFAULT_AI_SETTINGS,
      apiKey: "sk-test",
      provider: "openai",
    });
    setSettingsToken("TEST2345");
    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("asr-option-api"));
    expect(view.getByTestId("ai-transcribe-model-tabs")).toBeTruthy();
    expect(
      view.getByTestId("ai-transcribe-model-help").props.children,
    ).toBe(TRANSCRIBE_MODEL_HELP);

    await fireEvent.press(view.getByTestId(`tab-${QWEN_ASR_REALTIME_MODEL}`));
    expect(
      view.getByTestId(`tab-${QWEN_ASR_REALTIME_MODEL}`).props
        .accessibilityState.selected,
    ).toBe(true);

    // Save lives in the Translation API card; both groups share the AI draft.
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("ai-save"));
    expect(await view.findByText("Saved ✓")).toBeTruthy();

    const stored = JSON.parse(values.get("recordit-ai-settings") ?? "{}") as {
      transcribeModel?: string;
      transcriptionApi?: string;
    };
    expect(stored.transcribeModel).toBe(QWEN_ASR_REALTIME_MODEL);
    expect(stored.transcriptionApi).toBe("qwen-asr");
  });

  it("reveals the Custom model input and keeps the typed value", async () => {
    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("asr-option-api"));
    expect(view.queryByTestId("ai-transcribe-model")).toBeNull();

    await fireEvent.press(view.getByTestId("tab-custom"));
    expect(view.getByTestId("ai-transcribe-model")).toBeTruthy();
    await fireEvent.changeText(
      view.getByTestId("ai-transcribe-model"),
      "whisper-large-v3",
    );
    expect(view.getByTestId("ai-transcribe-model").props.value).toBe(
      "whisper-large-v3",
    );

    // Switching to a built-in option hides the input; returning to Custom
    // restores the typed id instead of overwriting it.
    await fireEvent.press(view.getByTestId(`tab-${QWEN_ASR_REALTIME_MODEL}`));
    expect(view.queryByTestId("ai-transcribe-model")).toBeNull();
    await fireEvent.press(view.getByTestId("tab-custom"));
    expect(view.getByTestId("ai-transcribe-model").props.value).toBe(
      "whisper-large-v3",
    );
  });

  it("shows Saved ✓, re-fetches status and masks the key after a chat save", async () => {
    setSettingsToken("TEST2345");
    let saved = false;
    const fetchMock = jest.fn(
      async (
        _input: string,
        init?: { readonly method?: string },
      ) => {
        if (init?.method === "POST") {
          saved = true;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              configured: true,
              baseUrl: "https://api.openai.com/v1",
              chatModel: "gpt-4o-mini",
              transcribeModel: "whisper-1",
              provider: "openai",
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () =>
            saved
              ? {
                  configured: true,
                  baseUrl: "https://api.openai.com/v1",
                  chatModel: "gpt-4o-mini",
                  transcribeModel: "whisper-1",
                  provider: "openai",
                }
              : { configured: false },
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.changeText(
      view.getByTestId("ai-api-key"),
      "sk-1234abcd",
    );
    await fireEvent.press(view.getByTestId("ai-save"));

    expect(await view.findByText("Saved ✓")).toBeTruthy();
    expect(await view.findByTestId("chat-key-masked")).toBeTruthy();
    expect(view.getByTestId("chat-key-masked").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByTestId("ai-api-key")).toBeNull();
    expect(view.getByTestId("ai-summary-key").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByText("sk-1234abcd")).toBeNull();
    expect(view.getByTestId("ai-summary-caption").props.children).toBe(
      "Saved to the proxy (memory)",
    );
    // The mount GET plus the post-save refresh both ran.
    const getCalls = fetchMock.mock.calls.filter(
      ([, init]) => init?.method !== "POST",
    );
    expect(getCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("shows fixed masked keys and reveals the secure input only via Replace", async () => {
    saveAiSettings({
      ...DEFAULT_AI_SETTINGS,
      apiKey: "sk-chat-1234abcd",
      transcriptionApiKey: "sk-trans-9876",
    });
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        configured: true,
        transcription: {
          configured: true,
          baseUrl: DEFAULT_TRANSCRIPTION_BASE_URL,
        },
      }),
    }));
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("asr-option-api"));

    // Chat card: a saved key is a fixed mask, never the secure input.
    expect(await view.findByTestId("chat-key-masked")).toBeTruthy();
    expect(view.getByTestId("chat-key-masked").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByTestId("ai-api-key")).toBeNull();
    expect(view.queryByText("sk-chat-1234abcd")).toBeNull();

    // Replace reveals an empty secure input; Cancel restores the mask.
    await fireEvent.press(view.getByTestId("chat-key-replace"));
    expect(view.getByTestId("ai-api-key")).toBeTruthy();
    expect(view.getByTestId("ai-api-key").props.value).toBe("");
    expect(view.getByTestId("ai-api-key").props.secureTextEntry).toBe(true);
    expect(view.queryByTestId("chat-key-masked")).toBeNull();
    await fireEvent.press(view.getByTestId("chat-key-cancel"));
    expect(view.getByTestId("chat-key-masked")).toBeTruthy();
    expect(view.queryByTestId("ai-api-key")).toBeNull();

    // ASR card behaves the same way with its own test ids.
    expect(await view.findByTestId("asr-key-masked")).toBeTruthy();
    expect(view.getByTestId("asr-key-masked").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByTestId("asr-api-key")).toBeNull();
    expect(view.queryByText("sk-trans-9876")).toBeNull();

    await fireEvent.press(view.getByTestId("asr-key-replace"));
    expect(view.getByTestId("asr-api-key")).toBeTruthy();
    expect(view.getByTestId("asr-api-key").props.value).toBe("");
    expect(view.getByTestId("asr-api-key").props.secureTextEntry).toBe(true);
    expect(view.queryByTestId("asr-key-masked")).toBeNull();
    await fireEvent.press(view.getByTestId("asr-key-cancel"));
    expect(view.getByTestId("asr-key-masked")).toBeTruthy();
    expect(view.queryByTestId("asr-api-key")).toBeNull();
  });

  it("returns to the masked view after saving a replacement key", async () => {
    saveAiSettings({
      ...DEFAULT_AI_SETTINGS,
      apiKey: "sk-old-1111",
    });
    setSettingsToken("TEST2345");
    const posts: Record<string, unknown>[] = [];
    const fetchMock = jest.fn(
      async (
        _input: string,
        init?: { readonly method?: string; readonly body?: string },
      ) => {
        if (init?.method === "POST") {
          posts.push(JSON.parse(init.body ?? "{}") as Record<string, unknown>);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              configured: true,
              baseUrl: "https://api.openai.com/v1",
              chatModel: "gpt-4o-mini",
              transcribeModel: "whisper-1",
              provider: "openai",
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            configured: true,
            baseUrl: "https://api.openai.com/v1",
            chatModel: "gpt-4o-mini",
            transcribeModel: "whisper-1",
            provider: "openai",
          }),
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("chat-key-replace"));
    await fireEvent.changeText(view.getByTestId("ai-api-key"), "sk-new-2222");
    await fireEvent.press(view.getByTestId("ai-save"));

    expect(await view.findByText("Saved ✓")).toBeTruthy();
    expect(view.getByTestId("chat-key-masked").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByTestId("ai-api-key")).toBeNull();
    expect(view.getByTestId("ai-summary-key").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByText("sk-new-2222")).toBeNull();
    expect(view.queryByText("sk-old-1111")).toBeNull();
    expect(posts[0]).toMatchObject({ apiKey: "sk-new-2222" });
  });

  it("tests the chat connection and renders its success detail", async () => {
    setSettingsToken("TEST2345");
    const fetchMock = jest.fn(
      async (
        input: string,
        init?: { readonly method?: string; readonly body?: string },
      ) => {
        if (init?.method === "POST" && input === "/v1/settings/test") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              detail: "Chat model responded.",
              model: "gpt-4o-mini",
              baseUrl: "https://api.openai.com/v1",
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: false }),
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("chat-test"));

    expect(await view.findByText("OK: Chat model responded.")).toBeTruthy();
    const testCall = fetchMock.mock.calls.find(
      ([input, init]) => input === "/v1/settings/test" && init?.method === "POST",
    );
    expect(JSON.parse(testCall?.[1]?.body ?? "{}")).toEqual({ target: "chat" });
  });

  it("renders the provider error when the chat test fails", async () => {
    setSettingsToken("TEST2345");
    const fetchMock = jest.fn(
      async (input: string, init?: { readonly method?: string }) => {
        if (init?.method === "POST" && input === "/v1/settings/test") {
          return {
            ok: false,
            status: 502,
            json: async () => ({
              error: {
                code: "provider_error",
                message: "Invalid API key for this project.",
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: false }),
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("chat-test"));

    expect(
      await view.findByText("Invalid API key for this project."),
    ).toBeTruthy();
  });

  it("tests the transcription connection and shows a model error", async () => {
    setSettingsToken("TEST2345");
    const fetchMock = jest.fn(
      async (
        input: string,
        init?: { readonly method?: string; readonly body?: string },
      ) => {
        if (init?.method === "POST" && input === "/v1/settings/test") {
          return {
            ok: false,
            status: 502,
            json: async () => ({
              error: {
                code: "provider_error",
                message: "The model `whisper-1` does not exist.",
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: false }),
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("asr-option-api"));
    await fireEvent.press(view.getByTestId("asr-test"));

    expect(
      await view.findByText("The model `whisper-1` does not exist."),
    ).toBeTruthy();
    const testCall = fetchMock.mock.calls.find(
      ([input, init]) => input === "/v1/settings/test" && init?.method === "POST",
    );
    expect(JSON.parse(testCall?.[1]?.body ?? "{}")).toEqual({
      target: "transcription",
    });
  });

  it("saves a transcription key and shows the masked ASR summary", async () => {
    setSettingsToken("TEST2345");
    let saved = false;
    const fetchMock = jest.fn(
      async (_input: string, init?: { readonly method?: string }) => {
        if (init?.method === "POST") {
          saved = true;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              configured: false,
              baseUrl: "https://api.openai.com/v1",
              chatModel: "gpt-4o-mini",
              transcribeModel: "whisper-1",
              provider: "openai",
              transcription: {
                configured: true,
                baseUrl: "https://api.openai.com/v1",
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () =>
            saved
              ? {
                  configured: false,
                  baseUrl: "https://api.openai.com/v1",
                  chatModel: "gpt-4o-mini",
                  transcribeModel: "whisper-1",
                  provider: "openai",
                  transcription: {
                    configured: true,
                    baseUrl: "https://api.openai.com/v1",
                  },
                }
              : { configured: false },
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("asr-option-api"));
    await fireEvent.changeText(
      view.getByTestId("asr-api-key"),
      "sk-trans-9876",
    );
    await fireEvent.press(view.getByTestId("asr-api-save"));

    expect(await view.findByText("Saved ✓")).toBeTruthy();
    expect(await view.findByTestId("asr-key-masked")).toBeTruthy();
    expect(view.getByTestId("asr-key-masked").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByTestId("asr-api-key")).toBeNull();
    expect(view.getByTestId("asr-summary-key").props.children).toBe(
      "sk-*****************",
    );
    expect(view.queryByText("sk-trans-9876")).toBeNull();
    expect(view.getByTestId("asr-summary-caption").props.children).toBe(
      "Saved to the proxy (memory)",
    );
  });

  it("clears only the transcription key, preserves the full chat settings and updates the status", async () => {
    saveAiSettings({
      apiKey: "sk-chat-1234",
      baseUrl: "https://api.example.test/v1",
      chatModel: "chat-model-x",
      transcribeModel: "whisper-1",
      transcriptionApiKey: "sk-trans-5678",
      transcriptionBaseUrl: "https://asr.example.test/v1",
      transcriptionApi: "openai",
      provider: "generic",
      remember: true,
    });
    setSettingsToken("TEST2345");
    let cleared = false;
    let posted: Record<string, unknown> | null = null;
    const fetchMock = jest.fn(
      async (
        _input: string,
        init?: { readonly method?: string; readonly body?: string },
      ) => {
        if (init?.method === "POST") {
          cleared = true;
          posted = JSON.parse(init.body ?? "{}") as Record<string, unknown>;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              configured: true,
              baseUrl: "https://api.example.test/v1",
              chatModel: "chat-model-x",
              transcribeModel: "whisper-1",
              provider: "generic",
              transcription: {
                configured: false,
                baseUrl: "https://api.openai.com/v1",
              },
            }),
          };
        }
        const status = cleared
          ? {
              configured: true,
              baseUrl: "https://api.example.test/v1",
              chatModel: "chat-model-x",
              transcribeModel: "whisper-1",
              provider: "generic",
              transcription: {
                configured: false,
                baseUrl: "https://api.openai.com/v1",
              },
            }
          : {
              configured: true,
              baseUrl: "https://api.example.test/v1",
              chatModel: "chat-model-x",
              transcribeModel: "whisper-1",
              provider: "generic",
              transcription: {
                configured: true,
                baseUrl: "https://asr.example.test/v1",
              },
            };
        return { ok: true, status: 200, json: async () => status };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("asr-option-api"));
    expect(view.getByTestId("asr-api-clear")).toBeTruthy();
    await fireEvent.press(view.getByTestId("asr-advanced-toggle"));
    expect(
      await view.findByText("Transcription API: Configured"),
    ).toBeTruthy();

    await fireEvent.press(view.getByTestId("asr-api-clear"));

    expect(await view.findByText("Cleared")).toBeTruthy();
    expect(
      await view.findByText("Transcription API: Not configured"),
    ).toBeTruthy();
    expect(posted).toEqual({
      apiKey: "sk-chat-1234",
      baseUrl: "https://api.example.test/v1",
      chatModel: "chat-model-x",
      transcribeModel: "whisper-1",
      transcriptionApiKey: "",
      transcriptionBaseUrl: DEFAULT_TRANSCRIPTION_BASE_URL,
      transcriptionApi: "openai",
      provider: "generic",
    });
    // The ASR draft fields reset: an empty key and the Qwen3-ASR endpoint,
    // the only one the card offers.
    expect(view.getByTestId("asr-api-key").props.value).toBe("");
    expect(view.getByTestId("asr-api-base-url").props.value).toBe(
      QWEN_ASR_BASE_URL,
    );

    // Chat fields are untouched, locally and in the posted payload.
    const stored = JSON.parse(
      values.get("recordit-ai-settings") ?? "{}",
    ) as Record<string, unknown>;
    expect(stored).toMatchObject({
      apiKey: "sk-chat-1234",
      baseUrl: "https://api.example.test/v1",
      chatModel: "chat-model-x",
      provider: "generic",
      transcriptionApiKey: "",
      transcriptionBaseUrl: DEFAULT_TRANSCRIPTION_BASE_URL,
    });
  });

  it("saves with only the API key and admin token, auto-filling the PPIO base and model", async () => {
    setSettingsToken("TEST2345");
    const posts: Record<string, unknown>[] = [];
    const fetchMock = jest.fn(
      async (
        _input: string,
        init?: { readonly method?: string; readonly body?: string },
      ) => {
        if (init?.method === "POST") {
          posts.push(JSON.parse(init.body ?? "{}") as Record<string, unknown>);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              configured: true,
              baseUrl: "https://api.ppio.com/openai/v1",
              chatModel: "zai-org/glm-5.3-flash",
              provider: "generic",
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: false }),
        };
      },
    );
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByTestId("translation-option-api"));
    await fireEvent.press(view.getByTestId("tab-ppio"));
    await fireEvent.changeText(view.getByTestId("ai-api-key"), "sk-ppio");
    // Base URL stays under collapsed Advanced: the user never types it.
    expect(view.queryByTestId("ai-base-url")).toBeNull();
    await fireEvent.press(view.getByTestId("ai-save"));

    await waitFor(() => {
      expect(posts.length).toBe(1);
    });
    expect(posts[0]).toMatchObject({
      apiKey: "sk-ppio",
      baseUrl: "https://api.ppio.com/openai/v1",
      chatModel: "zai-org/glm-5.3-flash",
      provider: "generic",
    });
  });
});
