import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

import type { RawSegment } from "../types";
import { releaseMicStream } from "../../recorder/mic-stream";
import {
  DEFAULT_TRANSFORMERS_CDN,
  DEFAULT_WEB_WHISPER_MODEL,
  EN_INITIAL_PROMPT,
  FALLBACK_TRANSFORMERS_CDN,
  LOCAL_TRANSFORMERS_URL,
  VENDOR_FILES_MISSING_MESSAGE,
  ZH_SIMPLIFIED_INITIAL_PROMPT,
  appendSegmentBuffer,
  cdnLoadFailureMessage,
  collapseRepeats,
  createWebWhisperAdapter,
  decimateChunk,
  detectWhisperDevice,
  downsampleTo16k,
  onnxWasmConfig,
  preloadWebWhisperPipeline,
  resetWebWhisperPipelineCache,
  segmentRms,
  trimSilenceEdges,
  whisperLanguage,
} from "../web-whisper";

interface FakeTrack {
  stopped: boolean;
  stop(): void;
}

interface FakeStream {
  getTracks(): FakeTrack[];
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  /** Constructor options of the most recently created context. */
  static lastOptions?: { sampleRate?: number };

  sampleRate: number;
  readonly destination = { name: "destination" };
  readonly addModule = jest.fn<() => Promise<void>>(async () => undefined);
  readonly resume = jest.fn<() => Promise<void>>(async () => undefined);
  readonly close = jest.fn<() => Promise<void>>(async () => undefined);
  readonly sourceConnect = jest.fn();
  readonly sourceDisconnect = jest.fn();
  readonly gainConnect = jest.fn();
  readonly gainDisconnect = jest.fn();

  constructor(options?: { sampleRate?: number }) {
    FakeAudioContext.lastOptions = options;
    this.sampleRate = options?.sampleRate ?? 48_000;
    FakeAudioContext.instances.push(this);
  }

  get audioWorklet(): { addModule(url: string): Promise<void> } {
    return { addModule: this.addModule };
  }

  createMediaStreamSource(): {
    connect(node: unknown): void;
    disconnect(): void;
  } {
    return { connect: this.sourceConnect, disconnect: this.sourceDisconnect };
  }

  createGain(): {
    gain: { value: number };
    connect(node: unknown): void;
    disconnect(): void;
  } {
    return {
      gain: { value: 1 },
      connect: this.gainConnect,
      disconnect: this.gainDisconnect,
    };
  }
}

class FakeAudioWorkletNode {
  static instances: FakeAudioWorkletNode[] = [];

  readonly port: {
    onmessage: ((event: { readonly data?: unknown }) => void) | null;
  } = { onmessage: null };
  readonly connect = jest.fn();
  readonly disconnect = jest.fn();

  constructor(_context: unknown, readonly name: string) {
    FakeAudioWorkletNode.instances.push(this);
  }
}

/** Simulates a browser whose AudioContext constructor rejects the rate option. */
class OptionsThrowingAudioContext extends FakeAudioContext {
  constructor(options?: { sampleRate?: number }) {
    if (options !== undefined) {
      throw new Error("sampleRate is not supported.");
    }
    super(options);
  }
}

/** Simulates a browser that accepts but silently ignores the forced rate. */
class FixedRateAudioContext extends FakeAudioContext {
  constructor(_options?: { sampleRate?: number }) {
    super(undefined);
  }
}

class FakeBlob {
  readonly parts: unknown[];
  readonly type: string;

  constructor(parts: unknown[], options?: { type?: string }) {
    this.parts = parts;
    this.type = options?.type ?? "";
  }
}

const fakeUrl = {
  created: [] as string[],
  revoked: [] as string[],
  createObjectURL(blob: unknown): string {
    void blob;
    const url = `blob:fake-${fakeUrl.created.length}`;
    fakeUrl.created.push(url);
    return url;
  },
  revokeObjectURL(url: string): void {
    fakeUrl.revoked.push(url);
  },
};

interface FakeScript {
  type?: string;
  textContent?: string;
  onerror?: (() => void) | null;
}

const fakeDocument = {
  scripts: [] as FakeScript[],
  head: {
    appendChild(node: unknown): unknown {
      fakeDocument.scripts.push(node as FakeScript);
      return node;
    },
  },
  createElement(tag: string): FakeScript {
    if (tag !== "script") {
      throw new Error(`unexpected tag: ${tag}`);
    }
    return { type: undefined, textContent: "", onerror: null };
  },
};

const captured = {
  window: Object.getOwnPropertyDescriptor(globalThis, "window"),
  navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
  document: Object.getOwnPropertyDescriptor(globalThis, "document"),
  transformers: Object.getOwnPropertyDescriptor(globalThis, "transformers"),
  AudioContext: Object.getOwnPropertyDescriptor(globalThis, "AudioContext"),
  AudioWorkletNode: Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioWorkletNode",
  ),
  Blob: Object.getOwnPropertyDescriptor(globalThis, "Blob"),
  URL: Object.getOwnPropertyDescriptor(globalThis, "URL"),
};

function defineGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

function restoreGlobal(
  name: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor !== undefined) {
    Object.defineProperty(globalThis, name, descriptor);
  } else {
    delete (globalThis as unknown as Record<string, unknown>)[name];
  }
}

function fakeTrack(): FakeTrack {
  return {
    stopped: false,
    stop() {
      this.stopped = true;
    },
  };
}

function installWeb(
  options: { secure?: boolean; gpu?: boolean; gpuAdapter?: unknown } = {},
): {
  tracks: FakeTrack[];
} {
  const tracks: FakeTrack[] = [];
  const stream: FakeStream = { getTracks: () => tracks };
  defineGlobal("window", { isSecureContext: options.secure ?? true });
  const gpu =
    options.gpu === undefined
      ? null
      : {
          requestAdapter: async () =>
            options.gpuAdapter !== undefined ? options.gpuAdapter : {},
        };
  defineGlobal("navigator", {
    mediaDevices: {
      async getUserMedia() {
        const track = fakeTrack();
        tracks.push(track);
        return stream;
      },
    },
    ...(gpu === null ? {} : { gpu }),
  });
  defineGlobal("document", fakeDocument);
  defineGlobal("Blob", FakeBlob);
  defineGlobal("URL", fakeUrl);
  defineGlobal("AudioContext", FakeAudioContext);
  defineGlobal("AudioWorkletNode", FakeAudioWorkletNode);
  return { tracks };
}

