/**
 * Repositories for the web build that survive a page reload.
 *
 * The repositories are the in-memory set from `../memory`. Every mutation
 * schedules a plain snapshot of them into a {@link PersistentStore}, and the
 * next page load re-inserts that snapshot before the app starts. Jobs are not
 * persisted: they belong to a page that no longer exists.
 */

import { createMemoryRepositories, type MemoryRepositoryOptions } from "../memory";
import type { Repositories } from "../repositories";
import type {
  ConsentRecord,
  Segment,
  SegmentTranslation,
  Session,
  StudyPackRecord,
} from "../types";
import type { PersistentStore } from "./persistent-store";

/** Key under which the snapshot of the persisted repositories is stored. */
const SNAPSHOT_KEY = "repositories";

/** Only snapshot version this build reads. */
const SNAPSHOT_VERSION = 1;

/** Delay that turns a burst of mutations into a single snapshot. */
const SNAPSHOT_DELAY_MS = 250;

/**
 * Plain image of the persisted repositories, stored under one key.
 *
 * Only records that belong to a stored session are listed, so the data of a
 * deleted session disappears from the snapshot by itself.
 */
export interface RepositorySnapshot {
  /** Snapshot format version; only `1` is read. */
  readonly version: 1;
  readonly sessions: readonly Session[];
  /** Segments of each session, keyed by session id. */
  readonly segments: Readonly<Record<string, readonly Segment[]>>;
  /** Translations of each segment that has some, keyed by segment id. */
  readonly translations: Readonly<Record<string, readonly SegmentTranslation[]>>;
  /** Latest consent record of each session that has one. */
  readonly consents: readonly ConsentRecord[];
  readonly packs: readonly StudyPackRecord[];
}

/** Repositories whose content is mirrored into a persistent store. */
export interface PersistentRepositories extends Repositories {
  /**
   * Cancels the pending snapshot and writes one now. Call it when the page is
   * hidden or closed, so nothing is left behind by the batching delay.
   */
  flush(): Promise<void>;
}

