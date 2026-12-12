/**
 * The one repository set a browser page shares.
 *
 * The live-session dependencies are built once per language pair, so on the
 * web every pair used to create its own in-memory repositories. Storage that
 * survives a page reload cannot be split that way: two sets would overwrite
 * each other's saved data. Every caller therefore takes its repositories from
 * here. The first call creates the set and every later call gets the same
 * promise.
 *
 * Two tabs are in the same position: each has its own page with its own copy
 * of the repositories. The page that holds the Web Lock saves the sessions;
 * any other tab keeps its repositories in memory instead of replacing the
 * sessions the first tab saved.
 */

import { createMemoryRepositories } from "@/domain/memory";
import type { Repositories } from "@/domain/repositories";

/** A repository set that can push pending writes to durable storage. */
interface FlushableRepositories {
  flush(): unknown;
}

/** The part of `window` that announces the page going away. */
interface PageLifecycleTarget {
  addEventListener(type: "pagehide", listener: () => void): void;
}

/** What {@link PageLockManager.query} reports about a document's locks. */
export interface PageLockSnapshot {
  /** The locks the document holds, when it holds any. */
  readonly held?: readonly { readonly name?: string }[];
}

/**
 * The part of the Web Locks API the page lock uses; `navigator.locks` has
 * exactly this shape.
 */
export interface PageLockManager {
  /** Reports the locks this document holds. */
  query(): Promise<PageLockSnapshot>;
  /**
   * Runs `callback` while it holds the lock called `name`. With
   * `ifAvailable` a lock that another holder has is not waited for: the
   * callback then receives `null`, or the request resolves with it.
   */
  request(
    name: string,
    options: { readonly ifAvailable: true },
    callback: (lock: object | null) => Promise<unknown>,
  ): Promise<unknown>;
}

/** Name of the Web Lock held by the page that saves the repositories. */
const PAGE_LOCK_NAME = "recordit-repositories";

/** Warning shown from the first failed read or write of the browser storage. */
const SAVED_STORAGE_WARNING =
  "Sessions cannot be saved in this browser: they will disappear when the page reloads.";

/** The shared set; empty until the first call. */
let shared: Promise<Repositories> | undefined;

/** The storage warning once the browser storage has failed; `null` before. */
let savedStorageWarning: string | null = null;
let persistentBrowserStorage = false;
export function hasPersistentBrowserStorage(): boolean {
  return persistentBrowserStorage && savedStorageWarning === null;
}

/** Creates the repository set of a page with the given Web Locks manager. */
type RepositoryFactory = (
  lockManager: PageLockManager | null,
) => Promise<Repositories>;

/**
 * Creates the default set: browser storage, or memory without IndexedDB.
 *
 * A page that cannot take the lock does not get the persistent set either.
 * Another tab holds the lock and saves its own sessions, and a snapshot
 * written from here would replace them, so such a page keeps its
 * repositories in memory only.
 */
async function createDefaultRepositories(
  lockManager: PageLockManager | null,
): Promise<Repositories> {
  if (
    lockManager !== null &&
    !(await acquirePageLock(lockManager, PAGE_LOCK_NAME))
  ) {
    // Another tab is saving its sessions: this one must not overwrite them.
    return createMemoryRepositories();
  }
  // Loaded on first use so native bundles, and tests that inject their own
  // factory, never evaluate the browser storage modules.
  const [persistentRepositories, persistentStore] = await Promise.all([
    import("@/domain/browser/persistent-repositories"),
    import("@/domain/browser/persistent-store"),
  ]);
  const durableStore = persistentStore.createIndexedDbPersistentStore();
  persistentBrowserStorage = durableStore !== null;
  return persistentRepositories.createPersistentRepositories(
    durableStore ?? persistentStore.createMemoryPersistentStore(),
    undefined,
    { onError: reportSavedStorageError },
  );
}

/**
 * Returns the Web Locks manager of this context, or `null` where there is
 * none (React Native, Node, a sandboxed frame).
 */
function findPageLockManager(): PageLockManager | null {
  try {
    // The DOM lib declares `navigator` and its `locks` as always present.
    // Hermes has neither, and a sandboxed frame throws when they are read.
    const locks: PageLockManager | undefined = globalThis.navigator?.locks;
    return locks === undefined ? null : locks;
  } catch {
    return null;
  }
}

