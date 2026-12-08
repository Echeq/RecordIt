import { describe, expect, it } from "@jest/globals";

import { MemorySegmentRepository } from "../../../domain/memory";
import type { PcmChunk } from "../../recorder/types";
import {
  finalizeSegments,
  overlapTokenCount,
  shouldRestart,
  stitchText,
} from "../finalization";
import { createMockAsrAdapter } from "../mock";
import { selectAsrAdapter } from "../selector";
import type { RawSegment } from "../types";

function raw(segment: {
  startMs: number;
  endMs: number;
  text: string;
  confidence?: number;
}): RawSegment {
  return {
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text,
    confidence: segment.confidence ?? 0.9,
    isFinal: true,
  };
}

function chunkAt(startMs: number): PcmChunk {
  return {
    data: new Uint8Array(0),
    startMs,
    sampleRate: 16000,
    channels: 1,
  };
}

describe("selectAsrAdapter", () => {
  it("honours the mock flag first", () => {
    const selection = selectAsrAdapter({
      platform: "ios",
      osVersion: "26.0",
      useMock: true,
    });
    expect(selection.kind).toBe("mock");
    expect(selection.supported).toBe(true);
    expect(selection.source).toBe("mock");
    expect(selection.adapter).not.toBeNull();
  });

  it("routes iOS versions", () => {
    expect(
      selectAsrAdapter({ platform: "ios", osVersion: "26.1" }).kind,
    ).toBe("ios26");
    expect(
      selectAsrAdapter({ platform: "ios", osVersion: 25 }).kind,
    ).toBe("iosLegacy");
    expect(
      selectAsrAdapter({ platform: "ios", osVersion: "18.0" }).kind,
    ).toBe("iosLegacy");
    const old = selectAsrAdapter({ platform: "ios", osVersion: "17.4" });
    expect(old.kind).toBe("unsupported");
    expect(old.supported).toBe(false);
    expect(old.adapter).toBeNull();
  });

  it("routes Android and rejects unknown platforms", () => {
    expect(selectAsrAdapter({ platform: "android", osVersion: 15 }).kind).toBe(
      "androidSherpa",
    );
    const unknown = selectAsrAdapter({ platform: "desktop", osVersion: "1.0" });
    expect(unknown.supported).toBe(false);
    expect(unknown.kind).toBe("unsupported");
    expect(unknown.reason).toContain("desktop");
  });

  it("routes web to SpeechRecognition when the browser supports it", () => {
    const supported = selectAsrAdapter({ platform: "web", webSpeech: true });
    expect(supported.kind).toBe("web");
    expect(supported.supported).toBe(true);
    expect(supported.source).toBe("on_device");
    expect(supported.adapter).not.toBeNull();
    expect(supported.reason).toContain("SpeechRecognition");

    const unavailable = selectAsrAdapter({
      platform: "web",
      webSpeech: false,
    });
    expect(unavailable.kind).toBe("unsupported");
    expect(unavailable.supported).toBe(false);
    expect(unavailable.adapter).toBeNull();
    expect(unavailable.reason).toContain("Web SpeechRecognition");
  });
});

describe("text stitching", () => {
  it("removes duplicated latin overlap and keeps new text", () => {
    expect(overlapTokenCount("hello world again", "again this is next")).toBe(1);
    expect(stitchText("hello world again", "again this is next")).toBe(
      "hello world again this is next",
    );
    expect(overlapTokenCount("a b c d", "c d e f")).toBe(2);
    expect(stitchText("a b c d", "c d e f")).toBe("a b c d e f");
  });

  it("works per character for CJK and preserves non-overlap", () => {
    expect(overlapTokenCount("你好世界", "世界很大")).toBe(2);
    expect(stitchText("你好世界", "世界很大")).toBe("你好世界很大");
    expect(stitchText("hello", "world")).toBe("hello world");
  });
});

describe("shouldRestart", () => {
  it("opens the window at 45 s and closes it at 55 s", () => {
    expect(shouldRestart(44_000)).toBe(false);
    expect(shouldRestart(45_000)).toBe(true);
    expect(shouldRestart(55_000)).toBe(true);
    expect(shouldRestart(56_000)).toBe(false);
  });
});

