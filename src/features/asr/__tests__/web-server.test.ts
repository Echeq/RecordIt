import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

import type { RawSegment } from "../types";
import {
  createWebServerAsrAdapter,
  pickSegmentMime,
  postSegment,
  transcribeEndpoint,
} from "../web-server";

interface FakeTrack {
  stopped: boolean;
  stop(): void;
}

interface FakeStream {
  getTracks(): FakeTrack[];
}

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static supported: Set<string> = new Set(["audio/webm;codecs=opus"]);

  static isTypeSupported(mimeType: string): boolean {
    return FakeMediaRecorder.supported.has(mimeType);
  }

  state = "inactive";
  readonly mimeType: string | undefined;
  ondataavailable: ((event: { readonly data?: unknown }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(_stream: FakeStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType;
    FakeMediaRecorder.instances.push(this);
  }

  start(): void {
    this.state = "recording";
  }

  stop(): void {
    if (this.state === "inactive") {
      return;
    }
    this.state = "inactive";
    this.ondataavailable?.({ data: new Uint8Array([1, 2, 3]) });
    this.onstop?.();
  }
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
  navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
  MediaRecorder: Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder"),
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

function installWeb(options: { secure?: boolean } = {}): {
  tracks: FakeTrack[];
} {
  const tracks: FakeTrack[] = [];
  const stream: FakeStream = {
    getTracks: () => tracks,
  };
  defineGlobal("window", { isSecureContext: options.secure ?? true });
  defineGlobal("navigator", {
    mediaDevices: {
      async getUserMedia() {
        const track: FakeTrack = {
          stopped: false,
          stop() {
            this.stopped = true;
          },
        };
        tracks.push(track);
        return stream;
      },
    },
  });
  return { tracks };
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
  it("posts raw WebM to the proxy with the consent and language headers", async () => {
    const calls = installFetch(() => okResponse("  hello world  "));

    const text = await postSegment({
      baseUrl: "http://localhost:8787/",
      blob: "audio-bytes",
      language: "en",
    });

    expect(text).toBe("hello world");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://localhost:8787/v1/transcribe");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.headers).toEqual({
      "content-type": "audio/webm",
      "x-language": "en",
      "x-consent": "true",
    });
    expect(calls[0]!.init.body).toBe("audio-bytes");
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
        return { error: { code: "provider_error", message: "Whisper is offline" } };
      },
    }));

    await expect(
      postSegment({ blob: "audio-bytes", language: "zh" }),
    ).rejects.toThrow("Transcription: Whisper is offline");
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
      postSegment({ blob: "audio-bytes", language: "zh" }),
    ).rejects.toThrow("Transcription: the proxy returned an unreadable response.");
  });
});

describe("web server ASR adapter", () => {
  beforeEach(() => {
    FakeMediaRecorder.instances = [];
    FakeMediaRecorder.supported = new Set(["audio/webm;codecs=opus"]);
    defineGlobal("MediaRecorder", FakeMediaRecorder);
  });

  afterEach(() => {
    jest.useRealTimers();
    restoreGlobal("window", captured.window);
    restoreGlobal("navigator", captured.navigator);
    restoreGlobal("MediaRecorder", captured.MediaRecorder);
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
    expect(FakeMediaRecorder.instances).toHaveLength(0);
  });

  it("reports unsupported browsers when mediaDevices is missing", async () => {
    defineGlobal("window", { isSecureContext: true });
    defineGlobal("navigator", {});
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
  });

  it("records a segment, posts it, and emits the final transcript", async () => {
    const { tracks } = installWeb();
    const calls = installFetch(() => okResponse("你好世界"));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter({ segmentMs: 60_000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(FakeMediaRecorder.instances[0]!.mimeType).toBe(
      "audio/webm;codecs=opus",
    );
    expect(FakeMediaRecorder.instances[0]!.state).toBe("recording");

    await adapter.stop();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/v1/transcribe");
    expect(calls[0]!.init.headers).toEqual({
      "content-type": "audio/webm",
      "x-language": "zh",
      "x-consent": "true",
    });
    expect((calls[0]!.init.body as Blob).type).toBe(
      "audio/webm;codecs=opus",
    );

    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({
      text: "你好世界",
      confidence: 0.9,
      isFinal: true,
    });
    expect(finals[0]!.endMs).toBeGreaterThanOrEqual(finals[0]!.startMs);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.stopped).toBe(true);
  });

  it("rotates a new recorder every segment and keeps the posts in order", async () => {
    jest.useFakeTimers();
    installWeb();
    const calls = installFetch(() => okResponse(`segment-${calls.length}`));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );

    expect(FakeMediaRecorder.instances).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(5000);

    expect(FakeMediaRecorder.instances).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(finals.map((segment) => segment.text)).toEqual(["segment-1"]);

    await adapter.stop();

    expect(calls).toHaveLength(2);
    expect(finals.map((segment) => segment.text)).toEqual([
      "segment-1",
      "segment-2",
    ]);
    expect(finals[1]!.startMs).toBeGreaterThanOrEqual(finals[0]!.endMs);
    expect(errors).toHaveLength(0);

    const instancesAfterStop = FakeMediaRecorder.instances.length;
    await jest.advanceTimersByTimeAsync(20_000);
    expect(FakeMediaRecorder.instances).toHaveLength(instancesAfterStop);
  });

  it("turns a non-2xx proxy response into a Transcription: error", async () => {
    installWeb();
    installFetch(() => ({
      ok: false,
      status: 502,
      async json() {
        return { error: { code: "provider_error", message: "Whisper is offline" } };
      },
    }));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter({ segmentMs: 60_000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );
    await adapter.stop();

    expect(finals).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toBe("Transcription: Whisper is offline");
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

  it("pauses capture and resumes with a fresh segment recorder", async () => {
    jest.useFakeTimers();
    installWeb();
    const calls = installFetch(() => okResponse(`segment-${calls.length}`));
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebServerAsrAdapter({ segmentMs: 5000 });

    await adapter.start(
      startOptions({
        onFinal: (segment) => finals.push(segment),
        onError: (error) => errors.push(error),
      }),
    );
    expect(FakeMediaRecorder.instances).toHaveLength(1);

    // Pausing stops the open recorder; its partial segment is still posted,
    // but no new recorder starts and rotation stays off.
    adapter.pause!();
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(15_000);
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(errors).toHaveLength(0);

    // Double pause and double resume stay inert.
    adapter.pause!();
    await adapter.resume!();
    expect(FakeMediaRecorder.instances).toHaveLength(2);
    expect(FakeMediaRecorder.instances[1]!.state).toBe("recording");
    await adapter.resume!();
    expect(FakeMediaRecorder.instances).toHaveLength(2);

    // Rotation restarts after the resume.
    await jest.advanceTimersByTimeAsync(5000);
    expect(FakeMediaRecorder.instances).toHaveLength(3);
    expect(calls.length).toBeGreaterThanOrEqual(2);

    await adapter.stop();
    expect(errors).toHaveLength(0);
  });

  it("stops cleanly while paused", async () => {
    jest.useFakeTimers();
    installWeb();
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

    adapter.pause!();
    await adapter.stop();

    // The partial segment recorded before the pause still arrives.
    expect(errors).toHaveLength(0);
    expect(finals).toHaveLength(1);
    expect(finals[0]!.text).toBe("paused-tail");
    expect(calls).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(20_000);
    expect(FakeMediaRecorder.instances).toHaveLength(1);
  });
});
