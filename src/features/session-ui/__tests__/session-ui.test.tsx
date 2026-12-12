import { describe, expect, it, jest } from "@jest/globals";
import {
  act,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react-native";
import { useState, type JSX } from "react";

import type { LecturePackV2 } from "@/domain/lecturepack-v2";
import type { Segment } from "@/domain/types";
import type { RawSegment } from "@/features/asr";
import type { RecorderStatus } from "@/features/recorder";
import { StudyPackPipelineError } from "@/features/study-pack";
import type { TargetLang } from "@/features/translation";

import { ConsentGate } from "../components/ConsentGate";
import { DegradedBanner } from "../components/DegradedBanner";
import { DualLane } from "../components/DualLane";
import { LanguageToggle } from "../components/LanguageToggle";
import { RecordingIndicator } from "../components/RecordingIndicator";
import { createMockLiveDeps } from "../mock-deps";
import type {
  LiveSessionDeps,
  RecorderLike,
  SegmentStoreLike,
  StudyPackGenerateResult,
  StudyPackPort,
  TranscriptFeed,
  TranslatorLike,
} from "../ports";
import { formatTranscriptionError } from "../transcription-error";
import type {
  DegradedReason,
  LiveSessionController,
  TranscriptRow,
} from "../types";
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
      cloudTranscription: false,
      cloudTranslation: false,
      cloudSummary: false,
    });
  });

  it("hides the cloud-transcription checkbox when API ASR is not selected", async () => {
    const view = await render(<ConsentGate onAccept={jest.fn()} />);

    expect(view.queryByTestId("consent-cloud-transcription")).toBeNull();
    expect(view.queryByTestId("consent-cloud-transcription-note")).toBeNull();
  });

  it("requires cloud-transcription consent only when the ASR pipeline is API", async () => {
    const onAccept = jest.fn();
    const view = await render(
      <ConsentGate onAccept={onAccept} cloudTranscription />,
    );

    expect(view.getByTestId("consent-cloud-transcription")).toBeTruthy();
    expect(
      view.getByTestId("consent-cloud-transcription-note"),
    ).toBeTruthy();

    await fireEvent.press(view.getByTestId("consent-record"));
    await fireEvent.press(view.getByTestId("consent-transcribe"));
    // Record + transcribe are not enough: cloud transcription is required.
    expect(
      view.getByTestId("consent-accept").props.accessibilityState.disabled,
    ).toBe(true);

    await fireEvent.press(view.getByTestId("consent-cloud-transcription"));
    expect(
      view.getByTestId("consent-accept").props.accessibilityState.disabled,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).toHaveBeenCalledWith({
      record: true,
      transcribe: true,
      cloudTranscription: true,
      cloudTranslation: false,
      cloudSummary: false,
    });
  });

  it("starts cloud translation checked when cloud is configured", async () => {
    const onAccept = jest.fn();
    const view = await render(
      <ConsentGate onAccept={onAccept} cloudConfigured />,
    );

    await fireEvent.press(view.getByTestId("consent-record"));
    await fireEvent.press(view.getByTestId("consent-transcribe"));
    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).toHaveBeenCalledWith({
      record: true,
      transcribe: true,
      cloudTranscription: false,
      cloudTranslation: true,
      cloudSummary: false,
    });
  });

  it("starts cloud translation checked when API translation is selected even if the proxy is not configured", async () => {
    const onAccept = jest.fn();
    const view = await render(
      <ConsentGate
        onAccept={onAccept}
        cloudTranslationDefault
        cloudConfigured={false}
      />,
    );

    await fireEvent.press(view.getByTestId("consent-record"));
    await fireEvent.press(view.getByTestId("consent-transcribe"));
    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).toHaveBeenCalledWith({
      record: true,
      transcribe: true,
      cloudTranscription: false,
      cloudTranslation: true,
      // The study-pack box follows the API pipeline default as well.
      cloudSummary: true,
    });
  });

  it("starts the cloud study-pack summary unchecked when API translation is not selected", async () => {
    const onAccept = jest.fn();
    const view = await render(
      <ConsentGate onAccept={onAccept} cloudTranslationDefault={false} />,
    );

    expect(
      view.getByTestId("consent-cloud-summary").props.accessibilityState.checked,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("consent-record"));
    await fireEvent.press(view.getByTestId("consent-transcribe"));
    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).toHaveBeenCalledWith({
      record: true,
      transcribe: true,
      cloudTranscription: false,
      cloudTranslation: false,
      cloudSummary: false,
    });
  });

  it("lets the learner untick the cloud study-pack summary before accepting", async () => {
    const onAccept = jest.fn();
    const view = await render(
      <ConsentGate onAccept={onAccept} cloudTranslationDefault />,
    );

    expect(
      view.getByTestId("consent-cloud-summary").props.accessibilityState.checked,
    ).toBe(true);
    await fireEvent.press(view.getByTestId("consent-cloud-summary"));
    expect(
      view.getByTestId("consent-cloud-summary").props.accessibilityState.checked,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("consent-record"));
    await fireEvent.press(view.getByTestId("consent-transcribe"));
    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).toHaveBeenCalledWith({
      record: true,
      transcribe: true,
      cloudTranscription: false,
      cloudTranslation: true,
      cloudSummary: false,
    });
  });

  it("says the cloud study-pack summary is on only when the API pipeline is selected", async () => {
    const localView = await render(
      <ConsentGate onAccept={jest.fn()} cloudTranslationDefault={false} />,
    );
    expect(
      localView.queryByText(/It is on because the API pipeline is selected/),
    ).toBeNull();

    const apiView = await render(
      <ConsentGate onAccept={jest.fn()} cloudTranslationDefault />,
    );
    expect(
      apiView.getByText(/It is on because the API pipeline is selected/),
    ).toBeTruthy();
  });

  it("an explicit initial selection overrides the cloudConfigured default", async () => {    const onAccept = jest.fn();
    const view = await render(
      <ConsentGate
        onAccept={onAccept}
        cloudConfigured
        initial={{ cloudTranslation: false }}
      />,
    );

    await fireEvent.press(view.getByTestId("consent-record"));
    await fireEvent.press(view.getByTestId("consent-transcribe"));
    await fireEvent.press(view.getByTestId("consent-accept"));
    expect(onAccept).toHaveBeenCalledWith({
      record: true,
      transcribe: true,
      cloudTranscription: false,
      cloudTranslation: false,
      cloudSummary: false,
    });
  });
});