/**
 * Takes the exclusive lock called `name` and holds it until the page closes.
 *
 * Resolves `true` when this page holds the lock. Resolves `false` when
 * another holder has it, and when the Web Locks API fails: a page that cannot
 * prove it holds the lock must not write what the lock protects.
 */
export async function acquirePageLock(
  locks: PageLockManager,
  name: string,
): Promise<boolean> {
  try {
    const snapshot = await locks.query();
    if ((snapshot.held ?? []).some((lock) => lock.name === name)) {
      return false;
    }
    return await new Promise<boolean>((resolve) => {
      const request = locks.request(name, { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resolve(false);
          return Promise.resolve();
        }
        resolve(true);
        // A callback that never settles holds the lock until the page closes.
        return new Promise<never>(() => undefined);
      });
      // A request that settles was not granted: a granted one stays pending
      // with its callback for as long as the page lives.
      void request.then(
        () => resolve(false),
        () => resolve(false),
      );
    });
  } catch {
    // A page that cannot ask for the lock cannot prove that it holds it.
    return false;
  }
}

/** Whether `repos` exposes a `flush` method. */
function isFlushable(
  repos: Repositories,
): repos is Repositories & FlushableRepositories {
  return typeof (repos as unknown as { flush?: unknown }).flush === "function";
}

/** Whether `value` can announce that the page is going away. */
function isPageLifecycleTarget(value: unknown): value is PageLifecycleTarget {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { addEventListener?: unknown }).addEventListener ===
      "function"
  );
}

/** The `window` of this context, when it can announce `pagehide`. */
function pageLifecycleTarget(): PageLifecycleTarget | null {
  return typeof window !== "undefined" && isPageLifecycleTarget(window)
    ? window
    : null;
}

/** Makes a set that can flush do so whenever the page goes away. */
function flushOnPageHide(repos: Repositories): void {
  const target = pageLifecycleTarget();
  if (target === null || !isFlushable(repos)) {
    return;
  }
  try {
    target.addEventListener("pagehide", () => {
      // The page is closing: a failed flush can be neither reported nor retried.
      void Promise.resolve(repos.flush()).catch(() => undefined);
    });
  } catch {
    // A page that cannot report `pagehide` keeps its usual write timing.
  }
}

/**
 * Returns the repository set shared by the whole page.
 *
 * The first call creates the set with `factory` (the persistent browser set by
 * default) and later calls return the same promise, whatever factory they
 * pass. `lockManager` replaces the Web Locks manager the default factory
 * takes its lock through; a page has only one, so tests inject theirs. When
 * creation fails the page falls back to in-memory repositories, which then
 * stay the shared set, so this function never rejects.
 */
export function getBrowserRepositories(
  factory: RepositoryFactory = createDefaultRepositories,
  lockManager?: PageLockManager | null,
): Promise<Repositories> {
  if (shared === undefined) {
    // The factory runs in a later microtask, so `shared` is already in place
    // if the factory calls back into this function, and a synchronous throw is
    // caught like a rejection.
    shared = Promise.resolve()
      .then(() =>
        factory(
          lockManager === undefined ? findPageLockManager() : lockManager,
        ),
      )
      .catch(() => createMemoryRepositories())
      .then((repos) => {
        flushOnPageHide(repos);
        return repos;
      });
  }
  return shared;
}

/** Forgets the shared set so the next call creates a new one. */
export function resetBrowserRepositoriesForTests(): void {
  shared = undefined;
}

/**
 * Receives every error of the browser storage, as the `onError` of the
 * persistent set. The repositories keep working without the storage, so the
 * user is warned instead of seeing a failure.
 */
export function reportSavedStorageError(): void {
  savedStorageWarning = SAVED_STORAGE_WARNING;
}

/**
 * The warning about sessions that cannot be saved, from the first failed read
 * or write of the browser storage on; `null` while the storage works.
 */
export function getSavedStorageWarning(): string | null {
  return savedStorageWarning;
}

/** Forgets a recorded storage warning so a test starts without one. */
export function clearSavedStorageWarningForTests(): void {
  savedStorageWarning = null;
}
