import { afterEach, describe, expect, it, jest } from "@jest/globals";

import {
  createMemoryPersistentStore,
  createPersistentRepositories,
} from "@/domain/browser";
import type { PersistentStore } from "@/domain/browser/persistent-store";
import { createMemoryRepositories } from "@/domain/memory";
import type { Repositories } from "@/domain/repositories";

import {
  acquirePageLock,
  clearSavedStorageWarningForTests,
  getBrowserRepositories,
  getSavedStorageWarning,
  type PageLockManager,
  reportSavedStorageError,
  resetBrowserRepositoriesForTests,
} from "../browser-repositories";

/** Name of the Web Lock documented by `../browser-repositories`. */
const PAGE_LOCK_NAME = "recordit-repositories";

/** Warning documented by `../browser-repositories`. */
const SAVED_STORAGE_WARNING =
  "Sessions cannot be saved in this browser: they will disappear when the page reloads.";

/** The part of `window` the module uses, with its listeners observable. */
interface FakeWindow {
  /** Number of listeners registered for `type`. */
  listenerCount(type: string): number;
  addEventListener(type: string, listener: () => void): void;
  /** Calls every listener registered for `type`. */
  dispatch(type: string): void;
}

/** A fake Web Locks manager that also shows which locks it granted. */
interface FakeLockManager extends PageLockManager {
  /** Names of the locks granted through this manager. */
  granted(): readonly string[];
  /** Names of the granted locks whose callback has returned. */
  released(): readonly string[];
  /** Makes `query` report `name` as held by this document. */
  holdInThisDocument(name: string): void;
}

function fakeWindow(): FakeWindow {
  const listeners = new Map<string, (() => void)[]>();
  return {
    listenerCount(type) {
      return listeners.get(type)?.length ?? 0;
    },
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    dispatch(type) {
      for (const listener of listeners.get(type) ?? []) {
        listener();
      }
    },
  };
}

/**
 * A fake Web Locks manager that behaves like the real one. `query` reports
 * only the locks granted through it, so a lock that another page holds is
 * noticed by `request` alone, which then passes `null` to its callback.
 */
function fakeLockManager(
  otherPagesHold: readonly string[] = [],
): FakeLockManager {
  const heldHere = new Set<string>();
  const granted: string[] = [];
  const released: string[] = [];
  return {
    granted: () => granted,
    released: () => released,
    holdInThisDocument(name) {
      heldHere.add(name);
    },
    async query() {
      return { held: [...heldHere].map((name) => ({ name })) };
    },
    request(name, options, callback) {
      if (options.ifAvailable !== true) {
        return Promise.reject(new Error("The fake never waits for a lock."));
      }
      if (heldHere.has(name) || otherPagesHold.includes(name)) {
        return callback(null).then(() => undefined);
      }
      heldHere.add(name);
      granted.push(name);
      return callback({}).then(() => {
        released.push(name);
      });
    },
  };
}

/** A store whose every request fails, like a database the browser has blocked. */
function failingStore(): PersistentStore {
  const failure = (): Promise<never> =>
    Promise.reject(new Error("IndexedDB is closed."));
  return { load: failure, save: failure, clear: failure };
}

/** Whether `repos` is the persistent set, which alone can flush a snapshot. */
function canFlush(repos: Repositories): boolean {
  return typeof (repos as unknown as { flush?: unknown }).flush === "function";
}

/** Runs `run` with `window` bound to `fake`, then restores the global. */
async function withFakeWindow<T>(
  fake: FakeWindow,
  run: () => Promise<T>,
): Promise<T> {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: fake,
  });
  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", previous);
    }
  }
}

/** A factory that creates the shared set from `repos`. */
function factoryFor(repos: Repositories) {
  return jest.fn<() => Promise<Repositories>>(async () => repos);
}