describe("useLiveSession consent scopes", () => {
  it("grants the transcription_cloud scope when cloud transcription is selected", async () => {
    const base = createMockLiveDeps("zh-es");
    const grant = jest.fn(
      async (_input: { readonly scopes: readonly string[] }) => undefined,
    );
    const startRecorder = jest.fn(async () => true);
    const deps: LiveSessionDeps = {
      ...base,
      consent: { grant },
      recorder: { ...base.recorder, start: startRecorder },
      transcript: {
        ...base.transcript,
        start: async () => undefined,
      },
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      await result.current.actions.arm({
        record: true,
        transcribe: true,
        cloudTranscription: true,
        cloudTranslation: true,
        cloudSummary: true,
      });
    });

    expect(grant).toHaveBeenCalledTimes(1);
    expect(grant).toHaveBeenCalledWith(
      expect.objectContaining({
        granted: true,
        scopes: [
          "asr",
          "transcription_cloud",
          "translation_cloud",
          "summary_cloud",
        ],
      }),
    );
    expect(startRecorder).toHaveBeenCalledTimes(1);
  });

  it("blocks the start when the API ASR pipeline has no cloud-transcription consent", async () => {
    const base = createMockLiveDeps("zh-es");
    const grant = jest.fn(
      async (_input: { readonly scopes: readonly string[] }) => undefined,
    );
    const startRecorder = jest.fn(async () => true);
    const deps: LiveSessionDeps = {
      ...base,
      cloudTranscription: true,
      consent: { grant },
      recorder: { ...base.recorder, start: startRecorder },
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      await result.current.actions.arm({
        record: true,
        transcribe: true,
        cloudTranscription: false,
        cloudTranslation: false,
        cloudSummary: false,
      });
    });

    expect(grant).not.toHaveBeenCalled();
    expect(startRecorder).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Cloud transcription consent is required for the selected transcription pipeline.",
    );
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
      {
        id: "four",
        startMs: 12_000,
        zh: "翻译失败了。",
        status: "error",
      },
    ];

    const view = await render(<DualLane rows={rows} />);

    expect(view.getByText("矩阵的秩")).toBeTruthy();
    expect(view.getByText("This is a definition.")).toBeTruthy();
    expect(view.getByTestId("row-interim")).toBeTruthy();
    expect(view.getByText("On-device")).toBeTruthy();
    expect(view.getByText("Cloud")).toBeTruthy();
    expect(view.getAllByTestId("lane-badge").length).toBe(2);
    expect(
      view.getByText("Translation failed — see the message above."),
    ).toBeTruthy();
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

  it("asks for an AI key when the ASR detail reports a missing key", async () => {
    const detail =
      "Transcription: Server transcription requires an API key. Set it in the proxy settings.";
    const view = await render(
      <DegradedBanner reason="asr_unavailable" detail={detail} onAction={noop} />,
    );

    expect(view.getByText("AI key required")).toBeTruthy();
    expect(
      view.getByText(
        "Add an API key in RecordIt Settings or switch to Browser speech.",
      ),
    ).toBeTruthy();
    expect(view.getByTestId("degraded-detail")).toBeTruthy();
    expect(view.getByText(detail)).toBeTruthy();
    expect(view.getByTestId("degraded-action")).toBeTruthy();
  });

  it("explains an unreachable browser speech service", async () => {
    const detail =
      "Transcription: Speech recognition failed (network): the browser's speech service is unreachable.";
    const view = await render(
      <DegradedBanner reason="asr_unavailable" detail={detail} onAction={noop} />,
    );

    expect(view.getByText("Browser speech unavailable")).toBeTruthy();
    expect(
      view.getByText(
        "Chromium cannot reach its speech service. Switch to Cloud AI with an API key, or use the native build.",
      ),
    ).toBeTruthy();
  });

  it("treats service-not-allowed as an unreachable browser speech service", async () => {
    const detail =
      "Transcription: Speech recognition failed (service-not-allowed): no service.";
    const view = await render(
      <DegradedBanner reason="asr_unavailable" detail={detail} onAction={noop} />,
    );

    expect(view.getByText("Browser speech unavailable")).toBeTruthy();
  });

  it("falls back to the generic transcription copy without a known detail", async () => {
    const view = await render(
      <DegradedBanner
        reason="asr_unavailable"
        detail="Transcription: something odd happened"
        onAction={noop}
      />,
    );

    expect(view.getByText("Transcription unavailable")).toBeTruthy();
    expect(
      view.getByText("Check microphone permissions or open RecordIt Settings."),
    ).toBeTruthy();
  });
});

