import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "@jest/globals";

import type { RawSegment } from "../types";
import { createWebSpeechAdapter, webSpeechSupported } from "../web-speech";

interface FakeAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

interface FakeResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: FakeAlternative;
}

interface FakeResults {
  readonly length: number;
  [index: number]: FakeResult;
}

interface FakeResultEvent {
  readonly resultIndex: number;
  readonly results: FakeResults;
}

class FakeRecognition {
  static instances: FakeRecognition[] = [];

  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  startCalls = 0;
  stopCalls = 0;
  onresult: ((event: FakeResultEvent) => void) | null = null;
  onerror:
    | ((event: { readonly error?: string; readonly message?: string }) => void)
    | null = null;
  onend: (() => void) | null = null;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start(): void {
    this.startCalls += 1;
  }

  stop(): void {
    this.stopCalls += 1;
  }
}

interface MutableResult {
  isFinal: boolean;
  length: number;
  [index: number]: FakeAlternative;
}

function fakeResults(
  entries: readonly {
    readonly text: string;
    readonly isFinal: boolean;
    readonly confidence?: number;
  }[],
): FakeResults {
  const list = entries.map((entry) => {
    const alternative: FakeAlternative = {
      transcript: entry.text,
      confidence: entry.confidence ?? 0.9,
    };
    const result = [alternative] as unknown as MutableResult;
    result.isFinal = entry.isFinal;
    result.length = 1;
    return result;
  });
  return list as unknown as FakeResults;
}

function emit(
  recognition: FakeRecognition,
  entries: readonly {
    readonly text: string;
    readonly isFinal: boolean;
    readonly confidence?: number;
  }[],
): void {
  recognition.onresult?.({
    resultIndex: 0,
    results: fakeResults(entries),
  });
}

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

function setWindow(value: unknown): void {
  Object.defineProperty(globalThis, "window", {
    value,
    configurable: true,
    writable: true,
  });
}

