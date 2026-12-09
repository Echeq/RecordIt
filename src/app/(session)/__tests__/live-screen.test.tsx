import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";

import type {
  DegradedReason,
  TranscriptRow,
} from "@/features/session-ui/types";

import LiveSessionScreen from "../live";

let mockTranslationError: string | undefined;
let mockDegraded: DegradedReason | undefined;
let mockRows: TranscriptRow[];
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
    rows: mockRows,
    targetLang: "en",
    translationMode: "auto",
    degraded: mockDegraded,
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
    mockDegraded = undefined;
    mockRows = [];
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

  it("hides the global card and cloud hint once a row has a translation", async () => {
    mockTranslationError =
      "Translation failed: cloud consent not granted";
    mockDegraded = "cloud_consent_denied";
    mockRows = [
      {
        id: "one",
        startMs: 0,
        zh: "第一句",
        translation: "First sentence.",
        translationLane: "cloud",
        status: "final",
      },
      {
        id: "two",
        startMs: 1_000,
        zh: "第二句",
        status: "error",
      },
    ];

    const view = await render(<LiveSessionScreen />);
    await openSession(view);

    expect(view.queryByTestId("translation-error")).toBeNull();
    expect(view.queryByTestId("cloud-translation-off-hint")).toBeNull();
    // The failing row still carries its own inline error text.
    expect(
      view.getByText("Translation failed — see the message above."),
    ).toBeTruthy();
  });

  it("keeps the global card and cloud hint while no row has a translation", async () => {
    mockTranslationError =
      "Translation failed: cloud consent not granted";
    mockDegraded = "cloud_consent_denied";
    mockRows = [
      {
        id: "one",
        startMs: 0,
        zh: "第一句",
        status: "error",
      },
    ];

    const view = await render(<LiveSessionScreen />);
    await openSession(view);

    expect(view.getByTestId("translation-error")).toBeTruthy();
    expect(view.getByTestId("cloud-translation-off-hint")).toBeTruthy();
  });
});
