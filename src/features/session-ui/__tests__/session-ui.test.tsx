import { describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render, renderHook } from "@testing-library/react-native";
import { useState, type JSX } from "react";

import type { TargetLang } from "@/features/translation";

import { ConsentGate } from "../components/ConsentGate";
import { DegradedBanner } from "../components/DegradedBanner";
import { DualLane } from "../components/DualLane";
import { LanguageToggle } from "../components/LanguageToggle";
import { RecordingIndicator } from "../components/RecordingIndicator";
import { createMockLiveDeps } from "../mock-deps";
import type { LiveSessionDeps, TranscriptFeed } from "../ports";
import type { DegradedReason, TranscriptRow } from "../types";
import { useLiveSession } from "../useLiveSession";

const noop = (): void => undefined;

describe("ConsentGate", () => {
  it("keeps accept disabled until both required consents are checked", async () => {
    const onAccept = jest.fn();
    const view = await render(<ConsentGate onAccept={onAccept} />);

    expect(
      view.getByTestId("consent-accept").props.accessibilityState.disabled,
    ).toBe(true);
    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).not.toHaveBeenCalled();

    await fireEvent.press(view.getByTestId("consent-record"));
    expect(
      view.getByTestId("consent-accept").props.accessibilityState.disabled,
    ).toBe(true);

    await fireEvent.press(view.getByTestId("consent-transcribe"));
    expect(
      view.getByTestId("consent-accept").props.accessibilityState.disabled,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).toHaveBeenCalledWith({
      record: true,
      transcribe: true,
      cloudTranslation: false,
      cloudSummary: false,
    });
  });
});

describe("RecordingIndicator", () => {
  it("renders Recording and Paused with mm:ss and stays mounted", async () => {
    const view = await render(
      <RecordingIndicator
        status="recording"
        elapsedMs={65_000}
        onPause={noop}
        onResume={noop}
        onStop={noop}
      />,
    );

    expect(view.getByText("Recording")).toBeTruthy();
    expect(view.getByText("01:05")).toBeTruthy();
    expect(view.getByTestId("recording-indicator")).toBeTruthy();

    await view.rerender(
      <RecordingIndicator
        status="paused"
        elapsedMs={125_000}
        onPause={noop}
        onResume={noop}
        onStop={noop}
      />,
    );

    expect(view.getByText("Paused")).toBeTruthy();
    expect(view.getByText("02:05")).toBeTruthy();
    expect(view.getByTestId("recording-indicator")).toBeTruthy();
    expect(view.getByText("Resume")).toBeTruthy();
  });
});

function LanguageHarness(): JSX.Element {
  const [lang, setLang] = useState<TargetLang>("en");
  return <LanguageToggle value={lang} onChange={setLang} />;
}

describe("LanguageToggle", () => {
  it("switches EN to ES and exposes the selected state", async () => {
    const view = await render(<LanguageHarness />);

    expect(
      view.getByTestId("lang-en").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("lang-es").props.accessibilityState.selected,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("lang-es"));

    expect(
      view.getByTestId("lang-es").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("lang-en").props.accessibilityState.selected,
    ).toBe(false);
  });
});

describe("createMockLiveDeps", () => {
  it("maps en-zh to the Chinese target lane and an EN → ZH label", () => {
    const deps = createMockLiveDeps("en-zh");

    expect(deps.language.get()).toBe("zh");
    expect(deps.asrLabel).toContain("EN → ZH");
  });

  it("keeps zh-es on the Spanish target lane", () => {
    const deps = createMockLiveDeps("zh-es");

    expect(deps.language.get()).toBe("es");
    expect(deps.asrLabel).toContain("ZH → ES");
  });
});