interface InstalledTransformers {
  created: {
    readonly task: string;
    readonly modelId: string;
    readonly options?: unknown;
  }[];
  transcribed: {
    readonly audio: Float32Array;
    readonly options?: unknown;
  }[];
}

function installTransformers(
  respond: (audio: Float32Array) => unknown = () => ({ text: "你好世界" }),
): InstalledTransformers {
  const created: InstalledTransformers["created"] = [];
  const transcribed: InstalledTransformers["transcribed"] = [];
  const pipeline = jest.fn(
    async (audio: Float32Array, options?: unknown): Promise<unknown> => {
      transcribed.push({ audio, options });
      return respond(audio);
    },
  );
  defineGlobal("transformers", {
    pipeline: jest.fn(
      async (
        task: string,
        modelId: string,
        options?: unknown,
      ): Promise<unknown> => {
        created.push({ task, modelId, options });
        return pipeline;
      },
    ),
  });
  return { created, transcribed };
}

function startOptions(overrides: {
  language?: "zh" | "en";
  onFinal: (segment: RawSegment) => void;
  onError: (error: Error) => void;
}) {
  return {
    sessionId: "session-web-whisper",
    language: overrides.language ?? "zh",
    onPartial: () => undefined,
    onFinal: overrides.onFinal,
    onError: overrides.onError,
  };
}

/** Flushes the adapter's serial inference queue. */
async function drainQueue(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function samplesOf(length: number, value = 0.25): Float32Array {
  const samples = new Float32Array(length);
  samples.fill(value);
  return samples;
}

beforeEach(() => {
  // The adapter acquires the shared mic stream through the module-level
  // cache: release it around every test so stream/track assertions stay
  // exact despite installWeb() sharing one tracks array per test.
  releaseMicStream();
  resetWebWhisperPipelineCache();
  FakeAudioContext.instances = [];
  FakeAudioContext.lastOptions = undefined;
  FakeAudioWorkletNode.instances = [];
  fakeDocument.scripts = [];
  fakeUrl.created = [];
  fakeUrl.revoked = [];
});

afterEach(() => {
  releaseMicStream();
  jest.useRealTimers();
  restoreGlobal("window", captured.window);
  restoreGlobal("navigator", captured.navigator);
  restoreGlobal("document", captured.document);
  restoreGlobal("transformers", captured.transformers);
  restoreGlobal("AudioContext", captured.AudioContext);
  restoreGlobal("AudioWorkletNode", captured.AudioWorkletNode);
  restoreGlobal("Blob", captured.Blob);
  restoreGlobal("URL", captured.URL);
});

describe("downsampleTo16k", () => {
  it("decimates with the index-floor mapping at 48 kHz", () => {
    const samples = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(downsampleTo16k(samples, 48_000)).toEqual(
      new Float32Array([0, 3, 6]),
    );
  });

  it("returns a copy at the target rate and clamps short inputs", () => {
    const samples = new Float32Array([0.5, 0.25]);
    const out = downsampleTo16k(samples, 16_000);
    expect(out).toEqual(samples);
    expect(out).not.toBe(samples);
    expect(downsampleTo16k(new Float32Array(2), 48_000)).toEqual(
      new Float32Array(0),
    );
    expect(downsampleTo16k(new Float32Array(0), 44_100)).toEqual(
      new Float32Array(0),
    );
  });

  it("produces exactly 16 kHz worth of samples for 44.1 kHz input", () => {
    const samples = new Float32Array(44_100);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = index;
    }
    const out = downsampleTo16k(samples, 44_100);
    expect(out.length).toBe(16_000);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(2);
  });
});

describe("decimateChunk", () => {
  it("holds back unconsumed native samples for cross-chunk continuity", () => {
    const first = new Float32Array(48_000);
    for (let index = 0; index < first.length; index += 1) {
      first[index] = index;
    }
    const firstChunk = decimateChunk(first, 48_000);
    expect(firstChunk.out16k.length).toBe(16_000);
    expect(firstChunk.out16k[0]).toBe(0);
    expect(firstChunk.out16k[15_999]).toBe(47_997);
    expect(Array.from(firstChunk.holdSamples)).toEqual([47_998, 47_999]);

    const second = new Float32Array(48_000);
    for (let index = 0; index < second.length; index += 1) {
      second[index] = 48_000 + index;
    }
    const joined = new Float32Array(
      firstChunk.holdSamples.length + second.length,
    );
    joined.set(firstChunk.holdSamples, 0);
    joined.set(second, firstChunk.holdSamples.length);
    const secondChunk = decimateChunk(joined, 48_000);
    expect(secondChunk.out16k[0]).toBe(47_998);
    expect(secondChunk.out16k[1]).toBe(48_001);
    expect(secondChunk.out16k.length).toBe(16_000);
  });

  it("passes through at the target rate and keeps too-short chunks whole", () => {
    const samples = new Float32Array([0.5, 0.75]);
    const passthrough = decimateChunk(samples, 16_000);
    expect(passthrough.out16k).toEqual(samples);
    expect(passthrough.holdSamples).toEqual(new Float32Array(0));

    const short = decimateChunk(new Float32Array(2), 48_000);
    expect(short.out16k).toEqual(new Float32Array(0));
    expect(short.holdSamples.length).toBe(2);
  });
});