describe("web speech adapter", () => {
  beforeEach(() => {
    FakeRecognition.instances = [];
    setWindow({ SpeechRecognition: FakeRecognition });
  });

  afterEach(() => {
    if (originalWindow !== undefined) {
      Object.defineProperty(globalThis, "window", originalWindow);
    } else {
      delete (globalThis as unknown as { window?: unknown }).window;
    }
  });

  it("reports browser capabilities and detects support", () => {
    expect(webSpeechSupported()).toBe(true);
    const adapter = createWebSpeechAdapter();
    const capabilities = adapter.capabilities();
    expect(capabilities).toEqual({
      interim: true,
      continuous: true,
      onDevice: false,
      language: "zh",
      languages: ["zh", "en"],
    });
  });

  it("starts continuous zh-CN recognition and maps partial then final", async () => {
    const partials: RawSegment[] = [];
    const finals: RawSegment[] = [];
    const adapter = createWebSpeechAdapter();

    await adapter.start({
      sessionId: "session-1",
      language: "zh",
      onPartial: (segment) => {
        partials.push(segment);
      },
      onFinal: (segment) => {
        finals.push(segment);
      },
      onError: (error) => {
        throw error;
      },
    });

    const recognition = FakeRecognition.instances[0]!;
    expect(recognition.lang).toBe("zh-CN");
    expect(recognition.continuous).toBe(true);
    expect(recognition.interimResults).toBe(true);
    expect(recognition.startCalls).toBe(1);

    emit(recognition, [
      { text: "你好", isFinal: false, confidence: 0.6 },
    ]);
    expect(partials).toHaveLength(1);
    expect(partials[0]).toMatchObject({
      text: "你好",
      confidence: 0.6,
      isFinal: false,
    });
    expect(partials[0]!.startMs).toBeGreaterThanOrEqual(0);
    expect(partials[0]!.endMs).toBeGreaterThanOrEqual(partials[0]!.startMs);

    emit(recognition, [
      { text: "你好世界", isFinal: true, confidence: 0.92 },
    ]);
    expect(finals).toHaveLength(1);
    expect(finals[0]).toMatchObject({
      text: "你好世界",
      confidence: 0.92,
      isFinal: true,
    });
    expect(finals[0]!.startMs).toBe(partials[0]!.endMs);

    await adapter.stop();
    expect(recognition.stopCalls).toBe(1);
  });

  it("maps English to en-US", async () => {
    const adapter = createWebSpeechAdapter();
    await adapter.start({
      sessionId: "session-en",
      language: "en",
      onPartial: () => undefined,
      onFinal: () => undefined,
      onError: (error) => {
        throw error;
      },
    });

    expect(FakeRecognition.instances[0]!.lang).toBe("en-US");
    await adapter.stop();
  });

  it("maps browser error codes to actionable messages", async () => {
    const errors: Error[] = [];
    const adapter = createWebSpeechAdapter();
    await adapter.start({
      sessionId: "session-error",
      language: "zh",
      onPartial: () => undefined,
      onFinal: () => undefined,
      onError: (error) => {
        errors.push(error);
      },
    });

    const recognition = FakeRecognition.instances[0]!;
    recognition.onerror?.({ error: "network" });
    recognition.onerror?.({ error: "not-allowed" });
    recognition.onerror?.({ error: "service-not-allowed" });
    recognition.onerror?.({ error: "audio-capture" });

    expect(errors).toHaveLength(4);
    expect(errors[0]!.message).toContain("(network)");
    expect(errors[0]!.message).toContain("Use Chrome/Edge");
    expect(errors[1]!.message).toContain("(not-allowed)");
    expect(errors[1]!.message).toContain("Allow microphone access");
    expect(errors[2]!.message).toContain("(service-not-allowed)");
    expect(errors[3]!.message).toContain("(audio-capture)");

    await adapter.stop();
  });

  it("reports unsupported browsers without throwing", async () => {
    setWindow({});
    expect(webSpeechSupported()).toBe(false);

    const errors: Error[] = [];
    const adapter = createWebSpeechAdapter();
    await adapter.start({
      sessionId: "session-unsupported",
      language: "zh",
      onPartial: () => undefined,
      onFinal: () => undefined,
      onError: (error) => {
        errors.push(error);
      },
    });

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain("SpeechRecognition");
  });

  it("pauses capture and resumes with a fresh recognition", async () => {
    const finals: RawSegment[] = [];
    const errors: Error[] = [];
    const adapter = createWebSpeechAdapter();
    await adapter.start({
      sessionId: "session-pause",
      language: "zh",
      onPartial: () => undefined,
      onFinal: (segment) => finals.push(segment),
      onError: (error) => {
        errors.push(error);
      },
    });

    const first = FakeRecognition.instances[0]!;
    emit(first, [{ text: "第一句", isFinal: true }]);
    expect(finals).toHaveLength(1);

    adapter.pause!();
    expect(first.stopCalls).toBe(1);
    // Double pause and further results stay inert while paused.
    adapter.pause!();
    emit(first, [{ text: "暂停期间", isFinal: true }]);
    first.onerror?.({ error: "network" });
    expect(finals).toHaveLength(1);
    expect(errors).toHaveLength(0);

    adapter.resume!();
    const second = FakeRecognition.instances[1]!;
    expect(second.startCalls).toBe(1);
    emit(second, [{ text: "第二句", isFinal: true }]);
    expect(finals).toHaveLength(2);
    expect(finals[1]!.startMs).toBeGreaterThanOrEqual(finals[0]!.endMs);
    expect(errors).toHaveLength(0);

    await adapter.stop();
    expect(second.stopCalls).toBe(1);
  });

  it("does not restart recognition when resume runs without a pause", async () => {
    const adapter = createWebSpeechAdapter();
    await adapter.start({
      sessionId: "session-no-pause",
      language: "zh",
      onPartial: () => undefined,
      onFinal: () => undefined,
      onError: () => undefined,
    });

    adapter.resume!();
    expect(FakeRecognition.instances).toHaveLength(1);

    await adapter.stop();
  });

  it("reports an unsupported browser when resume cannot reopen", async () => {
    const errors: Error[] = [];
    const adapter = createWebSpeechAdapter();
    await adapter.start({
      sessionId: "session-resume-unsupported",
      language: "zh",
      onPartial: () => undefined,
      onFinal: () => undefined,
      onError: (error) => {
        errors.push(error);
      },
    });

    adapter.pause!();
    // The API disappears between pause and resume.
    setWindow({});
    adapter.resume!();

    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain("SpeechRecognition is not available");
  });
});