describe("DualLane", () => {
  it("renders rows, the interim testID and lane badges", async () => {
    const rows: TranscriptRow[] = [
      {
        id: "one",
        startMs: 0,
        zh: "矩阵的秩",
        status: "interim",
      },
      {
        id: "two",
        startMs: 4_000,
        zh: "这是定义。",
        translation: "This is a definition.",
        translationLane: "on_device",
        status: "final",
      },
      {
        id: "three",
        startMs: 8_000,
        zh: "请看投影。",
        translation: "Look at the projection.",
        translationLane: "cloud",
        status: "final",
      },
    ];

    const view = await render(<DualLane rows={rows} />);

    expect(view.getByText("矩阵的秩")).toBeTruthy();
    expect(view.getByText("This is a definition.")).toBeTruthy();
    expect(view.getByTestId("row-interim")).toBeTruthy();
    expect(view.getByText("On-device")).toBeTruthy();
    expect(view.getByText("Cloud")).toBeTruthy();
    expect(view.getAllByTestId("lane-badge").length).toBe(2);
  });

  it("shows the listening empty state", async () => {
    const view = await render(<DualLane rows={[]} listening />);
    expect(view.getByText("Listening…")).toBeTruthy();
    expect(view.getByTestId("dual-lane-empty")).toBeTruthy();
  });
});

describe("DegradedBanner", () => {
  it("renders a message for every degraded reason", async () => {
    const reasons: DegradedReason[] = [
      "asr_unavailable",
      "translation_model_missing",
      "cloud_consent_denied",
      "offline",
      "recovered",
      "recorder_error",
    ];

    for (const reason of reasons) {
      const view = await render(
        <DegradedBanner reason={reason} onAction={noop} />,
      );
      const banner = view.getByTestId("degraded-banner");
      expect(banner.props.accessibilityLabel).toEqual(expect.any(String));
      expect(banner.props.accessibilityRole).toBe("alert");
      expect(view.getByTestId("degraded-action")).toBeTruthy();
      await view.unmount();
    }
  });

  it("renders the real detail for a recorder error", async () => {
    const detail =
      "Could not start the WAV recorder at file:///tmp/session.wav: native code 42";
    const view = await render(
      <DegradedBanner reason="recorder_error" detail={detail} onAction={noop} />,
    );

    expect(view.getByTestId("degraded-banner")).toBeTruthy();
    expect(view.getByTestId("degraded-detail")).toBeTruthy();
    expect(view.getByText(detail)).toBeTruthy();
    expect(view.getByTestId("degraded-action")).toBeTruthy();
  });

  it("does not render a detail caption for reasons without one", async () => {
    const view = await render(
      <DegradedBanner reason="offline" detail="should stay hidden" onAction={noop} />,
    );

    expect(view.queryByTestId("degraded-detail")).toBeNull();
  });
});

function controllableTranscript(): {
  readonly feed: TranscriptFeed;
  fail(error: Error): void;
} {
  const errorListeners = new Set<(error: Error) => void>();
  const feed: TranscriptFeed = {
    subscribe() {
      return () => undefined;
    },
    subscribeError(listener) {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
    async start() {
      return undefined;
    },
    async stop() {
      return undefined;
    },
    push() {
      return undefined;
    },
  };

  return {
    feed,
    fail(error) {
      for (const listener of errorListeners) {
        listener(error);
      }
    },
  };
}

describe("useLiveSession ASR errors", () => {
  it("surfaces an ASR runtime error and marks ASR degraded", async () => {
    const { feed, fail } = controllableTranscript();
    const deps: LiveSessionDeps = {
      ...createMockLiveDeps("zh-es"),
      transcript: feed,
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      fail(new Error("Speech recognition failed (network): unreachable"));
    });

    expect(result.current.error).toContain("Transcription:");
    expect(result.current.error).toContain("(network)");
    expect(result.current.error).toContain("Use Chrome/Edge");
    expect(result.current.degraded).toBe("asr_unavailable");
  });

  it("adds the microphone hint for not-allowed", async () => {
    const { feed, fail } = controllableTranscript();
    const deps: LiveSessionDeps = {
      ...createMockLiveDeps("zh-es"),
      transcript: feed,
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      fail(new Error("Speech recognition failed (not-allowed): blocked"));
    });

    expect(result.current.error).toContain(
      "Allow microphone access in the browser site settings.",
    );
    expect(result.current.degraded).toBe("asr_unavailable");
  });
});