/** Options of {@link createPersistentRepositories}. */
export interface PersistentRepositoriesOptions {
  /** Receives every error raised while reading or writing the store. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Creates the in-memory repositories, re-inserts the snapshot stored under
 * `repositories`, and wraps their mutating methods so that every change ends
 * up in the store.
 *
 * A failed write never reaches the caller: it is passed to `onError` and the
 * repositories keep working. The same holds for a snapshot that cannot be
 * read; nothing is written to the store afterwards, so a transient read error
 * can never replace the stored sessions with an empty snapshot.
 */
export async function createPersistentRepositories(
  store: PersistentStore,
  options?: MemoryRepositoryOptions,
  persistentOptions: PersistentRepositoriesOptions = {},
): Promise<PersistentRepositories> {
  const inner = createMemoryRepositories(options);
  const onError = persistentOptions.onError;
  const report = (error: unknown): void => {
    if (onError === undefined) {
      return;
    }
    try {
      onError(error);
    } catch {
      // A reporting callback must not turn a survived failure into a crash.
    }
  };

  let writable = true;
  try {
    await restore(store, inner);
  } catch (error) {
    writable = false;
    report(error);
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let again = false;

  /** Schedules a snapshot, or asks the write in flight to run once more. */
  function schedule(): void {
    if (inFlight !== null) {
      // The snapshot being written may have been built before this mutation.
      again = true;
      return;
    }
    if (timer === null) {
      timer = setTimeout(() => {
        timer = null;
        void write();
      }, SNAPSHOT_DELAY_MS);
    }
  }

  /** Writes one snapshot now. Never rejects. */
  function write(): Promise<void> {
    const run = saveSnapshot();
    inFlight = run;
    const settled = (): void => {
      inFlight = null;
      if (again) {
        again = false;
        void write();
      }
    };
    void run.then(settled, settled);
    return run;
  }

  async function saveSnapshot(): Promise<void> {
    if (!writable) {
      return;
    }
    try {
      await store.save(SNAPSHOT_KEY, await buildSnapshot(inner));
    } catch (error) {
      // The repositories still hold the data, so they stay usable.
      report(error);
    }
  }

  async function flush(): Promise<void> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (inFlight === null) {
      void write();
    }
    // A mutation that lands during a write asks for one more write; that one
    // is awaited too, so `flush` resolves with everything stored so far.
    while (inFlight !== null) {
      await inFlight;
    }
  }

  /** Runs a mutating method and schedules a snapshot once it has succeeded. */
  const mutate = async <T>(operation: () => Promise<T>): Promise<T> => {
    const result = await operation();
    schedule();
    return result;
  };

  return {
    sessions: {
      createSession: (session) =>
        mutate(() => inner.sessions.createSession(session)),
      getSession: (id) => inner.sessions.getSession(id),
      listSessions: () => inner.sessions.listSessions(),
      updateSession: (id, patch) =>
        mutate(() => inner.sessions.updateSession(id, patch)),
      deleteSession: (id) => mutate(() => inner.sessions.deleteSession(id)),
    },
    consents: {
      createConsent: (record) =>
        mutate(() => inner.consents.createConsent(record)),
      getConsentBySession: (sessionId) =>
        inner.consents.getConsentBySession(sessionId),
    },
    segments: {
      upsertSegment: (segment) =>
        mutate(() => inner.segments.upsertSegment(segment)),
      listSegments: (sessionId) => inner.segments.listSegments(sessionId),
      deleteSegmentsBySession: (sessionId) =>
        mutate(() => inner.segments.deleteSegmentsBySession(sessionId)),
    },
    translations: {
      upsertTranslation: (translation) =>
        mutate(() => inner.translations.upsertTranslation(translation)),
      listTranslations: (segmentId) =>
        inner.translations.listTranslations(segmentId),
    },
    studyPacks: {
      savePack: (record) => mutate(() => inner.studyPacks.savePack(record)),
      getPack: (sessionId) => inner.studyPacks.getPack(sessionId),
    },
    // Jobs belong to the current page only.
    jobs: inner.jobs,
    flush,
  };
}

/** Builds the snapshot of everything that belongs to a stored session. */
async function buildSnapshot(
  inner: Repositories,
): Promise<RepositorySnapshot> {
  const sessions = await inner.sessions.listSessions();
  const segments = new Map<string, readonly Segment[]>();
  const translations = new Map<string, readonly SegmentTranslation[]>();
  const consents: ConsentRecord[] = [];
  const packs: StudyPackRecord[] = [];

  for (const session of sessions) {
    const own = await inner.segments.listSegments(session.id);
    segments.set(session.id, own);

    const consent = await inner.consents.getConsentBySession(session.id);
    if (consent !== null) {
      consents.push(consent);
    }

    const pack = await inner.studyPacks.getPack(session.id);
    if (pack !== null) {
      packs.push(pack);
    }

    for (const segment of own) {
      const translated = await inner.translations.listTranslations(segment.id);
      if (translated.length > 0) {
        translations.set(segment.id, translated);
      }
    }
  }

  return {
    version: SNAPSHOT_VERSION,
    sessions,
    segments: Object.fromEntries(segments),
    translations: Object.fromEntries(translations),
    consents,
    packs,
  };
}

/**
 * Re-inserts a stored snapshot into freshly created repositories.
 *
 * A value that is missing, not an object or written by another version is
 * ignored. Records are re-inserted in dependency order and each one is on its
 * own: a record the repositories reject, or whose parent record was not
 * stored, is skipped and the rest is still restored.
 */
async function restore(
  store: PersistentStore,
  inner: Repositories,
): Promise<void> {
  const value = await store.load(SNAPSHOT_KEY);
  if (!isObject(value) || value.version !== SNAPSHOT_VERSION) {
    return;
  }

  const sessionIds = new Set<string>();
  for (const session of asList(value.sessions)) {
    if (!isSessionEntry(session)) {
      continue;
    }
    if (await reinsert(() => inner.sessions.createSession(session))) {
      sessionIds.add(session.id);
    }
  }

  for (const consent of asList(value.consents)) {
    if (isConsentEntry(consent) && sessionIds.has(consent.sessionId)) {
      await reinsert(() => inner.consents.createConsent(consent));
    }
  }

  const segmentIds = new Set<string>();
  for (const group of asGroups(value.segments)) {
    for (const segment of group) {
      if (!isSegmentEntry(segment) || !sessionIds.has(segment.sessionId)) {
        continue;
      }
      if (await reinsert(() => inner.segments.upsertSegment(segment))) {
        segmentIds.add(segment.id);
      }
    }
  }

  for (const group of asGroups(value.translations)) {
    for (const translation of group) {
      if (
        isTranslationEntry(translation) &&
        segmentIds.has(translation.segmentId)
      ) {
        await reinsert(() => inner.translations.upsertTranslation(translation));
      }
    }
  }

  for (const pack of asList(value.packs)) {
    if (isPackEntry(pack) && sessionIds.has(pack.sessionId)) {
      await reinsert(() => inner.studyPacks.savePack(pack));
    }
  }
}

/** Re-inserts one record; `false` when the repositories reject it. */
async function reinsert(insert: () => Promise<unknown>): Promise<boolean> {
  try {
    await insert();
    return true;
  } catch {
    // One rejected record must not stop the rest of the snapshot.
    return false;
  }
}

/**
 * Snapshot records are trusted for every field but the ones the restore
 * routes by (their id and the id of their parent), which must be strings.
 * The snapshot version vouches for the remaining fields.
 */
function hasStringFields(
  value: unknown,
  fields: readonly string[],
): boolean {
  return (
    isObject(value) && fields.every((field) => typeof value[field] === "string")
  );
}

function isSessionEntry(value: unknown): value is Session {
  return hasStringFields(value, ["id"]);
}

function isConsentEntry(value: unknown): value is ConsentRecord {
  return hasStringFields(value, ["id", "sessionId"]);
}

function isSegmentEntry(value: unknown): value is Segment {
  return hasStringFields(value, ["id", "sessionId"]);
}

function isTranslationEntry(value: unknown): value is SegmentTranslation {
  return hasStringFields(value, ["id", "segmentId"]);
}

function isPackEntry(value: unknown): value is StudyPackRecord {
  return hasStringFields(value, ["sessionId"]);
}

/** Tells a plain object from `null`, an array and a primitive. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The items of `value` when it is an array; nothing otherwise. */
function asList(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The record lists of a `{ id: records }` section, whatever its keys. */
function asGroups(value: unknown): readonly (readonly unknown[])[] {
  return isObject(value) ? Object.values(value).map(asList) : [];
}
