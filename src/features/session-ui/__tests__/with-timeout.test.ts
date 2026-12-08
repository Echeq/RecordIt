import {
  afterEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

import { withTimeout } from "../with-timeout";

describe("withTimeout", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("resolves with the wrapped value when the promise beats the timer", async () => {
    jest.useFakeTimers();

    await expect(
      withTimeout(Promise.resolve("done"), 1_000, "too late"),
    ).resolves.toBe("done");
    // The losing timer must be cleared, not left pending.
    expect(jest.getTimerCount()).toBe(0);
  });

  it("propagates the wrapped rejection", async () => {
    jest.useFakeTimers();

    await expect(
      withTimeout(
        Promise.reject(new Error("boom")),
        1_000,
        "too late",
      ),
    ).rejects.toThrow("boom");
    expect(jest.getTimerCount()).toBe(0);
  });

  it("rejects with the timeout message when the promise never settles", async () => {
    jest.useFakeTimers();
    const pending = new Promise<string>(() => undefined);
    const raced = withTimeout(pending, 1_000, "Transcription stop timed out");

    const expectation = expect(raced).rejects.toThrow(
      "Transcription stop timed out",
    );
    await jest.advanceTimersByTime(1_000);
    await expectation;
  });

  it("does not leave the losing timer pending after a timeout", async () => {
    jest.useFakeTimers();
    const raced = withTimeout(
      new Promise<string>(() => undefined),
      500,
      "Recorder stop timed out",
    );

    const expectation = expect(raced).rejects.toThrow(
      "Recorder stop timed out",
    );
    await jest.advanceTimersByTime(500);
    await expectation;
    expect(jest.getTimerCount()).toBe(0);
  });
});