describe("appendSegmentBuffer", () => {
  it("splits complete segment-sized buffers and keeps the tail", () => {
    const split = appendSegmentBuffer(null, new Float32Array(35_000), 1000);
    expect(split.full).toHaveLength(2);
    expect(split.full[0]?.length).toBe(16_000);
    expect(split.full[1]?.length).toBe(16_000);
    expect(split.tail.length).toBe(3_000);
  });

  it("continues from the tail on the next append", () => {
    const first = appendSegmentBuffer(null, new Float32Array(35_000), 1000);
    const second = appendSegmentBuffer(
      first.tail,
      new Float32Array(13_000),
      1000,
    );
    expect(second.full).toHaveLength(1);
    expect(second.full[0]?.length).toBe(16_000);
    expect(second.tail.length).toBe(0);
  });
});

describe("whisperLanguage", () => {
  it("defaults to zh and maps en", () => {
    expect(whisperLanguage(undefined)).toBe("zh");
    expect(whisperLanguage("zh")).toBe("zh");
    expect(whisperLanguage("en")).toBe("en");
  });
});

describe("segmentRms", () => {
  it("is 0 for silence and equals the amplitude of a constant signal", () => {
    expect(segmentRms(new Float32Array(0))).toBe(0);
    expect(segmentRms(new Float32Array(16_000))).toBe(0);
    expect(segmentRms(samplesOf(16_000, 0.5))).toBe(0.5);
  });
});

describe("trimSilenceEdges", () => {
  /** 1 s at 16 kHz: silence [0, 4800), loud [4800, 11200), silence [11200, 16000). */
  function edgeSilence(): Float32Array {
    const samples = new Float32Array(16_000);
    for (let index = 4_800; index < 11_200; index += 1) {
      samples[index] = 0.5;
    }
    return samples;
  }

  it("trims silent edges down to the loud region", () => {
    const samples = edgeSilence();
    const trimmed = trimSilenceEdges(samples, 0.002, 0);
    // The first loud 10 ms window starts at sample 4800 and the last one
    // ends at 11200; with no pad only that region survives.
    expect(trimmed.length).toBe(6_400);
    expect(trimmed[0]).toBe(0.5);
    expect(trimmed[6_399]).toBe(0.5);
  });

  it("keeps padMs of context around the loud region", () => {
    const samples = edgeSilence();
    // 120 ms of pad at 16 kHz is 1920 samples per side.
    const trimmed = trimSilenceEdges(samples, 0.002, 120);
    expect(trimmed.length).toBe(6_400 + 2 * 1_920);
    expect(trimmed[0]).toBe(0);
    expect(trimmed[1_919]).toBe(0);
    expect(trimmed[1_920]).toBe(0.5);
    expect(trimmed[trimmed.length - 1]).toBe(0);
  });

  it("keeps interior quiet passages and clamps the pad at the edges", () => {
    // Loud edges with a silent middle: only the edges matter, and the pad
    // cannot reach past the buffer ends, so nothing is trimmed at all.
    const samples = new Float32Array(16_000);
    for (let index = 0; index < 6_000; index += 1) {
      samples[index] = 0.5;
    }
    for (let index = 10_000; index < 16_000; index += 1) {
      samples[index] = 0.5;
    }
    expect(trimSilenceEdges(samples, 0.002, 120).length).toBe(16_000);

    // A buffer with no silent edges stays whole: the pad is clamped.
    const loud = samplesOf(16_000, 0.25);
    expect(trimSilenceEdges(loud, 0.002, 120).length).toBe(16_000);
  });

  it("returns the original when every window is below the threshold", () => {
    const silent = new Float32Array(16_000);
    expect(trimSilenceEdges(silent, 0.002, 120)).toBe(silent);
    expect(trimSilenceEdges(new Float32Array(0)).length).toBe(0);
  });
});

describe("collapseRepeats", () => {
  it("collapses the user's hallucination loop to one occurrence", () => {
    expect(collapseRepeats("咱們 先去 先去 先去 先去 先去 先去")).toBe(
      "咱們 先去",
    );
  });

  it("collapses contiguous character loops", () => {
    expect(collapseRepeats("好好好好好好好好")).toBe("好");
  });

  it("keeps short repetitions and ordinary text", () => {
    expect(collapseRepeats("先去 先去 先去")).toBe("先去 先去 先去");
    expect(collapseRepeats("今天天氣很好")).toBe("今天天氣很好");
    expect(collapseRepeats("")).toBe("");
  });
});

describe("detectWhisperDevice", () => {
  it("prefers webgpu only when the adapter probe resolves an adapter", async () => {
    defineGlobal("navigator", {
      gpu: { requestAdapter: async () => ({ features: new Set() }) },
    });
    await expect(detectWhisperDevice()).resolves.toBe("webgpu");
  });

  it("falls back to wasm when the adapter probe resolves null or throws", async () => {
    defineGlobal("navigator", {
      gpu: { requestAdapter: async () => null },
    });
    await expect(detectWhisperDevice()).resolves.toBe("wasm");

    defineGlobal("navigator", {
      gpu: {
        requestAdapter: async () => {
          throw new Error("Failed to get GPU adapter.");
        },
      },
    });
    await expect(detectWhisperDevice()).resolves.toBe("wasm");
  });

  it("defaults to wasm when the probe is skipped", async () => {
    defineGlobal("navigator", { gpu: {} });
    await expect(detectWhisperDevice()).resolves.toBe("wasm");

    defineGlobal("navigator", {});
    await expect(detectWhisperDevice()).resolves.toBe("wasm");

    defineGlobal("navigator", undefined);
    await expect(detectWhisperDevice()).resolves.toBe("wasm");
  });
});

describe("web whisper adapter capabilities", () => {
  it("advertises on-device final-only transcription and ignores push", () => {
    const adapter = createWebWhisperAdapter();
    expect(adapter.name).toBe("web-whisper");
    expect(adapter.source).toBe("on_device");
    expect(adapter.capabilities()).toMatchObject({
      interim: false,
      continuous: true,
      onDevice: true,
      language: "zh",
      languages: ["zh", "en"],
    });
    expect(
      adapter.push({
        data: new Uint8Array(0),
        startMs: 0,
        sampleRate: 16_000,
        channels: 1,
      }),
    ).toBeUndefined();
  });
});