describe("formatTranscriptionError", () => {
  it("does not duplicate an existing Transcription: prefix", () => {
    const formatted = formatTranscriptionError(
      new Error(
        "Transcription: Server transcription requires an API key. Set it in the proxy settings.",
      ),
    );

    expect(formatted.match(/Transcription:/g)).toHaveLength(1);
    expect(formatted).toBe(
      "Transcription: Server transcription requires an API key. Set it in the proxy settings.",
    );
  });

  it("prefixes a bare message exactly once", () => {
    expect(formatTranscriptionError(new Error("boom"))).toBe(
      "Transcription: boom",
    );
  });

  it("appends the hint once when the message already has the prefix", () => {
    const formatted = formatTranscriptionError(
      new Error("Transcription: network request failed"),
    );

    expect(formatted.match(/Transcription:/g)).toHaveLength(1);
    expect(formatted.match(/Use Chrome\/Edge/g)).toHaveLength(1);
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

function manualTranscript(): {
  readonly feed: TranscriptFeed;
  emit(segment: RawSegment): void;
} {
  const listeners = new Set<(segment: RawSegment) => void>();
  const feed: TranscriptFeed = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeError() {
      return () => undefined;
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
    emit(segment) {
      for (const listener of listeners) {
        listener(segment);
      }
    },
  };
}

describe("useLiveSession translation errors", () => {
  it("exposes the provider error and clears it on a later success", async () => {
    const { feed, emit } = manualTranscript();
    const providerMessage =
      "The translation provider returned HTTP 401: failed to authenticate API key";
    const errorListeners = new Set<(message: string | null) => void>();
    let fail = true;
    const translator: TranslatorLike = {
      async translateSegment(segment, lang) {
        if (fail) {
          for (const listener of errorListeners) {
            listener(providerMessage);
          }
          throw new Error(providerMessage);
        }
        for (const listener of errorListeners) {
          listener(null);
        }
        return {
          segmentId: segment.id,
          lang,
          text: "hello",
          lane: "cloud",
          confidence: 1,
          createdAt: 1,
        };
      },
      getStatus: () => (fail ? "error" : "cloud"),
      subscribe: () => () => undefined,
      getLastError: () => (fail ? providerMessage : null),
      subscribeError(listener) {
        errorListeners.add(listener);
        return () => {
          errorListeners.delete(listener);
        };
      },
    };
    const deps: LiveSessionDeps = {
      ...createMockLiveDeps("zh-es"),
      transcript: feed,
      translator,
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      emit({
        startMs: 0,
        endMs: 1_000,
        text: "第一句",
        confidence: 0.9,
        isFinal: true,
      });
    });

    await waitFor(() => {
      expect(result.current.translationError).toBe(
        `Translation failed: ${providerMessage}`,
      );
    });
    expect(result.current.rows[0]?.status).toBe("error");

    fail = false;
    await act(async () => {
      emit({
        startMs: 1_000,
        endMs: 2_000,
        text: "第二句",
        confidence: 0.9,
        isFinal: true,
      });
    });

    await waitFor(() => {
      expect(result.current.translationError).toBeUndefined();
    });
  });

  it("clears the transient consent-denied banner after a later success", async () => {
    const { feed, emit } = manualTranscript();
    let fail = true;
    const translator: TranslatorLike = {
      async translateSegment(segment, lang) {
        if (fail) {
          throw new Error("cloud consent not granted");
        }
        return {
          segmentId: segment.id,
          lang,
          text: "hello",
          lane: "cloud",
          confidence: 1,
          createdAt: 1,
        };
      },
      getStatus: () => (fail ? "blocked_consent" : "cloud"),
      subscribe: () => () => undefined,
      getLastError: () => (fail ? "cloud consent not granted" : null),
    };
    const deps: LiveSessionDeps = {
      ...createMockLiveDeps("zh-es"),
      transcript: feed,
      translator,
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      emit({
        startMs: 0,
        endMs: 1_000,
        text: "第一句",
        confidence: 0.9,
        isFinal: true,
      });
    });

    await waitFor(() => {
      expect(result.current.degraded).toBe("cloud_consent_denied");
    });
    expect(result.current.translationError).toBe(
      "Translation failed: cloud consent not granted",
    );

    fail = false;
    await act(async () => {
      emit({
        startMs: 1_000,
        endMs: 2_000,
        text: "第二句",
        confidence: 0.9,
        isFinal: true,
      });
    });

    await waitFor(() => {
      expect(result.current.rows[1]?.translation).toBe("hello");
    });
    expect(result.current.degraded).toBeUndefined();
    expect(result.current.translationError).toBeUndefined();
  });
});

describe("useLiveSession stop reliability", () => {
  it("stops the recorder after the transcript even when transcript.stop rejects", async () => {
    const base = createMockLiveDeps("zh-es");
    const order: string[] = [];
    const deps: LiveSessionDeps = {
      ...base,
      transcript: {
        ...base.transcript,
        stop: async () => {
          order.push("transcript");
          throw new Error("ASR already dead");
        },
      },
      recorder: {
        ...base.recorder,
        stop: async () => {
          order.push("recorder");
        },
        forceStop: async () => {
          order.push("forceStop");
        },
      },
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      await result.current.actions.stop();
    });

    // Order is fixed: ASR first, then the recorder, then the forced final
    // state — and the rejecting transcript stop does not skip the recorder.
    expect(order).toEqual(["transcript", "recorder", "forceStop"]);
  });

  it("forces the session out of stopping when the recorder stop hangs", async () => {
    const base = createMockLiveDeps("zh-es");
    const forced: string[] = [];
    const deps: LiveSessionDeps = {
      ...base,
      transcript: {
        ...base.transcript,
        stop: async () => undefined,
      },
      recorder: {
        ...base.recorder,
        stop: () => new Promise<void>(() => undefined),
        forceStop: async () => {
          forced.push("forced");
        },
      },
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    jest.useFakeTimers();
    try {
      await act(async () => {
        const stopping = result.current.actions.stop();
        // Burn the transcription budget (idle here) then the recorder budget.
        await jest.advanceTimersByTimeAsync(8_000);
        await jest.advanceTimersByTimeAsync(5_000);
        await stopping;
      });
    } finally {
      jest.useRealTimers();
    }

    // The hung recorder stop must not stop the hook from reaching the
    // force-stop path: stop() resolves and the session leaves "stopping".
    expect(forced).toEqual(["forced"]);
  });

  it("releases the shared mic after the stop settles", async () => {
    const base = createMockLiveDeps("zh-es");
    const releaseMic = jest.fn<() => void>();
    const deps: LiveSessionDeps = { ...base, releaseMic };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      await result.current.actions.stop();
    });

    expect(releaseMic).toHaveBeenCalledTimes(1);
  });

  it("releases the shared mic after deleting the session", async () => {
    const base = createMockLiveDeps("zh-es");
    const releaseMic = jest.fn<() => void>();
    const deps: LiveSessionDeps = { ...base, releaseMic };
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      await result.current.actions.deleteSession();
    });

    expect(releaseMic).toHaveBeenCalledTimes(1);
  });

  it("flags the stop as pending until the recorder has stopped", async () => {
    const base = createMockLiveDeps("zh-es");
    const drain = deferred<void>();
    const deps: LiveSessionDeps = {
      ...base,
      studyPack: undefined,
      transcript: { ...base.transcript, stop: () => drain.promise },
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    let stopping: Promise<void> = Promise.resolve();
    await act(async () => {
      stopping = result.current.actions.stop();
    });

    // The transcript stop is still pending, yet Stop already shows.
    expect(result.current.stopPending).toBe(true);

    await act(async () => {
      drain.resolve();
      await stopping;
    });

    expect(result.current.stopPending).toBe(false);
  });

  it("ignores a second Stop while the first one is still draining", async () => {
    const base = createMockLiveDeps("zh-es");
    const drain = deferred<void>();
    const transcriptStop = jest.fn(() => drain.promise);
    const recorderStop = jest.fn(async () => undefined);
    const deps: LiveSessionDeps = {
      ...base,
      studyPack: undefined,
      transcript: { ...base.transcript, stop: transcriptStop },
      recorder: { ...base.recorder, stop: recorderStop },
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    let stopping: Promise<void> = Promise.resolve();
    await act(async () => {
      stopping = result.current.actions.stop();
    });

    await act(async () => {
      await result.current.actions.stop();
    });

    // The second Stop returned at once and started no second teardown.
    expect(transcriptStop).toHaveBeenCalledTimes(1);
    expect(recorderStop).not.toHaveBeenCalled();

    await act(async () => {
      drain.resolve();
      await stopping;
    });

    expect(transcriptStop).toHaveBeenCalledTimes(1);
    expect(recorderStop).toHaveBeenCalledTimes(1);
    expect(result.current.stopPending).toBe(false);
  });
});

