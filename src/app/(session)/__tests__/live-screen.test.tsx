import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";

import LiveSessionScreen from "../live";

let mockTranslationError: string | undefined;
const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  Link: ({ children }: { readonly children?: unknown }) => children,
  Stack: { Screen: () => null },
  router: {
    push: (path: string) => mockPush(path),
  },
  useLocalSearchParams: () => ({ pair: "zh-es" }),
}));

jest.mock("@/features/session-ui/default-deps", () => ({
  createLiveSessionDeps: async () => ({
    cloudTranscription: false,
    cloudConfigured: false,
  }),
}));

jest.mock("@/features/session-ui/useLiveSession", () => ({
  useLiveSession: () => ({
    status: "idle",
    elapsedMs: 0,
    rows: [],
    targetLang: "en",
    translationMode: "auto",
    cloudConsent: false,
    asrLabel: "Chinese ASR",
    transcriptionLoading: false,
    translationError: mockTranslationError,
    actions: {
      arm: async () => undefined,
      start: async () => undefined,
      pause: async () => undefined,
      resume: async () => undefined,
      stop: async () => undefined,
      toggleLang: () => undefined,
      setMode: () => undefined,
      deleteSession: async () => undefined,
    },
  }),
}));

async function openSession(
  view: Awaited<ReturnType<typeof render>>,
): Promise<void> {
  await view.findByTestId("consent-record");
  await fireEvent.press(view.getByTestId("consent-record"));
  await fireEvent.press(view.getByTestId("consent-transcribe"));
  await fireEvent.press(view.getByTestId("consent-accept"));
}

describe("LiveSessionScreen translation error", () => {
  beforeEach(() => {
    mockTranslationError = undefined;
    mockPush.mockClear();
  });

  it("renders the provider error card and opens Settings", async () => {
    const providerMessage =
      "The translation provider returned HTTP 401: failed to authenticate API key";
    mockTranslationError = `Translation failed: ${providerMessage}`;
    const view = await render(<LiveSessionScreen />);
    await openSession(view);

    const card = await view.findByTestId("translation-error");
    expect(card).toBeTruthy();
    expect(view.getByText(`Translation failed: ${providerMessage}`)).toBeTruthy();
    expect(
      view.getByText(
        /Open Settings → Translation \+ Study Pack → API → Test connection to verify the key\./,
      ),
    ).toBeTruthy();

    await fireEvent.press(view.getByTestId("translation-error-settings"));
    expect(mockPush).toHaveBeenCalledWith("/recordit/settings");
  });

  it("does not render the card when no translation error is set", async () => {
    const view = await render(<LiveSessionScreen />);
    await openSession(view);

    expect(view.queryByTestId("translation-error")).toBeNull();
  });
});