describe("web whisper adapter", () => {
  it("reports the HTTPS/localhost message outside a secure context", async () => {
    installWeb({ secure: false });
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter();

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain("HTTPS or localhost");
  });

  it("transcribes full buffers with the default model and emits final segments", async () => {
    installWeb();
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        language: "zh",
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    expect(transformers.created).toHaveLength(1);
    expect(transformers.created[0]).toEqual({
      task: "automatic-speech-recognition",
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      options: { dtype: "q8", device: "wasm" },
    });

    const node = FakeAudioWorkletNode.instances[0];
    expect(node?.name).toBe("recordit-pcm-tap");
    const context = FakeAudioContext.instances[0];
    expect(context).toBeDefined();

    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({
      text: "你好世界",
      confidence: 0.85,
      isFinal: true,
      startMs: 0,
      endMs: 5000,
    });
    expect(transformers.transcribed[0]?.audio.length).toBe(80_000);
    expect(transformers.transcribed[0]?.options).toEqual({
      language: "zh",
      task: "transcribe",
      initial_prompt: ZH_SIMPLIFIED_INITIAL_PROMPT,
      return_timestamps: false,
      no_repeat_ngram_size: 3,
      do_sample: false,
    });

    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(finals).toHaveLength(2);
    expect(finals[1]!.startMs).toBeGreaterThanOrEqual(finals[0]!.endMs);
    expect(finals[1]!.endMs).toBeGreaterThan(finals[1]!.startMs);
    expect(errors).toHaveLength(0);
  });

  it("maps the en language and honours a model override", async () => {
    installWeb({ gpu: true });
    const transformers = installTransformers();
    const adapter = createWebWhisperAdapter({
      modelId: "Xenova/whisper-tiny",
      segmentMs: 5000,
    });

    await adapter.start(
      startOptions({
        language: "en",
        onFinal: () => undefined,
        onError: () => undefined,
      }),
    );

    expect(transformers.created[0]?.modelId).toBe("Xenova/whisper-tiny");
    expect(transformers.created[0]?.options).toEqual({
      dtype: "q8",
      device: "webgpu",
    });

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();
    expect(transformers.transcribed[0]?.options).toEqual({
      language: "en",
      task: "transcribe",
      initial_prompt: EN_INITIAL_PROMPT,
      return_timestamps: false,
      no_repeat_ngram_size: 3,
      do_sample: false,
    });
    // English sessions carry the English lecture prompt, never the Chinese one.
    expect(
      (transformers.transcribed[0]?.options as { initial_prompt?: string })
        .initial_prompt,
    ).toBe(EN_INITIAL_PROMPT);
  });

  it("uses EXPO_PUBLIC_WEB_WHISPER_MODEL when set", async () => {
    installWeb();
    const transformers = installTransformers();
    const previous = process.env.EXPO_PUBLIC_WEB_WHISPER_MODEL;
    process.env.EXPO_PUBLIC_WEB_WHISPER_MODEL = "Xenova/whisper-small";
    try {
      const adapter = createWebWhisperAdapter({ segmentMs: 5000 });
      await adapter.start(
        startOptions({
          onFinal: () => undefined,
          onError: () => undefined,
        }),
      );
      expect(transformers.created[0]?.modelId).toBe("Xenova/whisper-small");
    } finally {
      if (previous === undefined) {
        delete process.env.EXPO_PUBLIC_WEB_WHISPER_MODEL;
      } else {
        process.env.EXPO_PUBLIC_WEB_WHISPER_MODEL = previous;
      }
    }
  });

  it("skips empty transcripts and keeps the timestamps monotonic", async () => {
    installWeb();
    const transformers = installTransformers(() => ({ text: "   " }));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 10; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(2);
    expect(finals).toHaveLength(0);
    expect(errors).toHaveLength(0);
  });

  it("turns inference failures into onError events", async () => {
    installWeb();
    installTransformers(() => {
      throw new Error("model exploded");
    });
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(finals).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe("model exploded");
  });

  it("flushes the partial buffer on stop and tears down the audio graph", async () => {
    const installed = installWeb();
    installTransformers(() => ({ text: "尾部" }));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    const context = FakeAudioContext.instances[0];
    node?.port.onmessage?.({ data: samplesOf(16_000) });
    node?.port.onmessage?.({ data: samplesOf(16_000) });

    await adapter.stop();
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ text: "尾部", startMs: 0, endMs: 2000 });
    expect(context?.close).toHaveBeenCalled();
    expect(node?.disconnect).toHaveBeenCalled();
    expect(context?.gainDisconnect).toHaveBeenCalled();
    expect(fakeUrl.revoked).toHaveLength(1);
    // Teardown disconnects the audio graph only: the shared mic stream stays
    // open for the recorder. An explicit release is what stops the tracks.
    expect(installed.tracks).toHaveLength(1);
    expect(installed.tracks[0]?.stopped).toBe(false);
    releaseMicStream();
    // Track stopping is scheduled on the settled acquisition promise.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(installed.tracks[0]?.stopped).toBe(true);

    // Messages after stop are ignored.
    node?.port.onmessage?.({ data: samplesOf(16_000) });
    await drainQueue();
    expect(finals).toHaveLength(1);
  });

  it("drops a partial buffer shorter than 0.5 s on stop", async () => {
    installWeb();
    installTransformers();
    const finals: RawSegment[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: () => undefined,
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    // 6 000 samples at 16 kHz -> 0.375 s of audio (< 0.5 s).
    node?.port.onmessage?.({ data: samplesOf(6_000) });
    await adapter.stop();
    await drainQueue();

    expect(finals).toHaveLength(0);
  });

  it("resolves stop within the race and tears audio down when the queue hangs", async () => {
    jest.useFakeTimers();
    const installed = installWeb();
    // An inference that never resolves: the queue hangs forever.
    let inferenceCalls = 0;
    defineGlobal("transformers", {
      pipeline: async (): Promise<
        (audio: Float32Array) => Promise<unknown>
      > => {
        return async () => {
          inferenceCalls += 1;
          return new Promise(() => undefined);
        };
      },
    });
    const finals: RawSegment[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 1000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: () => undefined,
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    const context = FakeAudioContext.instances[0];
    // One full 1 s segment goes to the queue; its inference hangs.
    node?.port.onmessage?.({ data: samplesOf(16_000) });
    await jest.advanceTimersByTimeAsync(0);
    expect(inferenceCalls).toBe(1);

    const stopping = adapter.stop();
    // Teardown happens immediately, before the queue race settles: the audio
    // graph is gone at once, but the shared mic stream stays open — only an
    // explicit releaseMicStream() stops the track.
    expect(installed.tracks[0]?.stopped).toBe(false);
    expect(context?.close).toHaveBeenCalled();
    expect(node?.disconnect).toHaveBeenCalled();

    const expectation = expect(stopping).resolves.toBeUndefined();
    await jest.advanceTimersByTimeAsync(8_000);
    await expectation;

    // After the timed-out stop the adapter cannot re-open audio: later
    // messages produce no new inference and no new capture tracks.
    node?.port.onmessage?.({ data: samplesOf(16_000) });
    await jest.advanceTimersByTimeAsync(8_000);
    expect(inferenceCalls).toBe(1);
    expect(installed.tracks).toHaveLength(1);
    expect(finals).toHaveLength(0);
  });

  it("skips silent segments and does not transcribe them", async () => {
    installWeb();
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    // One fully silent 5 s segment: buffered, counted, but never transcribed.
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: new Float32Array(16_000) });
    }
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(0);
    expect(finals).toHaveLength(0);
    expect(errors).toHaveLength(0);

    // Segment counting still advances, so the next loud segment keeps its
    // place on the timeline instead of restarting at 0.
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(1);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ startMs: 5000, endMs: 10_000 });
    expect(errors).toHaveLength(0);
  });

  it("honours a custom silenceRms threshold", async () => {
    installWeb();
    const transformers = installTransformers();
    const adapter = createWebWhisperAdapter({
      segmentMs: 5000,
      silenceRms: 0.3,
    });

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: () => undefined,
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    // RMS 0.25: audible, but below the stricter custom threshold.
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000, 0.25) });
    }
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(0);
  });

  it("hands Whisper a silence-trimmed buffer", async () => {
    installWeb();
    const transformers = installTransformers();
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: () => undefined,
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    // One 1 s chunk: leading 0.25 s of silence, then a loud tone. stop()
    // flushes it (>= 0.5 s) through the trimming step.
    const chunk = new Float32Array(16_000);
    for (let index = 4_000; index < 16_000; index += 1) {
      chunk[index] = 0.5;
    }
    node?.port.onmessage?.({ data: chunk });
    await adapter.stop();
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(1);
    const audio = transformers.transcribed[0]!.audio;
    // Loud starts at sample 4000; the default 120 ms pad keeps 1920 samples
    // of context, so the trim starts at 2080 and runs to the end.
    expect(audio.length).toBe(16_000 - 2_080);
    expect(audio[0]).toBe(0);
    expect(audio[1_920]).toBe(0.5);
  });

  it("skips a silent partial buffer when stop flushes it", async () => {
    installWeb();
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: () => undefined,
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    node?.port.onmessage?.({ data: new Float32Array(16_000) });
    node?.port.onmessage?.({ data: new Float32Array(16_000) });
    await adapter.stop();
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(0);
    expect(finals).toHaveLength(0);
  });

  it("collapses repeated hallucination text before emitting the segment", async () => {
    installWeb();
    const transformers = installTransformers(() => ({
      text: "咱們 先去 先去 先去 先去 先去 先去",
    }));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({
      text: "咱們 先去",
      startMs: 0,
      endMs: 5000,
    });
    expect(transformers.transcribed[0]?.options).toMatchObject({
      no_repeat_ngram_size: 3,
    });
  });

  it("retries without the repetition guard but keeps the Chinese prompt", async () => {
    installWeb();
    const transformers = installTransformers();
    // Wrap the installed pipeline so the first call rejects with the exact
    // error older engine builds raise for the repetition guard option.
    defineGlobal("transformers", {
      pipeline: jest.fn(async () => {
        const pipeline = jest.fn(
          async (audio: Float32Array, options?: unknown): Promise<unknown> => {
            transformers.transcribed.push({ audio, options });
            if (transformers.transcribed.length === 1) {
              throw new Error(
                "no_repeat_ngram_size is not supported by this build.",
              );
            }
            return { text: "你好世界" };
          },
        );
        return pipeline;
      }),
    });
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        language: "zh",
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ text: "你好世界" });
    expect(transformers.transcribed).toHaveLength(2);
    // First call: full guard. Second call: guard dropped, prompt and greedy
    // decoding retained.
    expect(transformers.transcribed[0]?.options).toEqual({
      language: "zh",
      task: "transcribe",
      initial_prompt: ZH_SIMPLIFIED_INITIAL_PROMPT,
      return_timestamps: false,
      no_repeat_ngram_size: 3,
      do_sample: false,
    });
    expect(transformers.transcribed[1]?.options).toEqual({
      language: "zh",
      task: "transcribe",
      initial_prompt: ZH_SIMPLIFIED_INITIAL_PROMPT,
      return_timestamps: false,
      do_sample: false,
    });
  });

  it("forces a 16 kHz AudioContext so chunks arrive at the target rate", async () => {
    installWeb();
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    expect(FakeAudioContext.lastOptions).toEqual({ sampleRate: 16_000 });
    expect(FakeAudioContext.instances[0]?.sampleRate).toBe(16_000);

    // At the target rate the worklet PCM passes through untouched: five
    // 1 s chunks make exactly one 5 s segment of 80 000 samples.
    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ startMs: 0, endMs: 5000 });
    expect(transformers.transcribed[0]?.audio.length).toBe(80_000);
  });

  it("falls back to a default-rate context when the forced rate throws", async () => {
    installWeb();
    defineGlobal("AudioContext", OptionsThrowingAudioContext);
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    // The forced-rate constructor threw, so the default-rate context was
    // created instead and the native-rate chunks go through decimation.
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0]?.sampleRate).toBe(48_000);

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(48_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ startMs: 0, endMs: 5000 });
    expect(transformers.transcribed[0]?.audio.length).toBe(80_000);
  });

  it("falls back to a default-rate context when the forced rate is ignored", async () => {
    installWeb();
    defineGlobal("AudioContext", FixedRateAudioContext);
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    // The mis-rated context is closed and replaced by a default-rate one.
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(FakeAudioContext.instances[0]?.sampleRate).toBe(48_000);
    expect(FakeAudioContext.instances[0]?.close).toHaveBeenCalled();
    expect(FakeAudioContext.instances[1]?.sampleRate).toBe(48_000);

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(48_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ startMs: 0, endMs: 5000 });
    expect(transformers.transcribed[0]?.audio.length).toBe(80_000);
  });

  it("times out with the list of tried URLs when the engine never loads", async () => {
    jest.useFakeTimers();
    installWeb();
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ loadTimeoutMs: 80 });

    const started = adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );
    await jest.advanceTimersByTimeAsync(1_000);
    await started;

    // Candidates in order: same-origin /vendor, then the pinned public CDNs.
    expect(fakeDocument.scripts).toHaveLength(3);
    expect(fakeDocument.scripts[0]?.type).toBe("module");
    expect(fakeDocument.scripts[0]?.textContent).toContain(
      LOCAL_TRANSFORMERS_URL,
    );
    expect(fakeDocument.scripts[1]?.textContent).toContain(
      DEFAULT_TRANSFORMERS_CDN,
    );
    expect(fakeDocument.scripts[2]?.textContent).toContain(
      FALLBACK_TRANSFORMERS_CDN,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe(
      cdnLoadFailureMessage([
        LOCAL_TRANSFORMERS_URL,
        DEFAULT_TRANSFORMERS_CDN,
        FALLBACK_TRANSFORMERS_CDN,
      ]),
    );
    expect(errors[0]!.message).toContain("Tried: ");
    expect(errors[0]!.message.endsWith("Check your connection.")).toBe(true);
  });

  it("puts the EXPO_PUBLIC_TRANSFORMERS_CDN override first", async () => {
    jest.useFakeTimers();
    installWeb();
    const previous = process.env.EXPO_PUBLIC_TRANSFORMERS_CDN;
    process.env.EXPO_PUBLIC_TRANSFORMERS_CDN =
      "https://mirror.example.test/transformers.min.js";
    try {
      const errors: Error[] = [];
      const adapter = createWebWhisperAdapter({ loadTimeoutMs: 80 });

      const started = adapter.start(
        startOptions({
          onFinal: () => undefined,
          onError: (error) => errors.push(error),
        }),
      );
      await jest.advanceTimersByTimeAsync(1_000);
      await started;

      expect(fakeDocument.scripts.length).toBeGreaterThanOrEqual(2);
      expect(fakeDocument.scripts[0]?.textContent).toContain(
        "https://mirror.example.test/transformers.min.js",
      );
      expect(fakeDocument.scripts[1]?.textContent).toContain(
        LOCAL_TRANSFORMERS_URL,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]!.message).toContain(
        "https://mirror.example.test/transformers.min.js",
      );
    } finally {
      if (previous === undefined) {
        delete process.env.EXPO_PUBLIC_TRANSFORMERS_CDN;
      } else {
        process.env.EXPO_PUBLIC_TRANSFORMERS_CDN = previous;
      }
    }
  });

  it("collects every failed URL via onerror and lists them in the final error", async () => {
    jest.useRealTimers();
    installWeb();
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ loadTimeoutMs: 5_000 });

    const started = adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    // Each candidate's module script fails; onerror moves on to the next one.
    for (let index = 0; index < 3; index += 1) {
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }
      expect(fakeDocument.scripts.length).toBe(index + 1);
      fakeDocument.scripts[index]?.onerror?.();
    }
    for (let tick = 0; tick < 10; tick += 1) {
      await Promise.resolve();
    }
    await started;

    expect(fakeDocument.scripts).toHaveLength(3);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe(
      cdnLoadFailureMessage([
        LOCAL_TRANSFORMERS_URL,
        DEFAULT_TRANSFORMERS_CDN,
        FALLBACK_TRANSFORMERS_CDN,
      ]),
    );
  });

  it("configures the vendored local model paths after the engine loads", async () => {
    installWeb();
    const env: Record<string, unknown> = {
      allowLocalModels: false,
      localModelPath: "",
      allowRemoteModels: true,
      backends: { onnx: { wasm: { wasmPaths: "https://cdn.example/" } } },
    };
    const created: unknown[] = [];
    defineGlobal("transformers", {
      env,
      pipeline: jest.fn(async () => {
        created.push(true);
        return async () => ({ text: "你好" });
      }),
    });
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: () => undefined,
      }),
    );

    expect(env.allowLocalModels).toBe(true);
    expect(env.localModelPath).toBe("/vendor/models/");
    expect(env.allowRemoteModels).toBe(false);
    const wasm = (
      env.backends as { onnx: { wasm: Record<string, unknown> } }
    ).onnx.wasm;
    expect(wasm.wasmPaths).toBe("/vendor/dist/");
    // Proxy mode keeps loading + inference off the main thread; Jest runs
    // without cross-origin isolation, so the thread pool is pinned to 1.
    expect(wasm.proxy).toBe(true);
    expect(wasm.numThreads).toBe(1);
    expect(created).toHaveLength(1);
  });

  it("keeps proxy mode on and raises threads only under cross-origin isolation", () => {
    expect(onnxWasmConfig(false)).toEqual({ proxy: true, numThreads: 1 });
    expect(onnxWasmConfig(true)).toEqual({ proxy: true, numThreads: 4 });
  });

  it("reads crossOriginIsolated from the page when configuring ONNX", async () => {
    installWeb();
    const previous = Object.getOwnPropertyDescriptor(
      globalThis,
      "crossOriginIsolated",
    );
    defineGlobal("crossOriginIsolated", true);
    try {
      const env: Record<string, unknown> = {
        backends: { onnx: { wasm: {} } },
      };
      defineGlobal("transformers", {
        env,
        pipeline: jest.fn(async () => async () => ({ text: "你好" })),
      });
      const adapter = createWebWhisperAdapter();

      await adapter.start(
        startOptions({
          onFinal: () => undefined,
          onError: () => undefined,
        }),
      );

      const wasm = (
        env.backends as {
          onnx: { wasm: { proxy: boolean; numThreads: number } };
        }
      ).onnx.wasm;
      expect(wasm.proxy).toBe(true);
      expect(wasm.numThreads).toBe(4);
    } finally {
      if (previous === undefined) {
        delete (globalThis as unknown as Record<string, unknown>)
          .crossOriginIsolated;
      } else {
        Object.defineProperty(globalThis, "crossOriginIsolated", previous);
      }
    }
  });

  it("fails fast with the tried-URL message when there is no document", async () => {
    defineGlobal("window", { isSecureContext: true });
    defineGlobal("navigator", {
      mediaDevices: {
        async getUserMedia() {
          const stream: FakeStream = { getTracks: () => [] };
          return stream;
        },
      },
    });
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter();

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain("Could not load the local Whisper engine. Tried: ");
    expect(errors[0]!.message).toContain(LOCAL_TRANSFORMERS_URL);
    expect(errors[0]!.message.endsWith("Check your connection.")).toBe(true);
  });

  it("falls back from webgpu to wasm when the GPU adapter fails", async () => {
    installWeb({ gpu: true });
    const created: {
      readonly task: string;
      readonly modelId: string;
      readonly options?: unknown;
    }[] = [];
    const transcribed: { readonly audio: Float32Array }[] = [];
    const pipeline = jest.fn(
      async (audio: Float32Array, options?: unknown): Promise<unknown> => {
        void options;
        transcribed.push({ audio });
        return { text: "回退成功" };
      },
    );
    defineGlobal("transformers", {
      pipeline: jest.fn(
        async (
          task: string,
          modelId: string,
          options?: unknown,
        ): Promise<unknown> => {
          created.push({ task, modelId, options });
          const device = (options as { device?: string } | undefined)?.device;
          if (device === "webgpu") {
            throw new Error(
              "[webgpu] Error: Failed to get GPU adapter.",
            );
          }
          return pipeline;
        },
      ),
    });
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        language: "zh",
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    // First attempt pinned webgpu, the retry pinned wasm. The retry asks for
    // a fresh engine module; in Jest the URL import is unavailable, so it
    // falls back to the already-loaded module and still succeeds on wasm.
    expect(created).toHaveLength(2);
    expect(created[0]?.options).toEqual({ dtype: "q8", device: "webgpu" });
    expect(created[1]?.options).toEqual({ dtype: "q8", device: "wasm" });

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ text: "回退成功", isFinal: true });
    expect(transcribed).toHaveLength(1);
  });

  it("goes straight to wasm when the adapter probe resolves null", async () => {
    installWeb({ gpu: true, gpuAdapter: null });
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        language: "zh",
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    // The probe found no adapter, so no webgpu attempt is ever made.
    expect(transformers.created).toHaveLength(1);
    expect(transformers.created[0]?.options).toEqual({
      dtype: "q8",
      device: "wasm",
    });

    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ text: "你好世界" });
  });

  it("surfaces pipeline failures with their original message", async () => {
    installWeb();
    defineGlobal("transformers", {
      pipeline: jest.fn(async () => {
        throw new Error("boom");
      }),
    });
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter();

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe("boom");
  });

  it("reports missing vendor model files separately from load failures", async () => {
    installWeb();
    defineGlobal("transformers", {
      pipeline: jest.fn(async () => {
        throw new Error("Failed to fetch /vendor/models/Xenova/whisper-base: 404");
      }),
    });
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter();

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message.startsWith(VENDOR_FILES_MISSING_MESSAGE)).toBe(
      true,
    );
    expect(errors[0]!.message).toContain("whisper-base: 404");
  });
});