describe("finalizeSegments", () => {
  it("sorts, clamps overlaps, drops empty text and assigns indexes", () => {
    const segments = finalizeSegments(
      [
        raw({ startMs: 1000, endMs: 2000, text: "second", confidence: 0.8 }),
        raw({ startMs: 0, endMs: 1000, text: "first", confidence: 2 }),
        raw({ startMs: 500, endMs: 1500, text: "overlap", confidence: 0.7 }),
        raw({ startMs: 3000, endMs: 3000, text: "   ", confidence: 0.5 }),
        raw({ startMs: 4000, endMs: 4600, text: "tiny", confidence: -1 }),
      ],
      { source: "on_device", sessionId: "sess" },
    );

    expect(segments).toHaveLength(4);
    expect(segments.map((segment) => segment.index)).toEqual([0, 1, 2, 3]);
    expect(segments.map((segment) => segment.zh)).toEqual([
      "first",
      "overlap",
      "second",
      "tiny",
    ]);
    expect(segments[1]!.startMs).toBe(1000);
    expect(segments[2]!.startMs).toBe(1500);
    expect(segments[0]!.confidence).toBe(1);
    expect(segments[3]!.confidence).toBe(0);
    expect(segments.every((segment) => segment.isFinal)).toBe(true);
    expect(segments.every((segment) => segment.source === "on_device")).toBe(
      true,
    );
    expect(segments.every((segment) => segment.sessionId === "sess")).toBe(true);
  });

  it("merges adjacent very short segments", () => {
    const merged = finalizeSegments(
      [
        raw({ startMs: 0, endMs: 1000, text: "甲" }),
        raw({ startMs: 1000, endMs: 1200, text: "乙" }),
      ],
      { source: "on_device", sessionId: "merge" },
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]!.zh).toBe("甲乙");
    expect(merged[0]!.endMs).toBe(1200);
  });

  it("splits long segments at token boundaries within the cap", () => {
    const text = Array.from({ length: 40 }, (_, index) => `w${index}`).join(" ");
    const split = finalizeSegments(
      [raw({ startMs: 0, endMs: 30000, text })],
      { source: "on_device", sessionId: "long", maxSegmentMs: 15000 },
    );
    expect(split.length).toBeGreaterThan(1);
    expect(split.map((segment) => segment.index)).toEqual(
      split.map((_, index) => index),
    );
    expect(
      split.every((segment) => segment.endMs - segment.startMs <= 15000),
    ).toBe(true);
    expect(split.map((segment) => segment.zh).join(" ")).toBe(text);
  });
});

describe("mock adapter", () => {
  it("emits partial then final per entry and populates the memory repository", async () => {
    const events: string[] = [];
    const finals: RawSegment[] = [];
    const adapter = createMockAsrAdapter([
      { startMs: 0, endMs: 1000, text: "你好", confidence: 0.9 },
      { startMs: 1000, endMs: 2000, text: "世界", confidence: 0.8 },
    ]);

    await adapter.start({
      sessionId: "sess_mock",
      language: "zh",
      onPartial: (segment) => {
        events.push(`partial:${segment.text}`);
      },
      onFinal: (segment) => {
        events.push(`final:${segment.text}`);
        finals.push(segment);
      },
      onError: (error) => {
        throw error;
      },
    });

    await adapter.push(chunkAt(1000));
    expect(events).toEqual(["partial:你好", "final:你好"]);

    await adapter.push(chunkAt(1500));
    expect(finals).toHaveLength(1);

    await adapter.push(chunkAt(2000));
    expect(events).toEqual([
      "partial:你好",
      "final:你好",
      "partial:世界",
      "final:世界",
    ]);

    const segments = finalizeSegments(finals, {
      source: "mock",
      sessionId: "sess_mock",
    });
    expect(segments.map((segment) => segment.index)).toEqual([0, 1]);
    expect(segments.map((segment) => segment.zh)).toEqual(["你好", "世界"]);

    const repository = new MemorySegmentRepository();
    for (const segment of segments) {
      await repository.upsertSegment(segment);
    }
    const stored = await repository.listSegments("sess_mock");
    expect(stored.map((segment) => segment.index)).toEqual([0, 1]);
    expect(stored.map((segment) => segment.zh)).toEqual(["你好", "世界"]);
  });
});