describe("useLiveSession start reliability", () => {
  it("bounds a wedged recorder start with a timeout, a force-stop and a retry hint", async () => {
    const base = createMockLiveDeps("zh-es");
    const forced: string[] = [];
    const deps: LiveSessionDeps = {
      ...base,
      recorder: {
        ...base.recorder,
        // A `port.startRecording` that hangs forever on a slow device.
        start: () => new Promise<boolean>(() => undefined),
        forceStop: async () => {
          forced.push("forced");
        },
      },
    };
    const { result } = await renderHook(() => useLiveSession(deps));

    jest.useFakeTimers();
    try {
      await act(async () => {
        const starting = result.current.actions.start();
        // Burn the entire recorder-start budget; the deferred start never
        // resolves, so only the timeout can settle the await.
        await jest.advanceTimersByTimeAsync(10_000);
        await starting;
      });
    } finally {
      jest.useRealTimers();
    }

    // The wedged start must be torn down and the UI must leave "Starting…"
    // with a retryable error instead of hanging forever.
    expect(forced).toEqual(["forced"]);
    expect(result.current.error).toContain(
      "Recording start timed out on this device.",
    );
    expect(result.current.error).toContain(
      "Try again, or use Cloud AI in Settings if your device is low-end.",
    );
    expect(result.current.degraded).toBe("recorder_error");
    expect(result.current.transcriptionLoading).toBe(false);
  });
});

