import { beforeEach, describe, expect, it, jest } from "@jest/globals";

import type { TranscriptFeed } from "../ports";
import {
  createPreloadEngine,
  nativeAsrFallbackReason,
  parseAiProvider,
  selectTranslationMode,
  selectWebAsrMode,
  webServerAsrSegmentMs,
  webWhisperOptions,
} from "../default-deps";

const mockAcquireMicStream = jest.fn<() => Promise<unknown>>();
const mockReleaseMicStream = jest.fn<() => void>();
jest.mock("@/features/recorder/mic-stream", () => ({
  acquireMicStream: () => mockAcquireMicStream(),
  releaseMicStream: () => mockReleaseMicStream(),
}));

/** Minimal feed double whose preload/warmup are observable. */
function fakeFeed(
  preload?: TranscriptFeed["preload"],
  warmup?: TranscriptFeed["warmup"],
): TranscriptFeed {
  return {
    subscribe() {
      return () => undefined;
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
    preload,
    warmup,
  };
}

describe("webWhisperOptions", () => {
  it("wires the local model choice onto the vendored model id", () => {
    expect(webWhisperOptions("base")).toEqual({
      modelId: "Xenova/whisper-base",
      segmentMs: 5000,
    });
    expect(webWhisperOptions("small")).toEqual({
      modelId: "Xenova/whisper-small",
      segmentMs: 5000,
    });
  });

  it("honours a custom segment length", () => {
    expect(webWhisperOptions("small", 4_000)).toEqual({
      modelId: "Xenova/whisper-small",
      segmentMs: 4_000,
    });
  });
});

describe("webServerAsrSegmentMs", () => {
  it("uses a 2 s buffer for the realtime model", () => {
    expect(webServerAsrSegmentMs("qwen3-asr-flash-realtime")).toBe(2_000);
  });

  it("keeps the 5 s buffer for the default, legacy and empty models", () => {
    expect(webServerAsrSegmentMs("qwen3-asr-flash")).toBe(5_000);
    expect(webServerAsrSegmentMs("whisper-1")).toBe(5_000);
    expect(webServerAsrSegmentMs("")).toBe(5_000);
  });
});

describe("selectWebAsrMode", () => {
  it("maps local ASR to the in-browser Whisper adapter", () => {
    expect(selectWebAsrMode("local", "openai", undefined)).toBe("whisper");
    expect(selectWebAsrMode("local", "generic", undefined)).toBe("whisper");
  });

  it("maps API ASR to the web server transcription path", () => {
    expect(selectWebAsrMode("api", "openai", undefined)).toBe("server");
    // API transcription is cloud transcription through the companion proxy
    // (Qwen3-ASR by default), and the user's explicit pipeline choice still
    // selects the proxy path.
    expect(selectWebAsrMode("api", "generic", undefined)).toBe("server");
  });

  it("honours an explicit browser, server or whisper env override", () => {
    expect(selectWebAsrMode("api", "openai", "browser")).toBe("browser");
    expect(selectWebAsrMode("local", "openai", "server")).toBe("server");
    expect(selectWebAsrMode("api", "generic", "whisper")).toBe("whisper");
    expect(selectWebAsrMode("local", "generic", "  Browser ")).toBe(
      "browser",
    );
    expect(selectWebAsrMode("api", "openai", "SERVER")).toBe("server");
    expect(selectWebAsrMode("api", "generic", "WHISPER")).toBe("whisper");
  });

  it("ignores an unknown env override and falls back to the mode", () => {
    expect(selectWebAsrMode("local", "openai", "auto")).toBe("whisper");
    expect(selectWebAsrMode("api", "openai", "")).toBe("server");
    expect(selectWebAsrMode("api", "generic", "")).toBe("server");
    expect(selectWebAsrMode("api", "openai", "  ")).toBe("server");
  });
});

describe("selectTranslationMode", () => {
  it("maps API to cloud and local to on-device only", () => {
    expect(selectTranslationMode("api")).toBe("cloud");
    expect(selectTranslationMode("local")).toBe("on_device_only");
  });
});

describe("nativeAsrFallbackReason", () => {
  it("explains the web-only API ASR fallback on native", () => {
    expect(nativeAsrFallbackReason("api")).toContain("web-only");
    expect(nativeAsrFallbackReason("local")).toBeUndefined();
  });
});

describe("parseAiProvider", () => {
  it("accepts generic in any casing and defaults everything else to openai", () => {
    expect(parseAiProvider("generic")).toBe("generic");
    expect(parseAiProvider("  GENERIC ")).toBe("generic");
    expect(parseAiProvider("openai")).toBe("openai");
    expect(parseAiProvider(undefined)).toBe("openai");
    expect(parseAiProvider("")).toBe("openai");
    expect(parseAiProvider("unknown")).toBe("openai");
  });
});

describe("createPreloadEngine", () => {
  beforeEach(() => {
    mockAcquireMicStream.mockReset();
    mockReleaseMicStream.mockClear();
    mockAcquireMicStream.mockResolvedValue({ getTracks: () => [] });
  });

  it("delegates to the feed's preload on web and forwards progress", async () => {
    const preload = jest.fn<
      (onProgress?: (percent: number, file?: string) => void) => Promise<void>
    >(async () => undefined);
    const preloadEngine = createPreloadEngine(fakeFeed(preload), true);

    await preloadEngine();
    expect(preload).toHaveBeenCalledTimes(1);
    expect(preload).toHaveBeenLastCalledWith(undefined);

    const onProgress = (percent: number, file?: string): void => {
      void percent;
      void file;
    };
    await preloadEngine(onProgress);
    expect(preload).toHaveBeenLastCalledWith(onProgress);
  });

  it("on web runs mic → preload → warmup in that exact order", async () => {
    const order: string[] = [];
    mockAcquireMicStream.mockImplementation(async () => {
      order.push("mic");
      return { getTracks: () => [] };
    });
    const preload = jest.fn(async () => {
      order.push("preload");
    });
    const warmup = jest.fn(async () => {
      order.push("warmup");
    });

    await createPreloadEngine(fakeFeed(preload, warmup), true)();

    expect(order).toEqual(["mic", "preload", "warmup"]);
    expect(mockAcquireMicStream).toHaveBeenCalledTimes(1);
  });

  it("ignores a warmup rejection after a successful preload", async () => {
    const preload = jest.fn(async () => undefined);
    const warmup = jest.fn(async () => {
      throw new Error("warmup exploded");
    });

    await expect(
      createPreloadEngine(fakeFeed(preload, warmup), true)(),
    ).resolves.toBeUndefined();
    expect(warmup).toHaveBeenCalledTimes(1);
  });

  it("propagates a preload rejection and skips warmup", async () => {
    const preload = jest.fn(async () => {
      throw new Error("model failed");
    });
    const warmup = jest.fn(async () => undefined);

    await expect(
      createPreloadEngine(fakeFeed(preload, warmup), true)(),
    ).rejects.toThrow("model failed");
    expect(warmup).not.toHaveBeenCalled();
  });

  it("propagates a mic acquisition rejection before touching the engine", async () => {
    mockAcquireMicStream.mockRejectedValue(
      new Error("Microphone recording is not available in this browser."),
    );
    const preload = jest.fn(async () => undefined);
    const warmup = jest.fn(async () => undefined);

    await expect(
      createPreloadEngine(fakeFeed(preload, warmup), true)(),
    ).rejects.toThrow(
      "Microphone recording is not available in this browser.",
    );
    expect(preload).not.toHaveBeenCalled();
    expect(warmup).not.toHaveBeenCalled();
  });

  it("resolves without acquiring the mic or touching the feed on native", async () => {
    const preload = jest.fn(async () => undefined);
    const warmup = jest.fn(async () => undefined);

    await expect(
      createPreloadEngine(fakeFeed(preload, warmup), false)(),
    ).resolves.toBeUndefined();

    expect(mockAcquireMicStream).not.toHaveBeenCalled();
    expect(preload).not.toHaveBeenCalled();
    expect(warmup).not.toHaveBeenCalled();
  });

  it("resolves when the feed has no preload or warmup at all", async () => {
    const preloadEngine = createPreloadEngine(fakeFeed(undefined, undefined), true);
    await expect(preloadEngine()).resolves.toBeUndefined();
    // Even with nothing to prepare, the mic is pre-acquired so the later
    // recorder start is instant.
    expect(mockAcquireMicStream).toHaveBeenCalledTimes(1);
  });
});
