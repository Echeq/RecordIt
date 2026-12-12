import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

import {
  acquireMicStream,
  type MicStreamLike,
} from "../../recorder/mic-stream";
import {
  floatToPcm16,
  PCM_SAMPLE_RATE,
  type PcmCapture,
  type PcmCaptureOptions,
  startPcmCapture,
} from "../pcm-capture";
import type { RawSegment } from "../types";
import {
  createWebServerAsrAdapter,
  pickSegmentMime,
  postSegment,
  transcribeEndpoint,
} from "../web-server";

jest.mock("../../recorder/mic-stream", () => ({
  acquireMicStream: jest.fn(),
}));

jest.mock("../pcm-capture", () => ({
  ...jest.requireActual<typeof import("../pcm-capture")>("../pcm-capture"),
  startPcmCapture: jest.fn(),
}));

class FakeMediaRecorder {
  static supported: Set<string> = new Set(["audio/webm;codecs=opus"]);

  static isTypeSupported(mimeType: string): boolean {
    return FakeMediaRecorder.supported.has(mimeType);
  }
}

/** Stand-in for the running PCM capture; tests push chunks through it. */
class FakeCapture {
  static instances: FakeCapture[] = [];
  stopCalls = 0;

  constructor(readonly options: PcmCaptureOptions) {
    FakeCapture.instances.push(this);
  }

  stop(): void {
    this.stopCalls += 1;
  }
}

interface FakeTrack {
  stopped: boolean;
  stop(): void;
}

interface FetchCall {
  readonly url: string;
  readonly init: {
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body: unknown;
  };
}

interface FakeResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

