import { describe, expect, it } from "@jest/globals";

import {
  aggregateProgress,
  decodeLoadingFailure,
  loadingFailureMessage,
  overallProgress,
} from "../loading";

describe("loadingFailureMessage", () => {
  it("prefixes Error- and URL-encodes the message", () => {
    expect(loadingFailureMessage("Mic failed")).toBe("Error-Mic%20failed");
    expect(loadingFailureMessage("a/b?c")).toBe("Error-a%2Fb%3Fc");
  });
});

describe("decodeLoadingFailure", () => {
  it("round-trips a loading failure param", () => {
    const param = loadingFailureMessage("Microphone access failed: denied");
    expect(decodeLoadingFailure(param)).toBe(
      "Microphone access failed: denied",
    );
  });

  it("tolerates a param without the prefix and malformed escapes", () => {
    expect(decodeLoadingFailure("plain message")).toBe("plain message");
    expect(decodeLoadingFailure("Error-%ZZ")).toBe("%ZZ");
  });
});

describe("aggregateProgress / overallProgress", () => {
  it("keeps the max per file and reports the overall maximum", () => {
    let files = aggregateProgress({}, 40, "model.onnx");
    expect(overallProgress(files)).toBe(40);
    files = aggregateProgress(files, 25, "model.onnx");
    expect(overallProgress(files)).toBe(40);
    files = aggregateProgress(files, 100, "model.onnx");
    expect(overallProgress(files)).toBe(100);
    // A second file cannot drag the percentage backwards.
    files = aggregateProgress(files, 10, "tokenizer.json");
    expect(overallProgress(files)).toBe(100);
  });

  it("clamps percentages and buckets unnamed files together", () => {
    let files = aggregateProgress({}, 150);
    files = aggregateProgress(files, -5);
    expect(overallProgress(files)).toBe(100);
  });

  it("reports 0 before any progress arrives", () => {
    expect(overallProgress({})).toBe(0);
  });
});
