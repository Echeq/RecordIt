import { describe, expect, it, jest } from "@jest/globals";

import type { TranscriptFeed } from "../ports";
import {
  createPreloadEngine,
  parseAiProvider,
  selectWebAsrMode,
  webWhisperOptions,
} from "../default-deps";

/** Minimal feed double whose preload is observable. */
function fakeFeed(preload?: TranscriptFeed["preload"]): TranscriptFeed {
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

describe("selectWebAsrMode", () => {
  it("maps on-device to the in-browser Whisper adapter", () => {
    expect(selectWebAsrMode("on_device", "openai", undefined)).toBe("whisper");
    expect(selectWebAsrMode("on_device", "generic", undefined)).toBe("whisper");
  });

  it("maps cloud with the OpenAI provider to the web server transcription path", () => {
    expect(selectWebAsrMode("cloud", "openai", undefined)).toBe("server");
  });

  it("keeps local Whisper for cloud mode with a generic provider", () => {
    // Generic OpenAI-compatible endpoints (e.g. DeepSeek) have no audio
    // endpoint, so ASR stays on-device while translation goes through the API.
    expect(selectWebAsrMode("cloud", "generic", undefined)).toBe("whisper");
  });

  it("honours an explicit browser, server or whisper env override", () => {
    expect(selectWebAsrMode("cloud", "openai", "browser")).toBe("browser");
    expect(selectWebAsrMode("on_device", "openai", "server")).toBe("server");
    expect(selectWebAsrMode("cloud", "generic", "whisper")).toBe("whisper");
    expect(selectWebAsrMode("on_device", "generic", "  Browser ")).toBe(
      "browser",
    );
    expect(selectWebAsrMode("cloud", "openai", "SERVER")).toBe("server");
    expect(selectWebAsrMode("cloud", "generic", "WHISPER")).toBe("whisper");
  });

  it("ignores an unknown env override and falls back to the mode", () => {
    expect(selectWebAsrMode("on_device", "openai", "auto")).toBe("whisper");
    expect(selectWebAsrMode("cloud", "openai", "")).toBe("server");
    expect(selectWebAsrMode("cloud", "generic", "")).toBe("whisper");
    expect(selectWebAsrMode("cloud", "openai", "  ")).toBe("server");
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

  it("resolves without touching the feed on native", async () => {
    const preload = jest.fn(async () => undefined);
    const preloadEngine = createPreloadEngine(fakeFeed(preload), false);

    await expect(preloadEngine()).resolves.toBeUndefined();
    expect(preload).not.toHaveBeenCalled();
  });

  it("resolves when the feed has no preload at all", async () => {
    const preloadEngine = createPreloadEngine(fakeFeed(undefined), true);
    await expect(preloadEngine()).resolves.toBeUndefined();
  });
});