describe("getBrowserRepositories", () => {
  afterEach(() => {
    resetBrowserRepositoriesForTests();
    clearSavedStorageWarningForTests();
  });

  it("returns the same promise for repeated calls and creates the set once", async () => {
    const repos = createMemoryRepositories();
    const factory = factoryFor(repos);

    const first = getBrowserRepositories(factory);
    const second = getBrowserRepositories(factory);

    expect(second).toBe(first);
    await expect(first).resolves.toBe(repos);
    expect(factory).toHaveBeenCalledTimes(1);
    // Later calls share the set even when they pass no factory.
    expect(getBrowserRepositories()).toBe(first);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("falls back to a usable in-memory set when the factory rejects", async () => {
    const factory = jest.fn<() => Promise<Repositories>>(async () => {
      throw new Error("IndexedDB is not available");
    });

    const repos = await getBrowserRepositories(factory);

    await expect(repos.sessions.listSessions()).resolves.toEqual([]);
    await repos.sessions.createSession({
      id: "session-after-fallback",
      startedAt: 1,
      status: "stopped",
      platform: "web",
      asrEngine: "fixture",
      targetLanguage: "en",
      packStatus: "none",
    });
    await expect(repos.sessions.listSessions()).resolves.toHaveLength(1);
    // The fallback becomes the shared set and is not created again.
    await expect(getBrowserRepositories(factory)).resolves.toBe(repos);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("falls back the same way when the factory throws instead of rejecting", async () => {
    const factory = jest.fn<() => Promise<Repositories>>(() => {
      throw new Error("IndexedDB is blocked");
    });

    const repos = await getBrowserRepositories(factory);

    await expect(repos.sessions.listSessions()).resolves.toEqual([]);
  });

  it("creates a new set from the factory after a reset", async () => {
    const firstRepos = createMemoryRepositories();
    const secondRepos = createMemoryRepositories();
    const firstFactory = factoryFor(firstRepos);
    const secondFactory = factoryFor(secondRepos);

    const first = getBrowserRepositories(firstFactory);
    await expect(first).resolves.toBe(firstRepos);

    resetBrowserRepositoriesForTests();

    const second = getBrowserRepositories(secondFactory);
    expect(second).not.toBe(first);
    await expect(second).resolves.toBe(secondRepos);
    expect(secondFactory).toHaveBeenCalledTimes(1);
    expect(firstFactory).toHaveBeenCalledTimes(1);
  });

  it("flushes the shared set when the page is hidden, if the set can flush", async () => {
    const fake = fakeWindow();
    const flush = jest.fn<() => Promise<void>>(async () => undefined);
    const flushable: Repositories & { flush: () => Promise<void> } = {
      ...createMemoryRepositories(),
      flush,
    };

    await withFakeWindow(fake, async () => {
      await expect(getBrowserRepositories(factoryFor(flushable))).resolves.toBe(
        flushable,
      );

      expect(fake.listenerCount("pagehide")).toBe(1);
      fake.dispatch("pagehide");
      expect(flush).toHaveBeenCalledTimes(1);

      // A set without a flush method gets no listener.
      resetBrowserRepositoriesForTests();
      const plain = createMemoryRepositories();
      await getBrowserRepositories(factoryFor(plain));
      expect(fake.listenerCount("pagehide")).toBe(1);
    });
  });

  it("keeps a tab that cannot take the page lock on in-memory repositories", async () => {
    // Another tab holds the lock, which only the request finds out.
    const locks = fakeLockManager([PAGE_LOCK_NAME]);

    const repos = await getBrowserRepositories(undefined, locks);

    // Without a flush method the set does not mirror into storage, so this
    // tab cannot replace the sessions the other tab saved.
    expect(canFlush(repos)).toBe(false);
    await expect(repos.sessions.listSessions()).resolves.toEqual([]);
    expect(locks.granted()).toEqual([]);
  });

  it("has a tab that can take the page lock hold it for the life of the page", async () => {
    const locks = fakeLockManager();

    const repos = await getBrowserRepositories(undefined, locks);

    expect(locks.granted()).toEqual([PAGE_LOCK_NAME]);
    expect(locks.released()).toEqual([]);
    await expect(repos.sessions.listSessions()).resolves.toEqual([]);
  });
});

describe("acquirePageLock", () => {
  it("returns false without asking when the document already holds the lock", async () => {
    const locks = fakeLockManager();
    locks.holdInThisDocument(PAGE_LOCK_NAME);
    const request = jest.spyOn(locks, "request");

    await expect(acquirePageLock(locks, PAGE_LOCK_NAME)).resolves.toBe(false);

    expect(request).not.toHaveBeenCalled();
  });

  it("takes a free lock and holds it for the life of the page", async () => {
    const locks = fakeLockManager();

    await expect(acquirePageLock(locks, PAGE_LOCK_NAME)).resolves.toBe(true);

    expect(locks.granted()).toEqual([PAGE_LOCK_NAME]);
    // The callback never returns, so the lock is never released.
    expect(locks.released()).toEqual([]);
  });

  it("returns false when another page holds the lock", async () => {
    const locks = fakeLockManager([PAGE_LOCK_NAME]);

    await expect(acquirePageLock(locks, PAGE_LOCK_NAME)).resolves.toBe(false);

    expect(locks.granted()).toEqual([]);
  });

  it("returns false when the request resolves with null", async () => {
    const locks: PageLockManager = {
      query: async () => ({ held: [] }),
      request: async () => null,
    };

    await expect(acquirePageLock(locks, PAGE_LOCK_NAME)).resolves.toBe(false);
  });

  it("returns false when the Web Locks API fails", async () => {
    const failure = new Error("The document is not allowed to hold locks.");
    const queryFails: PageLockManager = {
      query: () => Promise.reject(failure),
      request: async () => true,
    };
    const requestFails: PageLockManager = {
      query: async () => ({ held: [] }),
      request: () => Promise.reject(failure),
    };

    await expect(
      acquirePageLock(queryFails, PAGE_LOCK_NAME),
    ).resolves.toBe(false);
    await expect(
      acquirePageLock(requestFails, PAGE_LOCK_NAME),
    ).resolves.toBe(false);
  });
});

describe("saved storage warning", () => {
  afterEach(() => {
    clearSavedStorageWarningForTests();
  });

  it("is raised by the first storage error the persistent set reports", async () => {
    expect(getSavedStorageWarning()).toBeNull();

    // The snapshot cannot be read, which the set reports instead of failing.
    await createPersistentRepositories(failingStore(), undefined, {
      onError: reportSavedStorageError,
    });

    expect(getSavedStorageWarning()).toBe(SAVED_STORAGE_WARNING);
  });

  it("stays unset while the browser storage works", async () => {
    const repos = await createPersistentRepositories(
      createMemoryPersistentStore(),
      undefined,
      { onError: reportSavedStorageError },
    );

    expect(getSavedStorageWarning()).toBeNull();
    await expect(repos.sessions.listSessions()).resolves.toEqual([]);
  });

  it("is cleared for tests", () => {
    reportSavedStorageError();
    expect(getSavedStorageWarning()).toBe(SAVED_STORAGE_WARNING);

    clearSavedStorageWarningForTests();

    expect(getSavedStorageWarning()).toBeNull();
  });
});