const captured = {
  window: Object.getOwnPropertyDescriptor(globalThis, "window"),
  fetch: Object.getOwnPropertyDescriptor(globalThis, "fetch"),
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

function installWeb(options: { secure?: boolean } = {}): void {
  defineGlobal("window", { isSecureContext: options.secure ?? true });
}

/** Makes `acquireMicStream` resolve to a shared stream with two tracks. */
function installMic(): { stream: MicStreamLike; tracks: FakeTrack[] } {
  const tracks: FakeTrack[] = [];
  for (let index = 0; index < 2; index += 1) {
    tracks.push({
      stopped: false,
      stop() {
        this.stopped = true;
      },
    });
  }
  const stream: MicStreamLike = { getTracks: () => tracks };
  jest.mocked(acquireMicStream).mockResolvedValue(stream);
  return { stream, tracks };
}

function installFetch(
  respond: (call: FetchCall) => FakeResponse,
): FetchCall[] {
  const calls: FetchCall[] = [];
  defineGlobal("fetch", async (url: string, init: FetchCall["init"]) => {
    const call: FetchCall = { url, init };
    calls.push(call);
    return respond(call);
  });
  return calls;
}

/** A fetch that only answers once the test calls `respond`. */
function installDeferredFetch(): {
  readonly calls: FetchCall[];
  respond(index: number, text: string): void;
} {
  const calls: FetchCall[] = [];
  const responders: ((response: FakeResponse) => void)[] = [];
  defineGlobal("fetch", (url: string, init: FetchCall["init"]) => {
    calls.push({ url, init });
    return new Promise<FakeResponse>((resolve) => {
      responders.push(resolve);
    });
  });
  return {
    calls,
    respond: (index, text) => {
      responders[index]?.(okResponse(text));
    },
  };
}

/** A fetch that never answers. */
function installHungFetch(): FetchCall[] {
  const calls: FetchCall[] = [];
  defineGlobal("fetch", (url: string, init: FetchCall["init"]) => {
    calls.push({ url, init });
    return new Promise<FakeResponse>(() => undefined);
  });
  return calls;
}

/** A fetch that answers after `delayMs`, like a slow final upload. */
function installDelayedFetch(delayMs: number, text: string): FetchCall[] {
  const calls: FetchCall[] = [];
  defineGlobal("fetch", (url: string, init: FetchCall["init"]) => {
    calls.push({ url, init });
    return new Promise<FakeResponse>((resolve) => {
      setTimeout(() => {
        resolve(okResponse(text));
      }, delayMs);
    });
  });
  return calls;
}

function okResponse(text: string): FakeResponse {
  return {
    ok: true,
    status: 200,
    async json() {
      return { text };
    },
  };
}

function startOptions(overrides: {
  language?: "zh" | "en";
  onFinal: (segment: RawSegment) => void;
  onError: (error: Error) => void;
  onPartial?: (segment: RawSegment) => void;
}) {
  return {
    sessionId: "session-web-server",
    language: overrides.language ?? "zh",
    onPartial: overrides.onPartial ?? (() => undefined),
    onFinal: overrides.onFinal,
    onError: overrides.onError,
  };
}

const SAMPLES_PER_MS = PCM_SAMPLE_RATE / 1000;

/** `ms` of audio at a constant amplitude, as 16 kHz 16-bit mono PCM. */
function pcm(ms: number, amplitude: number): Uint8Array {
  return floatToPcm16(
    new Float32Array(Math.round(ms * SAMPLES_PER_MS)).fill(amplitude),
  );
}

/** Hands `bytes` to the running capture in pieces, like the real capture. */
function push(bytes: Uint8Array, pieceBytes = 4096): void {
  const capture = FakeCapture.instances.at(-1);
  if (capture === undefined) {
    throw new Error("no capture was started");
  }
  for (let offset = 0; offset < bytes.length; offset += pieceBytes) {
    capture.options.onChunk(
      bytes.subarray(offset, Math.min(bytes.length, offset + pieceBytes)),
    );
  }
}

/** Lets queued microtasks (and with them queued uploads) run. */
async function waitFor(condition: () => boolean): Promise<void> {
  for (let tick = 0; tick < 100 && !condition(); tick += 1) {
    await Promise.resolve();
  }
  expect(condition()).toBe(true);
}

describe("pickSegmentMime", () => {
  it("prefers WebM/Opus and falls back to WebM then MP4", () => {
    expect(pickSegmentMime(FakeMediaRecorder as never)).toBe(
      "audio/webm;codecs=opus",
    );

    FakeMediaRecorder.supported = new Set(["audio/webm"]);
    expect(pickSegmentMime(FakeMediaRecorder as never)).toBe("audio/webm");

    FakeMediaRecorder.supported = new Set(["audio/mp4"]);
    expect(pickSegmentMime(FakeMediaRecorder as never)).toBe("audio/mp4");

    expect(pickSegmentMime(null)).toBe("audio/webm;codecs=opus");
  });
});

describe("postSegment", () => {
  it("posts raw PCM to the proxy with the consent and language headers", async () => {
    const calls = installFetch(() => okResponse("  hello world  "));
    const body = new Uint8Array([1, 2, 3, 4]);

    const text = await postSegment({
      baseUrl: "http://localhost:8787/",
      blob: body,
      language: "en",
    });

    expect(text).toBe("hello world");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://localhost:8787/v1/transcribe");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.headers).toEqual({
      "content-type": "audio/pcm;rate=16000",
      "x-language": "en",
      "x-consent": "true",
    });
    expect(calls[0]!.init.body).toBe(body);
  });

  it("uses a same-origin endpoint when baseUrl is empty", () => {
    expect(transcribeEndpoint()).toBe("/v1/transcribe");
    expect(transcribeEndpoint("http://localhost:8787")).toBe(
      "http://localhost:8787/v1/transcribe",
    );
  });

  it("prefixes proxy errors with Transcription:", async () => {
    installFetch(() => ({
      ok: false,
      status: 503,
      async json() {
        return { error: { code: "provider_error", message: "ASR is offline" } };
      },
    }));

    await expect(
      postSegment({ blob: new Uint8Array(4), language: "zh" }),
    ).rejects.toThrow("Transcription: ASR is offline");
  });

  it("reports an unreadable success body as a transcription error", async () => {
    const response: FakeResponse = {
      ok: true,
      status: 200,
      async json() {
        throw new Error("not json");
      },
    };
    installFetch(() => response);

    await expect(
      postSegment({ blob: new Uint8Array(4), language: "zh" }),
    ).rejects.toThrow("Transcription: the proxy returned an unreadable response.");
  });
});

