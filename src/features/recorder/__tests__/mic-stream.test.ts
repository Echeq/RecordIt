import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

import {
  MIC_UNAVAILABLE_MESSAGE,
  acquireMicStream,
  peekMicStream,
  releaseMicStream,
} from "../mic-stream";

interface FakeStream {
  getTracks(): { stop(): void }[];
}

const originalNavigator = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);

function setNavigator(value: unknown): void {
  Object.defineProperty(globalThis, "navigator", {
    value,
    configurable: true,
    writable: true,
  });
}

function restoreNavigator(): void {
  if (originalNavigator !== undefined) {
    Object.defineProperty(globalThis, "navigator", originalNavigator);
  } else {
    delete (globalThis as unknown as { navigator?: unknown }).navigator;
  }
}

/** One fresh stream with one observable `stop` per track. */
function makeStream(): { stop: () => void; stream: FakeStream } {
  const stop = jest.fn<() => void>();
  return {
    stop,
    stream: {
      getTracks: () => [{ stop }],
    },
  };
}

/** Lets a test resolve its getUserMedia promise manually. */
type Deferred = {
  promise: Promise<FakeStream>;
  resolve: (value: FakeStream) => void;
  reject: (error: unknown) => void;
};

function deferred(): Deferred {
  let resolve!: (value: FakeStream) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<FakeStream>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Drains the microtask queue (and one macrotask) so release effects land. */
async function flush(): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("mic-stream", () => {
  let getUserMedia: jest.Mock<() => Promise<FakeStream>>;

  beforeEach(() => {
    releaseMicStream();
    getUserMedia = jest.fn<() => Promise<FakeStream>>();
  });

  afterEach(() => {
    releaseMicStream();
    restoreNavigator();
  });

  function install(): void {
    setNavigator({ mediaDevices: { getUserMedia } });
  }

  it("acquires once and serves later callers from the cache", async () => {
    const { stop, stream } = makeStream();
    getUserMedia.mockResolvedValue(stream);
    install();

    const first = await acquireMicStream();
    const second = await acquireMicStream();

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    // The cached stream stays open: only releaseMicStream stops tracks.
    expect(stop).not.toHaveBeenCalled();
  });

  it("collapses concurrent acquires onto one getUserMedia request", async () => {
    const { stream } = makeStream();
    const gate = deferred();
    getUserMedia.mockImplementation(() => gate.promise);
    install();

    const first = acquireMicStream();
    const second = acquireMicStream();
    gate.resolve(stream);

    await expect(first).resolves.toBe(stream);
    await expect(second).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("releaseMicStream stops the tracks and clears the cache", async () => {
    // A fresh fake stream per acquire: the two acquisitions must hand back
    // DISTINCT streams once the cache was cleared in between.
    const created: { stop: () => void; stream: FakeStream }[] = [];
    getUserMedia.mockImplementation(() => {
      const made = makeStream();
      created.push(made);
      return Promise.resolve(made.stream);
    });
    install();

    const first = await acquireMicStream();
    releaseMicStream();
    // Track stopping is scheduled on the settled promise: drain one tick.
    await flush();
    expect(created[0]?.stop).toHaveBeenCalledTimes(1);

    // A released cache forces a fresh getUserMedia for the next caller.
    const second = await acquireMicStream();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);
    expect(created[1]?.stream).toBe(second);
  });

  it("stops the tracks as soon as an in-flight acquisition settles after release", async () => {
    const { stop, stream } = makeStream();
    const gate = deferred();
    getUserMedia.mockImplementation(() => gate.promise);
    install();

    const pending = acquireMicStream();
    releaseMicStream();
    gate.resolve(stream);
    await pending;
    await flush();

    expect(stop).toHaveBeenCalledTimes(1);
    // And nothing stays cached from the released acquisition.
    expect(peekMicStream()).toBeNull();
  });

  it("evicts a failed acquisition so the next caller retries", async () => {
    const { stream } = makeStream();
    getUserMedia.mockRejectedValueOnce(new Error("denied by device"));
    getUserMedia.mockResolvedValue(stream);
    install();

    await expect(acquireMicStream()).rejects.toThrow("denied by device");
    await expect(acquireMicStream()).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("peekMicStream never acquires and mirrors the cache", async () => {
    const { stream } = makeStream();
    getUserMedia.mockResolvedValue(stream);
    install();

    // Observing must not open the microphone.
    expect(peekMicStream()).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();

    await acquireMicStream();
    expect(peekMicStream()).toBe(stream);

    releaseMicStream();
    expect(peekMicStream()).toBeNull();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("peekMicStream stays null while an acquisition is still pending", () => {
    const gate = deferred();
    getUserMedia.mockImplementation(() => gate.promise);
    install();

    const pending = acquireMicStream();
    expect(peekMicStream()).toBeNull();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    gate.resolve(makeStream().stream);
    return pending.then(() => undefined);
  });

  it("rejects with the exact unavailable message when mediaDevices is missing", async () => {
    setNavigator({});
    await expect(acquireMicStream()).rejects.toThrow(
      new Error(MIC_UNAVAILABLE_MESSAGE),
    );
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("does not cache the no-mediaDevices rejection: a later install works", async () => {
    setNavigator({});
    await expect(acquireMicStream()).rejects.toThrow(MIC_UNAVAILABLE_MESSAGE);

    const { stream } = makeStream();
    getUserMedia.mockResolvedValue(stream);
    install();
    await expect(acquireMicStream()).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("releaseMicStream is a safe no-op with nothing held", () => {
    expect(() => releaseMicStream()).not.toThrow();
    expect(peekMicStream()).toBeNull();
  });
});
