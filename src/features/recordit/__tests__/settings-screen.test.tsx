import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { Platform } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import SettingsScreen from "@/app/recordit/settings";
import {
  SETTINGS_LOCKED_MESSAGE,
  SETTINGS_TOKEN_HINT,
  SETTINGS_TOKEN_REQUIRED_MESSAGE,
  clearSettingsToken,
  setSettingsToken,
} from "@/features/recordit/ai-settings";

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

  it("renders the web local model selector with both sizes", async () => {
    const view = await render(<SettingsScreen />);

    expect(view.getByTestId("local-section")).toBeTruthy();
    expect(view.getByTestId("local-model")).toBeTruthy();
    expect(view.getByText("Balanced (base, ~50 MB)")).toBeTruthy();
    expect(view.getByText("Accurate (small, ~250 MB)")).toBeTruthy();
    expect(
      view.getByTestId("local-model-note").props.children,
    ).toBe("Applies to the next recording. Stored on this device.");

    // "base" is the default choice on a fresh device.
    expect(
      view.getByTestId("tab-base").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("tab-small").props.accessibilityState.selected,
    ).toBe(false);
  });

  it("persists a changed choice as small and moves the selection", async () => {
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

  it("shows only the active mode's section and retains AI status across switches", async () => {
    // A configured proxy gives the status pill a non-trivial state to retain.
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ configured: true }),
    }));
    (globalThis as { fetch?: unknown }).fetch = fetchMock;

    const view = await render(<SettingsScreen />);

    // Default mode is on-device: the local section shows, the AI one hides.
    expect(view.getByTestId("local-section")).toBeTruthy();
    expect(view.queryByTestId("ai-section")).toBeNull();
    expect(view.queryByTestId("ai-provider")).toBeNull();
    expect(view.queryByTestId("ai-status")).toBeNull();

    // Selecting Cloud swaps the sections.
    await fireEvent.press(view.getByTestId("processing-cloud"));
    expect(view.queryByTestId("local-section")).toBeNull();
    expect(view.getByTestId("ai-section")).toBeTruthy();
    expect(view.getByTestId("ai-provider")).toBeTruthy();

    // The mount-time status fetch still resolved while the section was hidden.
    expect(await view.findByText("Configured")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Back to Local: the local section returns, the AI section hides again.
    await fireEvent.press(view.getByTestId("processing-on_device"));
    expect(view.getByTestId("local-section")).toBeTruthy();
    expect(view.queryByTestId("ai-section")).toBeNull();

    // Cloud once more: the status state was retained, not refetched.
    await fireEvent.press(view.getByTestId("processing-cloud"));
    expect(view.getByTestId("ai-section")).toBeTruthy();
    expect(view.getByText("Configured")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("renders a secure Admin token field with the podman hint", async () => {
    const view = await render(<SettingsScreen />);

    await fireEvent.press(view.getByTestId("processing-cloud"));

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
    await fireEvent.press(view.getByTestId("processing-cloud"));
    await fireEvent.changeText(view.getByTestId("ai-api-key"), "sk-test");

    await fireEvent.press(view.getByTestId("ai-save"));

    expect(await view.findByText(SETTINGS_TOKEN_REQUIRED_MESSAGE)).toBeTruthy();
    // Only the mount-time status GET ran; Save did not fire a locked POST.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the locked message and podman hint when POST returns 401", async () => {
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
                message: SETTINGS_LOCKED_MESSAGE,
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
    await fireEvent.press(view.getByTestId("processing-cloud"));
    await fireEvent.changeText(view.getByTestId("ai-api-key"), "sk-test");

    await fireEvent.press(view.getByTestId("ai-save"));

    expect(
      await view.findByText(
        `${SETTINGS_LOCKED_MESSAGE} ${SETTINGS_TOKEN_HINT}`,
      ),
    ).toBeTruthy();
    const postCall = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "POST",
    );
    expect(postCall?.[1]?.headers).toMatchObject({
      "x-settings-token": "TEST2345",
    });
  });
});
