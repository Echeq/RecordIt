import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import LoadingScreen from "@/app/recordit/loading";
import { loadingFailureMessage } from "@/features/recordit/loading";

const mockReplace = jest.fn<(...args: unknown[]) => void>();
let mockParams: Record<string, string | undefined> = {};

jest.mock("expo-router", () => ({
  router: {
    replace: (...args: unknown[]) => mockReplace(...args),
  },
  useLocalSearchParams: () => mockParams,
}));

const mockCreateLiveSessionDeps = jest.fn<
  (...args: unknown[]) => Promise<unknown>
>();
jest.mock("@/features/session-ui/default-deps", () => ({
  createLiveSessionDeps: (...args: unknown[]) =>
    mockCreateLiveSessionDeps(...args),
}));

const mockReleaseMicStream = jest.fn<() => void>();
jest.mock("@/features/recorder/mic-stream", () => ({
  releaseMicStream: () => mockReleaseMicStream(),
}));

// The loading screen runs inside a browser-ish JS runtime; give Jest a
// localStorage stub so nothing in the dependency factory can crash on it.
const localStorageStore = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string): string | null => localStorageStore.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      localStorageStore.set(key, value);
    },
    removeItem: (key: string): void => {
      localStorageStore.delete(key);
    },
    clear: (): void => {
      localStorageStore.clear();
    },
  },
});

function instantDeps(): { preloadEngine: () => Promise<void> } {
  return { preloadEngine: async () => undefined };
}

beforeEach(() => {
  mockReplace.mockClear();
  mockReleaseMicStream.mockClear();
  mockCreateLiveSessionDeps.mockReset();
  mockParams = { pair: "zh-es" };
});

describe("LoadingScreen", () => {
  it("renders the title, pair label and the three preparation steps", async () => {
    mockCreateLiveSessionDeps.mockResolvedValue(instantDeps());
    const view = await render(<LoadingScreen />);

    expect(view.getByTestId("loading-title").props.children).toBe(
      "Preparing transcription…",
    );
    expect(view.getByTestId("loading-pair").props.children).toBe(
      "Chinese → Spanish",
    );
    expect(view.queryByTestId("loading-step-engine")).toBeTruthy();
    expect(view.queryByTestId("loading-step-model")).toBeTruthy();
    expect(view.queryByTestId("loading-step-ready")).toBeTruthy();

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith({
        pathname: "/live",
        params: { pair: "zh-es" },
      });
    });
  });

  it("shows a live percentage from the model download progress", async () => {
    mockCreateLiveSessionDeps.mockImplementation(
      async () =>
        ({
          preloadEngine: async (
            onProgress?: (percent: number, file?: string) => void,
          ) => {
            onProgress?.(40, "model.onnx");
            onProgress?.(100, "model.onnx");
          },
        }) as never,
    );
    const view = await render(<LoadingScreen />);

    await waitFor(() => {
      expect(view.getByTestId("loading-progress").props.children).toBe("100%");
    });
  });

  it("hides the device warning when its close button is pressed", async () => {
    mockCreateLiveSessionDeps.mockResolvedValue(instantDeps());
    const view = await render(<LoadingScreen />);

    expect(view.getByTestId("device-warning")).toBeTruthy();
    expect(
      view.getByText(
        "Local transcription runs on this device's CPU/GPU. Low-end devices may be slow or fail. For phones, consider Cloud AI in Settings.",
      ),
    ).toBeTruthy();

    fireEvent.press(view.getByTestId("device-warning-close"));
    await waitFor(() => {
      expect(view.queryByTestId("device-warning")).toBeNull();
    });
  });

  it("shows the error for a moment and bounces back with an Error- param", async () => {
    mockCreateLiveSessionDeps.mockRejectedValue(new Error("engine exploded"));
    const view = await render(<LoadingScreen />);

    await waitFor(() => {
      expect(view.queryByTestId("loading-error")).toBeTruthy();
    });
    expect(view.getByText("engine exploded")).toBeTruthy();
    // The bounce waits ~1.5 s so the error stays readable.
    expect(mockReplace).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(mockReplace).toHaveBeenCalledWith({
          pathname: "/recordit/record",
          params: {
            pair: "zh-es",
            error: loadingFailureMessage("engine exploded"),
          },
        });
      },
      { timeout: 5_000 },
    );
    expect(loadingFailureMessage("engine exploded")).toBe(
      "Error-engine%20exploded",
    );
  });

  it("bounces immediately when the pair param is missing or invalid", async () => {
    mockParams = {};
    await render(<LoadingScreen />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith({
        pathname: "/recordit/record",
        params: {
          pair: "en-zh",
          error: loadingFailureMessage("Unknown language pair"),
        },
      });
    });
    expect(mockCreateLiveSessionDeps).not.toHaveBeenCalled();
  });

  it("releases the pre-acquired mic when unmounting without continuing", async () => {
    // A preparation that never finishes: the mic stays pre-acquired while
    // the screen is up (the engine factory owns the acquire in production).
    mockCreateLiveSessionDeps.mockReturnValue(new Promise(() => undefined));
    const view = await render(<LoadingScreen />);

    expect(mockReleaseMicStream).not.toHaveBeenCalled();
    view.unmount();
    // Passive effect cleanups flush after the test body: wait for the
    // release instead of asserting synchronously after unmount().
    await waitFor(() => {
      expect(mockReleaseMicStream).toHaveBeenCalledTimes(1);
    });
  });

  it("releases the mic on the error bounce path", async () => {
    mockCreateLiveSessionDeps.mockRejectedValue(new Error("engine exploded"));
    const view = await render(<LoadingScreen />);

    await waitFor(() => {
      expect(view.queryByTestId("loading-error")).toBeTruthy();
    });
    view.unmount();
    await waitFor(() => {
      expect(mockReleaseMicStream).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps the mic stream open when continuing into /live", async () => {
    mockCreateLiveSessionDeps.mockResolvedValue(instantDeps());
    const view = await render(<LoadingScreen />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith({
        pathname: "/live",
        params: { pair: "zh-es" },
      });
    });
    view.unmount();
    // Give any pending cleanup a bounded chance to (wrongly) fire.
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledTimes(1);
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    // The stream was handed off to /live: it must survive the unmount.
    expect(mockReleaseMicStream).not.toHaveBeenCalled();
  });
});
