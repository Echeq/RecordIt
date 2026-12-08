import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

import type { PcmChunk, RecorderOptions } from "../types";
import { createWebRecorderPort } from "../web-recorder";
import { releaseMicStream } from "../mic-stream";

interface FakeTrack {
  stop(): void;
}

interface FakeStream {
  getTracks(): FakeTrack[];
}

interface FakeDataEvent {
  readonly data?: unknown;
}

class FakeMediaRecorder {
  static last: FakeMediaRecorder | null = null;
  static supported = true;

  static isTypeSupported(mimeType: string): boolean {
    return FakeMediaRecorder.supported && mimeType.startsWith("audio/webm");
  }

  state = "inactive";
  ondataavailable: ((event: FakeDataEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  startCalls = 0;

  constructor(
    readonly stream: FakeStream,
    readonly options?: { mimeType?: string },
  ) {
    FakeMediaRecorder.last = this;
  }

  start(): void {
    this.state = "recording";
    this.startCalls += 1;
  }

  pause(): void {
    this.state = "paused";
  }

  resume(): void {
    this.state = "recording";
  }

  stop(): void {
    this.state = "inactive";
    this.onstop?.();
  }
}

const OPTIONS: RecorderOptions = {
  sampleRate: 16000,
  channels: 1,
  filePath: "web/session-1.wav",
  format: "wav",
};

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalNavigator = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);
const originalMediaRecorder = Object.getOwnPropertyDescriptor(
  globalThis,
  "MediaRecorder",
);
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(
  URL,
  "createObjectURL",
);

function setWindow(value: unknown): void {
  Object.defineProperty(globalThis, "window", {
    value,
    configurable: true,
    writable: true,
  });
}

function setNavigator(value: unknown): void {
  Object.defineProperty(globalThis, "navigator", {
    value,
    configurable: true,
    writable: true,
  });
}

function setMediaRecorder(value: unknown): void {
  Object.defineProperty(globalThis, "MediaRecorder", {
    value,
    configurable: true,
    writable: true,
  });
}

function setCreateObjectURL(value: unknown): void {
  Object.defineProperty(URL, "createObjectURL", {
    value,
    configurable: true,
    writable: true,
  });
}

function streamWith(stopTrack: () => void): FakeStream {
  return {
    getTracks() {
      return [{ stop: stopTrack }];
    },
  };
}

describe("web recorder", () => {
  beforeEach(() => {
    // The module-level mic cache persists across tests: start every test
    // from a released state so getUserMedia counts are exact.
    releaseMicStream();
    FakeMediaRecorder.last = null;
    FakeMediaRecorder.supported = true;
    setWindow({ isSecureContext: true });
    setMediaRecorder(FakeMediaRecorder);
  });

  afterEach(() => {
    releaseMicStream();
    jest.useRealTimers();
    if (originalWindow !== undefined) {
      Object.defineProperty(globalThis, "window", originalWindow);
    } else {
      delete (globalThis as unknown as { window?: unknown }).window;
    }
    if (originalNavigator !== undefined) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    } else {
      delete (globalThis as unknown as { navigator?: unknown }).navigator;
    }
    if (originalMediaRecorder !== undefined) {
      Object.defineProperty(globalThis, "MediaRecorder", originalMediaRecorder);
    } else {
      delete (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    }
    if (originalCreateObjectURL !== undefined) {
      Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
    } else {
      delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
    }
  });

  it("asks for microphone permission and keeps the shared stream open", async () => {
    const stopTrack = jest.fn();
    const getUserMedia = jest.fn(
      async (_constraints: {
        audio: {
          echoCancellation: boolean;
          noiseSuppression: boolean;
          autoGainControl: boolean;
        };
      }) => streamWith(stopTrack),
    );
    setNavigator({ mediaDevices: { getUserMedia } });

    const port = createWebRecorderPort();
    await expect(port.requestPermission()).resolves.toBe(true);

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    // The stream stays open for the immediately following startRecording;
    // only releaseMicStream() may close it.
    expect(stopTrack).not.toHaveBeenCalled();
  });

  it("throws the HTTPS message outside a secure context", async () => {
    setWindow({ isSecureContext: false });
    const getUserMedia = jest.fn(
      async (_constraints: { audio: true }) => streamWith(jest.fn()),
    );
    setNavigator({ mediaDevices: { getUserMedia } });

    const port = createWebRecorderPort();
    await expect(port.requestPermission()).rejects.toThrow(
      "Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or on localhost.",
    );
    await expect(port.startRecording(OPTIONS)).rejects.toThrow(
      "Microphone requires HTTPS or localhost.",
    );
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("records, emits timing chunks and exposes a blob URL on stop", async () => {
    jest.useFakeTimers();
    const stopTrack = jest.fn();
    const getUserMedia = jest.fn(
      async (_constraints: { audio: true }) => streamWith(stopTrack),
    );
    setNavigator({ mediaDevices: { getUserMedia } });
    const createObjectURL = jest.fn((_value: unknown) => "blob:test-recording");
    setCreateObjectURL(createObjectURL);

    const chunks: PcmChunk[] = [];
    const levels: number[] = [];
    const files: string[] = [];
    const port = createWebRecorderPort();
    port.onPcmChunk((chunk) => {
      chunks.push(chunk);
    });
    port.onLevel((level) => {
      levels.push(level);
    });
    port.onRecordingFileChanged((filePath) => {
      files.push(filePath);
    });

    await port.startRecording(OPTIONS);

    const recorder = FakeMediaRecorder.last!;
    expect(recorder.options?.mimeType).toBe("audio/webm;codecs=opus");
    expect(recorder.startCalls).toBe(1);

    jest.advanceTimersByTime(100);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.data.byteLength).toBe(0);
    expect(chunks[0]).toMatchObject({
      startMs: 100,
      sampleRate: 16000,
      channels: 1,
    });
    expect(levels).toEqual([0.5]);

    recorder.ondataavailable?.({ data: { size: 8 } });
    await port.stop();

    expect(files).toEqual(["blob:test-recording"]);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    // The shared mic stream stays open across stop().
    expect(stopTrack).not.toHaveBeenCalled();

    await expect(port.stop()).resolves.toBeUndefined();
    expect(stopTrack).not.toHaveBeenCalled();
  });

  it("falls back to audio/webm when opus is unsupported", async () => {
    FakeMediaRecorder.supported = false;
    const getUserMedia = jest.fn(
      async (_constraints: { audio: true }) => streamWith(jest.fn()),
    );
    setNavigator({ mediaDevices: { getUserMedia } });
    setCreateObjectURL(jest.fn(() => "blob:fallback"));

    const port = createWebRecorderPort();
    await port.startRecording(OPTIONS);

    expect(FakeMediaRecorder.last?.options?.mimeType).toBe("audio/webm");
    await port.stop();
  });

  it("resolves stop and salvages the recording when onstop never fires", async () => {
    jest.useFakeTimers();
    const stopTrack = jest.fn();
    const getUserMedia = jest.fn(
      async (_constraints: { audio: true }) => streamWith(stopTrack),
    );
    setNavigator({ mediaDevices: { getUserMedia } });
    setCreateObjectURL(jest.fn(() => "blob:salvaged"));

    const files: string[] = [];
    const port = createWebRecorderPort();
    port.onRecordingFileChanged((filePath) => {
      files.push(filePath);
    });

    await port.startRecording(OPTIONS);

    // A wedged encoder: stop() switches state but never fires onstop.
    const recorder = FakeMediaRecorder.last!;
    recorder.stop = (): void => {
      recorder.state = "inactive";
    };

    recorder.ondataavailable?.({ data: { size: 8 } });
    const stopping = port.stop();
    // stop() must not hang on the missing onstop.
    const expectation = expect(stopping).resolves.toBeUndefined();
    jest.advanceTimersByTime(2500);
    await expectation;

    // The mic is shared: the wedged recorder stop must NOT close it. Only
    // releaseMicStream() owns the mic lifetime now.
    expect(stopTrack).not.toHaveBeenCalled();
    // Whatever was collected is salvaged as the recording file.
    expect(files).toEqual(["blob:salvaged"]);
    // The stale handler is detached so it cannot finalize a future session.
    expect(recorder.onstop).toBeNull();

    // A fresh recording after the timed-out stop works normally again.
    await port.startRecording(OPTIONS);
    expect(FakeMediaRecorder.last).not.toBe(recorder);
    expect(FakeMediaRecorder.last?.onstop).not.toBeNull();
    await port.stop();
    expect(stopTrack).not.toHaveBeenCalled();
  });

  it("reuses one cached stream across repeated start/stop cycles", async () => {
    const stopTrack = jest.fn();
    const getUserMedia = jest.fn(
      async (_constraints: { audio: true }) => streamWith(stopTrack),
    );
    setNavigator({ mediaDevices: { getUserMedia } });
    setCreateObjectURL(jest.fn(() => "blob:cycle"));

    const port = createWebRecorderPort();
    for (let cycle = 0; cycle < 3; cycle += 1) {
      await port.startRecording(OPTIONS);
      await port.stop();
    }

    // One getUserMedia for all three cycles; tracks never stopped by stop().
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(stopTrack).not.toHaveBeenCalled();

    // An explicit release closes it (track stop lands one microtask later),
    // and the next start re-acquires.
    releaseMicStream();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(stopTrack).toHaveBeenCalledTimes(1);
    await port.startRecording(OPTIONS);
    await port.stop();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });
});
