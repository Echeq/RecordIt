import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

import {
  floatToPcm16,
  PCM_SAMPLE_RATE,
  pcm16Rms,
  resampleLinear,
  startPcmCapture,
} from "../pcm-capture";

interface WorkletMessage {
  readonly data?: unknown;
}

class FakeNode {
  readonly connectedTo: unknown[] = [];
  disconnectCalls = 0;

  connect(target: unknown): void {
    this.connectedTo.push(target);
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }
}

class FakeGain extends FakeNode {
  gain = { value: 1 };
}

class FakeWorkletNode extends FakeNode {
  readonly port: {
    onmessage: ((event: WorkletMessage) => void) | null;
  } = { onmessage: null };

  constructor(readonly context: FakeAudioContext) {
    super();
    context.workletNodes.push(this);
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static defaultSampleRate = 48000;
  /** Whether `new AudioContext({ sampleRate })` honours the request. */
  static honorsSampleRate = true;
  /** Error `addModule` rejects with, or null when loading succeeds. */
  static moduleError: Error | null = null;

  readonly sampleRate: number;
  readonly destination: unknown = {};
  readonly moduleUrls: string[] = [];
  readonly workletNodes: FakeWorkletNode[] = [];
  readonly gains: FakeGain[] = [];
  readonly sourceStreams: unknown[] = [];
  closeCalls = 0;
  resumeCalls = 0;
  readonly audioWorklet = {
    addModule: async (url: string): Promise<void> => {
      if (FakeAudioContext.moduleError !== null) {
        throw FakeAudioContext.moduleError;
      }
      this.moduleUrls.push(url);
    },
  };

  constructor(options?: { readonly sampleRate?: number }) {
    FakeAudioContext.instances.push(this);
    const requested = options?.sampleRate;
    this.sampleRate =
      requested !== undefined && FakeAudioContext.honorsSampleRate
        ? requested
        : FakeAudioContext.defaultSampleRate;
  }

  createMediaStreamSource(stream: unknown): FakeNode {
    this.sourceStreams.push(stream);
    return new FakeNode();
  }

  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1;
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
  }
}

class FakeBlob {
  constructor(
    readonly parts: unknown[],
    readonly options?: { readonly type?: string },
  ) {}
}

const urlDouble = {
  created: [] as unknown[],
  revoked: [] as string[],
  createObjectURL(blob: unknown): string {
    urlDouble.created.push(blob);
    return "blob:pcm-worklet";
  },
  revokeObjectURL(url: string): void {
    urlDouble.revoked.push(url);
  },
};

const captured = {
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

function deleteGlobal(name: string): void {
  delete (globalThis as unknown as Record<string, unknown>)[name];
}

function restoreGlobal(
  name: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor !== undefined) {
    Object.defineProperty(globalThis, name, descriptor);
  } else {
    deleteGlobal(name);
  }
}

/** The worklet node of the most recently created context. */
function lastWorklet(): FakeWorkletNode {
  const node = FakeAudioContext.instances.at(-1)?.workletNodes.at(-1);
  if (node === undefined) {
    throw new Error("no worklet node was created");
  }
  return node;
}

/** Delivers one render block the way the processor posts it. */
function post(samples: Float32Array): void {
  lastWorklet().port.onmessage?.({ data: samples });
}