describe("web whisper pause/resume", () => {
  it("drops the partial buffer on pause and resumes with a clean segment", async () => {
    installWeb();
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    // One complete segment…
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ startMs: 0, endMs: 5000 });

    // …then a partial 2 s buffer that must be dropped by pause().
    for (let index = 0; index < 2; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    adapter.pause!();
    // Chunks arriving while paused are ignored.
    for (let index = 0; index < 3; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(1);
    expect(finals).toHaveLength(1);
    expect(errors).toHaveLength(0);

    adapter.resume!();
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(2);
    // No exact-timestamp assertion: the resume timeline skip depends on the
    // real clock. It must simply stay monotonic after the pause.
    expect(finals[1]!.startMs).toBeGreaterThanOrEqual(finals[0]!.endMs);
    expect(finals[1]!.endMs).toBeGreaterThan(finals[1]!.startMs);
    expect(transformers.transcribed).toHaveLength(2);
  });

  it("still emits a segment whose inference was queued before the pause", async () => {
    installWeb();
    installTransformers();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    // The full buffer is enqueued, but the inference has not run yet.
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    adapter.pause!();
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);

    await adapter.stop();
  });

  it("ignores every chunk pushed while paused", async () => {
    installWeb();
    const transformers = installTransformers();
    const finals: RawSegment[] = [];
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: () => undefined,
      }),
    );

    const node = FakeAudioWorkletNode.instances[0];
    adapter.pause!();
    for (let index = 0; index < 10; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(0);
    expect(finals).toHaveLength(0);

    adapter.resume!();
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(transformers.transcribed).toHaveLength(1);
    expect(finals).toHaveLength(1);
    expect(finals[0]!.startMs).toBeGreaterThanOrEqual(5000);
  });

  it("does not resume an adapter that never started", async () => {
    installWeb();
    installTransformers();
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    expect(() => adapter.resume!()).not.toThrow();
    expect(() => adapter.pause!()).not.toThrow();
  });
});