/** Pack body placeholder: the hook only reads the generator of a result. */
const PACK_STUB = {} as unknown as LecturePackV2;

const NO_TRANSCRIPT_MESSAGE =
  "No transcript was captured, so there is nothing to turn into a study pack.";

/** A promise the test settles by hand. */
function deferred<T>(): {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} {
  let resolve: (value: T) => void = noop;
  let reject: (error: unknown) => void = noop;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("study pack", () => {
  /** Study-pack port double; each test decides what `generate` returns. */
  function studyPackDouble(): {
    readonly port: StudyPackPort;
    readonly generate: jest.Mock<StudyPackPort["generate"]>;
    readonly discard: jest.Mock<StudyPackPort["discard"]>;
  } {
    const generate = jest.fn<StudyPackPort["generate"]>();
    const discard = jest.fn<StudyPackPort["discard"]>();
    return { port: { generate, discard }, generate, discard };
  }

  /** Recorder double that reports `initial` until it is started or stopped. */
  function recorderIn(initial: RecorderStatus): RecorderLike {
    let status = initial;
    return {
      getState: () => ({ status, elapsedMs: 0 }),
      subscribe() {
        return () => undefined;
      },
      start: async () => {
        status = "recording";
        return true;
      },
      pause: async () => undefined,
      resume: async () => undefined,
      stop: async () => {
        status = "stopped";
      },
      deleteSession: async () => undefined,
    };
  }

  /**
   * Dependencies for a session that is already recording, built without the
   * mock study-pack port so every test supplies its own.
   */
  function recordingDeps(overrides: Partial<LiveSessionDeps>): LiveSessionDeps {
    return {
      ...createMockLiveDeps("zh-es"),
      sessionId: "session-pack",
      recorder: recorderIn("recording"),
      transcript: manualTranscript().feed,
      studyPack: undefined,
      ...overrides,
    };
  }

  /** Mounts the hook for `deps` and stops the session. */
  async function stopSession(
    deps: LiveSessionDeps,
  ): Promise<{ readonly current: LiveSessionController }> {
    const { result } = await renderHook(() => useLiveSession(deps));
    await act(async () => {
      await result.current.actions.stop();
    });
    return result;
  }

  it("writes a finalized segment through the segment store", async () => {
    const upsertSegment = jest.fn<SegmentStoreLike["upsertSegment"]>(
      async (segment) => segment,
    );
    const { feed, emit } = manualTranscript();
    const deps = recordingDeps({
      transcript: feed,
      segmentStore: { upsertSegment },
    });
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      emit({
        startMs: 0,
        endMs: 1_000,
        text: "第一句",
        confidence: 0.9,
        isFinal: false,
      });
      emit({
        startMs: 0,
        endMs: 1_000,
        text: "第一句",
        confidence: 0.9,
        isFinal: true,
      });
    });

    // Only the finalized row is persisted, under the hook's session id.
    expect(result.current.sessionId).toBe("session-pack");
    expect(upsertSegment).toHaveBeenCalledTimes(1);
    expect(upsertSegment).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "session-pack",
        zh: "第一句",
        isFinal: true,
      }),
    );
  });

  it("keeps delivering transcript rows when a segment write is rejected", async () => {
    const upsertSegment = jest.fn<SegmentStoreLike["upsertSegment"]>(
      async () => {
        throw new Error("disk full");
      },
    );
    const { feed, emit } = manualTranscript();
    const deps = recordingDeps({
      transcript: feed,
      segmentStore: { upsertSegment },
    });
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      emit({
        startMs: 0,
        endMs: 1_000,
        text: "第一句",
        confidence: 0.9,
        isFinal: true,
      });
      emit({
        startMs: 1_000,
        endMs: 2_000,
        text: "第二句",
        confidence: 0.9,
        isFinal: true,
      });
    });

    expect(upsertSegment).toHaveBeenCalledTimes(2);
    expect(result.current.rows.map((row) => row.zh)).toEqual([
      "第一句",
      "第二句",
    ]);
  });

  it("generates the pack once after a stop from the recording state", async () => {
    const { port, generate } = studyPackDouble();
    const run = deferred<StudyPackGenerateResult>();
    generate.mockReturnValue(run.promise);
    const result = await stopSession(recordingDeps({ studyPack: port }));

    // Stop already returned while the pack is still being generated.
    await waitFor(() => {
      expect(result.current.packStatus).toBe("generating");
      expect(generate).toHaveBeenCalledTimes(1);
    });
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "session-pack" }),
    );
    expect(result.current.packGenerator).toBeUndefined();

    await act(async () => {
      run.resolve({ pack: PACK_STUB, generator: "local_extractive" });
    });

    expect(result.current.packStatus).toBe("ready");
    expect(result.current.packGenerator).toBe("local_extractive");
    expect(result.current.packError).toBeUndefined();
  });

  it("does not generate a pack when the recorder was not running", async () => {
    const { port, generate } = studyPackDouble();
    const result = await stopSession(
      recordingDeps({ studyPack: port, recorder: recorderIn("stopped") }),
    );

    expect(result.current.packStatus).toBe("idle");
    expect(generate).not.toHaveBeenCalled();
  });

  it("reports an unavailable pack when the dependency set has no study-pack port", async () => {
    const result = await stopSession(recordingDeps({}));

    // Without a port there is no `generate` that could be called.
    expect(result.current.packStatus).toBe("unavailable");

    await act(async () => {
      await result.current.actions.generatePack();
    });
    expect(result.current.packStatus).toBe("unavailable");
  });

  it("retries once when the transcript was still settling, then succeeds", async () => {
    const { port, generate } = studyPackDouble();
    generate
      .mockRejectedValueOnce(
        new StudyPackPipelineError("no_segments", "No finalized transcript."),
      )
      .mockResolvedValueOnce({ pack: PACK_STUB, generator: "local_extractive" });
    const result = await stopSession(recordingDeps({ studyPack: port }));

    await waitFor(
      () => {
        expect(result.current.packStatus).toBe("ready");
      },
      { timeout: 3_000 },
    );
    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.current.packError).toBeUndefined();
    expect(result.current.packGenerator).toBe("local_extractive");
  });

  it("explains a failed pack when the session has no transcript", async () => {
    const { port, generate } = studyPackDouble();
    generate.mockRejectedValue(
      new StudyPackPipelineError("no_segments", "No finalized transcript."),
    );
    const result = await stopSession(recordingDeps({ studyPack: port }));

    await waitFor(
      () => {
        expect(result.current.packStatus).toBe("failed");
      },
      { timeout: 3_000 },
    );
    // One retry happened before the transcript was declared missing.
    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.current.packError).toBe(NO_TRANSCRIPT_MESSAGE);
    expect(result.current.packError).not.toContain("No finalized transcript.");
    expect(result.current.packGenerator).toBeUndefined();
  });

  it("labels every other pack failure", async () => {
    const { port, generate } = studyPackDouble();
    generate.mockRejectedValue(
      new StudyPackPipelineError(
        "provider_http_error",
        "The provider returned HTTP 500",
      ),
    );
    const result = await stopSession(recordingDeps({ studyPack: port }));

    await waitFor(() => {
      expect(result.current.packStatus).toBe("failed");
    });
    // Other error codes are reported immediately, without a retry.
    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.current.packError).toMatch(/^Study pack failed: /);
  });

  it("retries generation through actions.generatePack", async () => {
    const { port, generate } = studyPackDouble();
    const first = deferred<StudyPackGenerateResult>();
    const second = deferred<StudyPackGenerateResult>();
    generate
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const result = await stopSession(recordingDeps({ studyPack: port }));
    await waitFor(() => {
      expect(generate).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      first.reject(
        new StudyPackPipelineError(
          "provider_http_error",
          "The provider returned HTTP 500",
        ),
      );
    });
    await waitFor(() => {
      expect(result.current.packStatus).toBe("failed");
    });

    await act(async () => {
      // Not awaited: the retry only settles once `second` resolves below.
      void result.current.actions.generatePack();
    });
    await waitFor(() => {
      expect(generate).toHaveBeenCalledTimes(2);
      expect(result.current.packStatus).toBe("generating");
    });
    expect(result.current.packError).toBeUndefined();

    await act(async () => {
      second.resolve({ pack: PACK_STUB, generator: "cloud" });
    });
    expect(result.current.packStatus).toBe("ready");
    expect(result.current.packGenerator).toBe("cloud");
  });

  it("waits for in-flight segment writes before generating the pack", async () => {
    const { port, generate } = studyPackDouble();
    const run = deferred<StudyPackGenerateResult>();
    generate.mockReturnValue(run.promise);
    const write = deferred<Segment>();
    const upsertSegment = jest.fn<SegmentStoreLike["upsertSegment"]>(
      () => write.promise,
    );
    const { feed, emit } = manualTranscript();
    const deps = recordingDeps({
      studyPack: port,
      transcript: feed,
      segmentStore: { upsertSegment },
    });
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      emit({
        startMs: 0,
        endMs: 1_000,
        text: "第一句",
        confidence: 0.9,
        isFinal: true,
      });
    });
    await act(async () => {
      await result.current.actions.stop();
    });

    // The write is still pending, so the job must not have started.
    expect(result.current.packStatus).toBe("generating");
    expect(generate).not.toHaveBeenCalled();

    const segment: Segment = {
      id: "seg-0-1000",
      sessionId: "session-pack",
      index: 0,
      startMs: 0,
      endMs: 1_000,
      zh: "第一句",
      confidence: 0.9,
      source: "on_device",
      isFinal: true,
    };
    await act(async () => {
      write.resolve(segment);
    });
    await waitFor(() => {
      expect(generate).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      run.resolve({ pack: PACK_STUB, generator: "local_extractive" });
    });
    expect(result.current.packStatus).toBe("ready");
  });

  it("starts a new session from an idle pack and ignores the previous run's late result", async () => {
    const { port, generate } = studyPackDouble();
    const run = deferred<StudyPackGenerateResult>();
    generate.mockReturnValue(run.promise);
    const result = await stopSession(recordingDeps({ studyPack: port }));
    await waitFor(() => {
      expect(generate).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      await result.current.actions.start();
    });
    expect(result.current.packStatus).toBe("idle");

    await act(async () => {
      run.resolve({ pack: PACK_STUB, generator: "local_extractive" });
    });
    expect(result.current.packStatus).toBe("idle");
    expect(result.current.packGenerator).toBeUndefined();
  });

  it("discards the session's pack when the session is deleted", async () => {
    const { port, discard } = studyPackDouble();
    const deps = recordingDeps({ studyPack: port });
    const { result } = await renderHook(() => useLiveSession(deps));

    await act(async () => {
      await result.current.actions.deleteSession();
    });

    expect(discard).toHaveBeenCalledTimes(1);
    expect(discard).toHaveBeenCalledWith("session-pack");
  });

  it("tells the port that the late pack run of a deleted session is no longer current", async () => {
    const { port, generate, discard } = studyPackDouble();
    const run = deferred<StudyPackGenerateResult>();
    let isCurrent: (() => boolean) | undefined;
    generate.mockImplementation((input) => {
      isCurrent = input.isCurrent;
      return run.promise;
    });
    const result = await stopSession(recordingDeps({ studyPack: port }));
    await waitFor(() => {
      expect(generate).toHaveBeenCalledTimes(1);
    });
    expect(result.current.packStatus).toBe("generating");
    // While the session exists, the run may register its pack.
    expect(isCurrent).toBeDefined();
    expect(isCurrent?.()).toBe(true);

    await act(async () => {
      await result.current.actions.deleteSession();
    });

    expect(result.current.packStatus).toBe("idle");
    expect(result.current.packGenerator).toBeUndefined();
    // The deletion discards the session's pack right away, and nothing else
    // does.
    expect(discard).toHaveBeenCalledTimes(1);
    expect(discard).toHaveBeenCalledWith("session-pack");

    // The port is told that the run it is still finishing no longer belongs
    // to the screen, so it must not register the pack.
    expect(isCurrent?.()).toBe(false);

    await act(async () => {
      run.resolve({ pack: PACK_STUB, generator: "local_extractive" });
    });

    // The deleted session's pack state stays reset, and the hook leaves the
    // registry alone: the port skipped the registration, so there is no
    // late pack left to discard.
    expect(result.current.packStatus).toBe("idle");
    expect(result.current.packGenerator).toBeUndefined();
    expect(discard).toHaveBeenCalledTimes(1);
  });

  it("keeps the pack of a recording made after the session was deleted", async () => {
    const { port, generate, discard } = studyPackDouble();
    const run = deferred<StudyPackGenerateResult>();
    let isCurrent: (() => boolean) | undefined;
    generate.mockImplementation((input) => {
      isCurrent = input.isCurrent;
      return run.promise;
    });
    const { result } = await renderHook(() =>
      useLiveSession(recordingDeps({ studyPack: port })),
    );

    // Deleted while no generation is running.
    await act(async () => {
      await result.current.actions.deleteSession();
    });

    // A new recording under the same session id generates its own pack.
    await act(async () => {
      await result.current.actions.start();
    });
    await act(async () => {
      await result.current.actions.stop();
    });
    await waitFor(() => {
      expect(generate).toHaveBeenCalledTimes(1);
    });

    // The earlier deletion does not carry over: the new recording's run is
    // current, so the port registers its pack.
    expect(isCurrent).toBeDefined();
    expect(isCurrent?.()).toBe(true);

    await act(async () => {
      run.resolve({ pack: PACK_STUB, generator: "local_extractive" });
    });

    expect(result.current.packStatus).toBe("ready");
    // Only the deletion's own discard: the new pack stays registered.
    expect(discard).toHaveBeenCalledTimes(1);
    expect(discard).toHaveBeenLastCalledWith("session-pack");
  });

  it("returns an idle pack snapshot while the dependencies are still loading", async () => {
    const { result } = await renderHook(() => useLiveSession(null));

    expect(result.current.sessionId).toBe("");
    expect(result.current.packStatus).toBe("idle");
  });
});