describe("floatToPcm16", () => {
  it("encodes every sample as a little-endian 16-bit value", () => {
    const bytes = floatToPcm16(
      new Float32Array([0, 0.25, 0.5, -1, 1]),
    );

    expect(Array.from(bytes)).toEqual([
      0x00, 0x00, 0x00, 0x20, 0x00, 0x40, 0x00, 0x80, 0xff, 0x7f,
    ]);
  });

  it("rounds to the nearest value and clamps out-of-range samples", () => {
    // 0.00005 * 32768 = 1.6384, which rounds to 2.
    const bytes = floatToPcm16(new Float32Array([0.00005, 2, -3]));

    expect(Array.from(bytes)).toEqual([0x02, 0x00, 0xff, 0x7f, 0x00, 0x80]);
  });

  it("turns non-finite samples into silence", () => {
    const bytes = floatToPcm16(
      new Float32Array([
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]),
    );

    expect(Array.from(bytes)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("returns no bytes for no samples", () => {
    expect(floatToPcm16(new Float32Array(0))).toEqual(new Uint8Array(0));
  });
});

describe("pcm16Rms", () => {
  it("returns 0 for silence and for an empty buffer", () => {
    expect(pcm16Rms(new Uint8Array(0))).toBe(0);
    expect(pcm16Rms(floatToPcm16(new Float32Array(1600)))).toBe(0);
  });

  it("measures a constant signal at its amplitude", () => {
    expect(pcm16Rms(floatToPcm16(new Float32Array(1600).fill(0.5)))).toBeCloseTo(
      0.5,
      5,
    );
    expect(pcm16Rms(floatToPcm16(new Float32Array(1600).fill(-1)))).toBeCloseTo(
      1,
      4,
    );
  });

  it("returns the square root of the mean square of the samples", () => {
    // Full scale alternating with silence: a mean square of 0.5.
    const samples = new Float32Array(1600);
    for (let index = 0; index < samples.length; index += 2) {
      samples[index] = 1;
    }

    expect(pcm16Rms(floatToPcm16(samples))).toBeCloseTo(Math.sqrt(0.5), 3);
  });

  it("reads only the bytes of the view it is given", () => {
    const combined = new Uint8Array(64);
    combined.set(floatToPcm16(new Float32Array(16).fill(0.5)), 0);

    // Bytes 40 to 56 lie in the silent part of the buffer.
    expect(pcm16Rms(combined.subarray(40, 56))).toBe(0);
    expect(pcm16Rms(combined.subarray(0, 32))).toBeCloseTo(0.5, 5);
  });

  it("ignores a trailing byte that does not form a whole sample", () => {
    const oneSample = floatToPcm16(new Float32Array([0.5]));

    expect(pcm16Rms(new Uint8Array([...oneSample, 0xff]))).toBeCloseTo(0.5, 5);
  });

  it("keeps speech-level audio above the adapter's silence gate", () => {
    expect(pcm16Rms(floatToPcm16(new Float32Array(1600).fill(0.001)))).toBeLessThan(
      0.002,
    );
    expect(pcm16Rms(floatToPcm16(new Float32Array(1600).fill(0.01)))).toBeGreaterThanOrEqual(
      0.002,
    );
  });
});

describe("resampleLinear", () => {
  it("returns the samples unchanged for equal rates", () => {
    const samples = new Float32Array([0, 0.5, 1]);

    expect(resampleLinear(samples, PCM_SAMPLE_RATE, PCM_SAMPLE_RATE)).toBe(
      samples,
    );
  });

  it("takes every second sample when halving the rate", () => {
    const output = resampleLinear(
      new Float32Array([0, 0.5, 1, 0.5, 0]),
      32000,
      16000,
    );

    expect(Array.from(output)).toEqual([0, 1]);
  });

  it("interpolates between neighbours when doubling the rate", () => {
    const output = resampleLinear(new Float32Array([0, 1]), 8000, 16000);

    expect(Array.from(output)).toEqual([0, 0.5]);
  });

  it("interpolates at fractional positions for non-integer ratios", () => {
    const output = resampleLinear(
      new Float32Array([0, 0.25, 0.5, 0.75, 1]),
      3000,
      2000,
    );

    expect(Array.from(output)).toEqual([0, 0.375, 0.75]);
  });

  it("returns an empty array for fewer than two samples or invalid rates", () => {
    const empty = new Float32Array(0);

    expect(resampleLinear(empty, 48000, 16000)).toEqual(empty);
    expect(resampleLinear(new Float32Array([0.5]), 48000, 16000)).toEqual(empty);
    expect(resampleLinear(new Float32Array([0, 1]), 0, 16000)).toEqual(empty);
    expect(resampleLinear(new Float32Array([0, 1]), 48000, Number.NaN)).toEqual(
      empty,
    );
  });
});

describe("startPcmCapture", () => {
  beforeEach(() => {
    FakeAudioContext.instances = [];
    FakeAudioContext.defaultSampleRate = 48000;
    FakeAudioContext.honorsSampleRate = true;
    FakeAudioContext.moduleError = null;
    urlDouble.created.length = 0;
    urlDouble.revoked.length = 0;
    defineGlobal("AudioContext", FakeAudioContext);
    defineGlobal("AudioWorkletNode", FakeWorkletNode);
    defineGlobal("Blob", FakeBlob);
    defineGlobal("URL", urlDouble);
  });

  afterEach(() => {
    restoreGlobal("AudioContext", captured.AudioContext);
    restoreGlobal("AudioWorkletNode", captured.AudioWorkletNode);
    restoreGlobal("Blob", captured.Blob);
    restoreGlobal("URL", captured.URL);
  });

  it("loads the worklet from a Blob URL and forwards captured samples as PCM", async () => {
    const chunks: Uint8Array[] = [];
    await startPcmCapture({
      stream: { id: "shared-mic" },
      onChunk: (pcm) => chunks.push(pcm),
    });

    const context = FakeAudioContext.instances[0]!;
    expect(context.sampleRate).toBe(PCM_SAMPLE_RATE);
    expect(context.moduleUrls).toEqual(["blob:pcm-worklet"]);
    expect(context.sourceStreams).toEqual([{ id: "shared-mic" }]);
    expect(context.resumeCalls).toBe(1);
    expect(urlDouble.created).toHaveLength(1);

    const block = new Float32Array(150).fill(0.5);
    post(block);

    expect(chunks).toEqual([floatToPcm16(block)]);
  });

  it("hands the PCM over in pieces of at most chunkBytes", async () => {
    const sizes: number[] = [];
    await startPcmCapture({
      stream: {},
      chunkBytes: 256,
      onChunk: (pcm) => sizes.push(pcm.length),
    });

    // 300 samples are 600 bytes: two full pieces and the remaining 88 bytes.
    post(new Float32Array(300).fill(0.25));

    expect(sizes).toEqual([256, 256, 88]);
  });

  it("keeps every piece a whole number of samples for an odd chunkBytes", async () => {
    const sizes: number[] = [];
    await startPcmCapture({
      stream: {},
      chunkBytes: 255,
      onChunk: (pcm) => sizes.push(pcm.length),
    });

    post(new Float32Array(300).fill(0.25));

    expect(sizes).toEqual([254, 254, 92]);
  });

  it("ignores messages that do not carry Float32 samples", async () => {
    const sizes: number[] = [];
    await startPcmCapture({ stream: {}, onChunk: (pcm) => sizes.push(pcm.length) });

    const port = lastWorklet().port;
    port.onmessage?.({ data: new Int16Array(4) });
    port.onmessage?.({});

    expect(sizes).toEqual([]);
  });

  it("stop() disconnects the graph, closes the context and stops forwarding", async () => {
    const sizes: number[] = [];
    const capture = await startPcmCapture({
      stream: {},
      onChunk: (pcm) => sizes.push(pcm.length),
    });
    const context = FakeAudioContext.instances[0]!;
    const worklet = lastWorklet();
    const gain = context.gains[0]!;

    // The microphone is never played back: the graph only reaches the
    // destination through a zero-gain node.
    expect(gain.gain.value).toBe(0);
    expect(worklet.connectedTo).toEqual([gain]);
    expect(gain.connectedTo).toEqual([context.destination]);

    capture.stop();
    capture.stop();

    expect(worklet.disconnectCalls).toBe(1);
    expect(gain.disconnectCalls).toBe(1);
    expect(context.closeCalls).toBe(1);
    expect(urlDouble.revoked).toEqual(["blob:pcm-worklet"]);

    post(new Float32Array(10));
    expect(sizes).toEqual([]);
  });

  it("never stops the tracks of the stream it captures", async () => {
    const stop = jest.fn<() => void>();
    const capture = await startPcmCapture({
      stream: { getTracks: () => [{ stop }] },
      onChunk: () => undefined,
    });

    capture.stop();

    expect(stop).not.toHaveBeenCalled();
  });

  it("falls back to the default rate and resamples to 16 kHz without drift", async () => {
    FakeAudioContext.honorsSampleRate = false;
    const chunks: Uint8Array[] = [];
    await startPcmCapture({
      stream: {},
      onChunk: (pcm) => chunks.push(pcm),
    });

    // The context that ignored the requested rate is closed and replaced.
    expect(
      FakeAudioContext.instances.map((context) => [
        context.sampleRate,
        context.closeCalls,
      ]),
    ).toEqual([
      [48000, 1],
      [48000, 0],
    ]);

    // One second of a 48 kHz signal, delivered in 128-sample render blocks.
    const ramp = new Float32Array(48000);
    for (let index = 0; index < ramp.length; index += 1) {
      ramp[index] = (index % 1000) / 1000;
    }
    for (let start = 0; start < ramp.length; start += 128) {
      post(ramp.subarray(start, start + 128));
    }

    const delivered = new Uint8Array(
      chunks.reduce((sum, chunk) => sum + chunk.length, 0),
    );
    let offset = 0;
    for (const chunk of chunks) {
      delivered.set(chunk, offset);
      offset += chunk.length;
    }

    // Exactly one second of 16 kHz audio, sample for sample.
    expect(delivered).toEqual(floatToPcm16(resampleLinear(ramp, 48000, 16000)));
    expect(delivered.length).toBe(PCM_SAMPLE_RATE * 2);
  });

  it("rejects when Web Audio or AudioWorklet is missing", async () => {
    deleteGlobal("AudioContext");
    await expect(
      startPcmCapture({ stream: {}, onChunk: () => undefined }),
    ).rejects.toThrow("Web Audio is not available in this browser.");

    defineGlobal("AudioContext", FakeAudioContext);
    deleteGlobal("AudioWorkletNode");
    await expect(
      startPcmCapture({ stream: {}, onChunk: () => undefined }),
    ).rejects.toThrow("AudioWorklet is not available in this browser.");

    expect(FakeAudioContext.instances).toEqual([]);
  });

  it("rejects an invalid sample rate before touching the browser", async () => {
    await expect(
      startPcmCapture({ stream: {}, sampleRate: 0, onChunk: () => undefined }),
    ).rejects.toThrow("sampleRate must be a positive number.");

    expect(FakeAudioContext.instances).toEqual([]);
  });

  it("closes the context when the worklet module cannot be loaded", async () => {
    FakeAudioContext.moduleError = new Error("module blocked");

    await expect(
      startPcmCapture({ stream: {}, onChunk: () => undefined }),
    ).rejects.toThrow("module blocked");

    expect(FakeAudioContext.instances[0]!.closeCalls).toBe(1);
    expect(urlDouble.revoked).toEqual(["blob:pcm-worklet"]);
  });
});