describe("web server ASR adapter", () => {
  beforeEach(() => {
    FakeCapture.instances = [];
    jest.mocked(startPcmCapture).mockReset();
    jest.mocked(acquireMicStream).mockReset();
    jest
      .mocked(startPcmCapture)
      .mockImplementation(async (options) => new FakeCapture(options));
    installWeb();
  });

  afterEach(() => {
    jest.useRealTimers();
    restoreGlobal("window", captured.window);
    restoreGlobal("fetch", captured.fetch);
  });

  it("reports the HTTPS/localhost message outside a secure context", async () => {
    installWeb({ secure: false });
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain("HTTPS or localhost");
    expect(acquireMicStream).not.toHaveBeenCalled();
    expect(startPcmCapture).not.toHaveBeenCalled();
  });

  it("reports an error when the shared microphone stream cannot be acquired", async () => {
    jest
      .mocked(acquireMicStream)
      .mockRejectedValue(new Error("NotAllowedError"));
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe(
      "Microphone access failed: NotAllowedError",
    );
    expect(startPcmCapture).not.toHaveBeenCalled();
  });

  it("reports a capture that fails to start", async () => {
    installMic();
    jest
      .mocked(startPcmCapture)
      .mockRejectedValue(new Error("AudioWorklet is not available in this browser."));
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: () => undefined,
        onError: (error) => errors.push(error),
      }),
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe(
      "AudioWorklet is not available in this browser.",
    );
    await expect(adapter.stop()).resolves.toBeUndefined();
  });

  it("posts a 5 s buffer of loud audio once, as raw PCM", async () => {
    const { stream } = installMic();
    const calls = installFetch(() => okResponse("你好世界"));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    expect(jest.mocked(startPcmCapture).mock.calls[0]![0]).toMatchObject({
      stream,
      sampleRate: 16000,
    });

    const bytes = pcm(5000, 0.5);
    push(bytes);
    await waitFor(() => calls.length === 1);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/v1/transcribe");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.headers).toEqual({
      "content-type": "audio/pcm;rate=16000",
      "x-language": "zh",
      "x-consent": "true",
    });
    expect(calls[0]!.init.body).toEqual(bytes);

    await adapter.stop();

    expect(calls).toHaveLength(1);
    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({
      text: "你好世界",
      confidence: 0.9,
      isFinal: true,
    });
    expect(finals[0]!.endMs).toBeGreaterThanOrEqual(finals[0]!.startMs);
  });

  it("sends the session language in the x-language header", async () => {
    installMic();
    const calls = installFetch(() => okResponse("hello"));
    const adapter = createWebServerAsrAdapter();

    await adapter.start(startOptions({ language: "en", onFinal: () => undefined, onError: () => undefined }));
    push(pcm(600, 0.5));
    await adapter.stop();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.headers["x-language"]).toBe("en");
  });

  it("does not post a silent buffer", async () => {
    installMic();
    const calls = installFetch(() => okResponse("loud"));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    push(pcm(5000, 0));
    await Promise.resolve();
    expect(calls).toHaveLength(0);

    // The buffer after the silence is posted on its own.
    push(pcm(5000, 0.5));
    await waitFor(() => calls.length === 1);
    await adapter.stop();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.body).toEqual(pcm(5000, 0.5));
    expect(finals.map((segment) => segment.text)).toEqual(["loud"]);
    expect(errors).toHaveLength(0);
  });

  it("stop() posts a partial buffer of at least 500 ms", async () => {
    installMic();
    const calls = installFetch(() => okResponse("tail"));
    const finals: RawSegment[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: () => undefined,
      }),
    );
    push(pcm(500, 0.5));
    await adapter.stop();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.body).toEqual(pcm(500, 0.5));
    expect(finals.map((segment) => segment.text)).toEqual(["tail"]);
  });

  it("stop() drops a partial buffer shorter than 500 ms", async () => {
    installMic();
    const calls = installFetch(() => okResponse("tail"));
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({ onFinal: () => undefined, onError: () => undefined }),
    );
    push(pcm(499, 0.5));
    await adapter.stop();

    expect(calls).toHaveLength(0);
  });

  it("never stops the tracks of the shared microphone stream", async () => {
    const { tracks } = installMic();
    installFetch(() => okResponse("text"));
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({ onFinal: () => undefined, onError: () => undefined }),
    );
    push(pcm(600, 0.5));
    adapter.pause!();
    adapter.resume!();
    await adapter.stop();
    adapter.dispose();

    // One shared acquisition, no prompt of its own, and every track still
    // live for the recorder.
    expect(acquireMicStream).toHaveBeenCalledTimes(1);
    expect(tracks.map((track) => track.stopped)).toEqual([false, false]);
  });

  it("keeps one request in flight and emits the transcripts in recording order", async () => {
    installMic();
    const { calls, respond } = installDeferredFetch();
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    push(pcm(5000, 0.5));
    push(pcm(5000, 0.25));
    await waitFor(() => calls.length === 1);

    // The second buffer waits for the first response.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(calls).toHaveLength(1);

    respond(0, "first");
    await waitFor(() => calls.length === 2);
    expect(finals.map((segment) => segment.text)).toEqual(["first"]);

    respond(1, "second");
    await adapter.stop();

    expect(calls.map((call) => call.init.body)).toEqual([
      pcm(5000, 0.5),
      pcm(5000, 0.25),
    ]);
    expect(finals.map((segment) => segment.text)).toEqual(["first", "second"]);
    expect(finals[1]!.startMs).toBeGreaterThanOrEqual(finals[0]!.endMs);
    expect(errors).toHaveLength(0);
  });

  it("stops waiting for a hung upload after the timeout", async () => {
    jest.useFakeTimers();
    installMic();
    const calls = installHungFetch();
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({ onFinal: () => undefined, onError: () => undefined }),
    );
    push(pcm(5000, 0.5));
    await waitFor(() => calls.length === 1);

    let stopped = false;
    const stopping = adapter.stop().then(() => {
      stopped = true;
    });
    for (let tick = 0; tick < 20; tick += 1) {
      await Promise.resolve();
    }
    expect(stopped).toBe(false);

    await jest.advanceTimersByTimeAsync(12000);
    await stopping;

    expect(stopped).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("waits for a segment still uploading when stop() is called instead of dropping it", async () => {
    jest.useFakeTimers();
    installMic();
    const calls = installDelayedFetch(4000, "final-tail");
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );
    push(pcm(5000, 0.5));
    await waitFor(() => calls.length === 1);

    // The upload is still in flight when the user presses Stop.
    let stopped = false;
    const stopping = adapter.stop().then(() => {
      stopped = true;
    });
    for (let tick = 0; tick < 20; tick += 1) {
      await Promise.resolve();
    }
    expect(stopped).toBe(false);

    // The upload lands well after the old 3 s cutoff but inside the new one.
    await jest.advanceTimersByTimeAsync(4000);
    await stopping;

    expect(stopped).toBe(true);
    expect(calls).toHaveLength(1);
    expect(finals.map((segment) => segment.text)).toEqual(["final-tail"]);
    expect(errors).toHaveLength(0);
  });

  it("turns a non-2xx proxy response into a Transcription: error", async () => {
    installMic();
    installFetch(() => ({
      ok: false,
      status: 502,
      async json() {
        return { error: { code: "provider_error", message: "ASR is offline" } };
      },
    }));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );
    push(pcm(600, 0.5));
    await adapter.stop();

    expect(finals).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe("Transcription: ASR is offline");
  });

  it("ignores pushed PCM and advertises no interim results", async () => {
    const adapter = createWebServerAsrAdapter();
    expect(adapter.source).toBe("cloud");
    expect(adapter.capabilities()).toMatchObject({
      interim: false,
      continuous: true,
      onDevice: false,
      language: "zh",
    });
    expect(
      adapter.push({
        data: new Uint8Array(0),
        startMs: 0,
        sampleRate: 16000,
        channels: 1,
      }),
    ).toBeUndefined();
  });

  it("uploads the audio before a pause and drops the audio captured while paused", async () => {
    installMic();
    const calls = installFetch(() => okResponse("segment"));
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({ onFinal: () => undefined, onError: (error) => errors.push(error) }),
    );

    push(pcm(1000, 0.5));
    adapter.pause!();
    adapter.pause!();

    // Nothing recorded while paused reaches the proxy.
    push(pcm(5000, 0.5));
    await waitFor(() => calls.length === 1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.body).toEqual(pcm(1000, 0.5));

    await adapter.resume!();
    adapter.resume!();
    push(pcm(5000, 0.25));
    await waitFor(() => calls.length === 2);

    expect(calls).toHaveLength(2);
    expect(calls[1]!.init.body).toEqual(pcm(5000, 0.25));

    // The capture runs across the pause: it is neither stopped nor restarted.
    expect(FakeCapture.instances).toHaveLength(1);
    expect(FakeCapture.instances[0]!.stopCalls).toBe(0);

    await adapter.stop();

    expect(calls).toHaveLength(2);
    expect(FakeCapture.instances[0]!.stopCalls).toBe(1);
    expect(errors).toHaveLength(0);
  });

  it("stops cleanly while paused", async () => {
    installMic();
    const calls = installFetch(() => okResponse("paused-tail"));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    push(pcm(600, 0.5));
    adapter.pause!();
    await adapter.stop();

    // The partial buffer recorded before the pause still arrives.
    expect(errors).toHaveLength(0);
    expect(finals.map((segment) => segment.text)).toEqual(["paused-tail"]);
    expect(calls).toHaveLength(1);
    expect(FakeCapture.instances[0]!.stopCalls).toBe(1);
  });

  it("dispose() stops the capture and drops audio that was not uploaded", async () => {
    installMic();
    const calls = installFetch(() => okResponse("late"));
    const adapter = createWebServerAsrAdapter();

    await adapter.start(
      startOptions({ onFinal: () => undefined, onError: () => undefined }),
    );
    push(pcm(1000, 0.5));
    adapter.dispose();

    // Late chunks from a capture that has not wound down yet are ignored.
    push(pcm(5000, 0.5));
    await waitFor(() => FakeCapture.instances[0]!.stopCalls === 1);

    expect(calls).toHaveLength(0);
  });

  it("stops a capture that finishes starting after stop()", async () => {
    installMic();
    let finishStart: (capture: PcmCapture) => void = () => undefined;
    jest.mocked(startPcmCapture).mockImplementation(
      () =>
        new Promise<PcmCapture>((resolve) => {
          finishStart = resolve;
        }),
    );
    const adapter = createWebServerAsrAdapter();

    const starting = adapter.start(
      startOptions({ onFinal: () => undefined, onError: () => undefined }),
    );
    for (let tick = 0; tick < 10; tick += 1) {
      await Promise.resolve();
    }
    await adapter.stop();

    const capture: PcmCapture = { stop: jest.fn() };
    finishStart(capture);
    await starting;

    expect(capture.stop).toHaveBeenCalledTimes(1);
  });
});