describe("web whisper pipeline preload", () => {
  it("creates the pipeline once across preloads and start, and start still transcribes", async () => {
    installWeb();
    const transformers = installTransformers();

    await preloadWebWhisperPipeline({
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      device: "wasm",
    });
    await preloadWebWhisperPipeline({
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      device: "wasm",
    });

    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebWhisperAdapter({
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      device: "wasm",
      segmentMs: 5000,
    });
    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    // Two preloads + one start share a single cached creation.
    expect(transformers.created).toHaveLength(1);
    expect(transformers.created[0]).toEqual({
      task: "automatic-speech-recognition",
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      options: { dtype: "q8", device: "wasm" },
    });

    const node = FakeAudioWorkletNode.instances[0];
    expect(node?.name).toBe("recordit-pcm-tap");
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({
      text: "你好世界",
      confidence: 0.85,
      isFinal: true,
      startMs: 0,
      endMs: 5000,
    });
    // No second pipeline creation happened during transcription either.
    expect(transformers.created).toHaveLength(1);

    await adapter.stop();
  });

  it("forwards model download progress through the creation callback", async () => {
    installWeb();
    const created: { options?: { progress_callback?: unknown } }[] = [];
    const updates: { percent: number; file?: string }[] = [];
    defineGlobal("transformers", {
      pipeline: jest.fn(
        async (
          _task: string,
          _modelId: string,
          options?: { progress_callback?: (data: unknown) => void },
        ): Promise<unknown> => {
          created.push({ options });
          // The loader reports the same file twice with rising progress.
          options?.progress_callback?.({
            status: "progress",
            file: "model.onnx",
            progress: 40,
          });
          options?.progress_callback?.({
            status: "progress",
            file: "model.onnx",
            progress: 100,
          });
          return async () => ({ text: "你好世界" });
        },
      ),
    });

    await preloadWebWhisperPipeline({
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      device: "wasm",
      onProgress: (percent, file) => updates.push({ percent, file }),
    });

    expect(created).toHaveLength(1);
    expect(created[0]?.options?.progress_callback).toBeDefined();
    expect(updates).toEqual([
      { percent: 40, file: "model.onnx" },
      { percent: 100, file: "model.onnx" },
    ]);
  });

  it("evicts a failed creation so a retry can attempt a fresh load", async () => {
    installWeb();
    let attempts = 0;
    defineGlobal("transformers", {
      pipeline: jest.fn(async (): Promise<unknown> => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("transient load failure");
        }
        return async () => ({ text: "你好世界" });
      }),
    });

    await expect(
      preloadWebWhisperPipeline({
        modelId: DEFAULT_WEB_WHISPER_MODEL,
        device: "wasm",
      }),
    ).rejects.toThrow("transient load failure");

    await expect(
      preloadWebWhisperPipeline({
        modelId: DEFAULT_WEB_WHISPER_MODEL,
        device: "wasm",
      }),
    ).resolves.toBeDefined();
    expect(attempts).toBe(2);
  });

  it("warmup() runs exactly one silent inference through the cached pipeline", async () => {
    installWeb();
    const transformers = installTransformers();
    const adapter = createWebWhisperAdapter({
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      device: "wasm",
    });

    await adapter.warmup?.();

    // The pipeline was created once and primed with one 16 000-sample
    // silence buffer through the serial queue; no mic was touched.
    expect(transformers.created).toHaveLength(1);
    expect(transformers.transcribed).toHaveLength(1);
    expect(transformers.transcribed[0]?.audio).toEqual(new Float32Array(16_000));

    // A second warmup reuses the same pipeline (no new creation) and feeds
    // one more silence inference through the queue.
    await adapter.warmup?.();
    expect(transformers.created).toHaveLength(1);
    expect(transformers.transcribed).toHaveLength(2);
  });

  it("warmup() shares the preloaded pipeline instead of recreating it", async () => {
    installWeb();
    const transformers = installTransformers();

    await preloadWebWhisperPipeline({
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      device: "wasm",
    });
    const adapter = createWebWhisperAdapter({
      modelId: DEFAULT_WEB_WHISPER_MODEL,
      device: "wasm",
    });
    await adapter.warmup?.();

    expect(transformers.created).toHaveLength(1);
    expect(transformers.transcribed).toHaveLength(1);
  });

  it("warmup() swallows pipeline creation failures", async () => {
    installWeb();
    defineGlobal("transformers", {
      pipeline: jest.fn(async () => {
        throw new Error("engine exploded");
      }),
    });
    const adapter = createWebWhisperAdapter();

    await expect(adapter.warmup?.()).resolves.toBeUndefined();
  });

  it("warmup() swallows a throwing inference and leaves the queue usable", async () => {
    installWeb();
    // Only the warm inference throws; later (real) inference succeeds.
    let inferenceCalls = 0;
    installTransformers(() => {
      inferenceCalls += 1;
      if (inferenceCalls === 1) {
        throw new Error("inference exploded");
      }
      return { text: "你好世界" };
    });
    const adapter = createWebWhisperAdapter({ segmentMs: 5000 });

    await expect(adapter.warmup?.()).resolves.toBeUndefined();

    // The queue still drains after the failed warm inference: a start +
    // segment cycle transcribes normally.
    const finals: RawSegment[] = [];
    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: () => undefined,
      }),
    );
    const node = FakeAudioWorkletNode.instances[0];
    for (let index = 0; index < 5; index += 1) {
      node?.port.onmessage?.({ data: samplesOf(16_000) });
    }
    await drainQueue();
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({ text: "你好世界" });
    await adapter.stop();
  });
});
