/**
 * Key/value persistence for the web build.
 *
 * A store keeps plain values under string keys across page reloads. The
 * repositories themselves stay in memory; `./persistent-repositories` mirrors
 * them into a store, so no repository depends on a browser API.
 */

/** Minimal key/value persistence. */
export interface PersistentStore {
  /** Resolves the value stored under `key`, or `null` when there is none. */
  load(key: string): Promise<unknown>;
  /** Replaces the value stored under `key`. */
  save(key: string, value: unknown): Promise<void>;
  /** Removes every stored value. */
  clear(): Promise<void>;
}

/**
 * Creates a store that keeps its values in memory; for tests, and as a
 * fallback where IndexedDB is unavailable.
 */
export function createMemoryPersistentStore(): PersistentStore {
  const entries = new Map<string, unknown>();
  return {
    async load(key: string): Promise<unknown> {
      return entries.get(key) ?? null;
    },
    async save(key: string, value: unknown): Promise<void> {
      entries.set(key, value);
    },
    async clear(): Promise<void> {
      entries.clear();
    },
  };
}

/** Options of {@link createIndexedDbPersistentStore}. */
export interface IndexedDbPersistentStoreOptions {
  /** IndexedDB database name. Defaults to `recordit`. */
  readonly dbName?: string;
  /** Name of the object store inside the database. Defaults to `keyval`. */
  readonly storeName?: string;
}

const DEFAULT_DATABASE_NAME = "recordit";
const DEFAULT_STORE_NAME = "keyval";

/**
 * Creates a store backed by IndexedDB through the raw API, or `null` where
 * `globalThis.indexedDB` is unavailable (React Native, Node, a sandboxed
 * frame).
 *
 * Every method rejects when IndexedDB fails, after trying the request once more
 * on a new connection; the caller decides what to do.
 */
export function createIndexedDbPersistentStore(
  options: IndexedDbPersistentStoreOptions = {},
): PersistentStore | null {
  const factory = findIndexedDb();
  if (factory === null) {
    return null;
  }
  const dbName = options.dbName ?? DEFAULT_DATABASE_NAME;
  const storeName = options.storeName ?? DEFAULT_STORE_NAME;
  let connection: Promise<IDBDatabase> | null = null;

  /**
   * Makes the next request open a new connection instead of reusing
   * `pending`.
   */
  const forget = (pending: Promise<IDBDatabase>): void => {
    if (connection === pending) {
      connection = null;
    }
  };

  /** Reuses the open connection, opening the database on first use. */
  const connect = (): Promise<IDBDatabase> => {
    if (connection !== null) {
      return connection;
    }
    const pending = openDatabase(factory, dbName, storeName);
    connection = pending;
    // A connection that failed to open, or was closed, is not reused.
    void pending.then(
      (database) => {
        // Another tab upgrades the database: let it, and reopen afterwards.
        database.onversionchange = () => {
          database.close();
          forget(pending);
        };
      },
      () => forget(pending),
    );
    return pending;
  };

  /**
   * Runs `operation` on the open connection. When the operation fails, the
   * connection is closed and forgotten, and the operation runs once more on a
   * new connection: the browser can close a connection without the store
   * noticing, for example when it restores the page from the back-forward
   * cache, and every request made on a closed connection fails.
   */
  const transact = async <T>(
    operation: (database: IDBDatabase) => Promise<T>,
  ): Promise<T> => {
    const pending = connect();
    const database = await pending;
    try {
      return await operation(database);
    } catch {
      forget(pending);
      // Transactions already running still finish; the connection only stops
      // taking new ones.
      database.close();
      return operation(await connect());
    }
  };

  return {
    load(key: string): Promise<unknown> {
      return transact((database) => read(database, storeName, key));
    },
    save(key: string, value: unknown): Promise<void> {
      return transact((database) =>
        commit(database, storeName, (store) => {
          store.put(value, key);
        }),
      );
    },
    clear(): Promise<void> {
      return transact((database) =>
        commit(database, storeName, (store) => {
          store.clear();
        }),
      );
    },
  };
}

/** Returns the IndexedDB factory, or `null` on a platform that has none. */
function findIndexedDb(): IDBFactory | null {
  try {
    // The DOM lib declares the property as always present. Hermes has none,
    // and a sandboxed frame throws when it is read.
    const factory: IDBFactory | undefined = globalThis.indexedDB;
    return factory === undefined ? null : factory;
  } catch {
    return null;
  }
}

/**
 * Opens the database and makes sure it holds the object store, creating it
 * when the database is new or predates the store.
 */
function openDatabase(
  factory: IDBFactory,
  dbName: string,
  storeName: string,
): Promise<IDBDatabase> {
  return openConnection(factory, dbName, storeName).then((database) => {
    if (database.objectStoreNames.contains(storeName)) {
      return database;
    }
    // An object store can only be added by a version change, so reopen the
    // database one version higher.
    const nextVersion = database.version + 1;
    database.close();
    return openConnection(factory, dbName, storeName, nextVersion);
  });
}

/** Promisifies one `indexedDB.open` request. */
function openConnection(
  factory: IDBFactory,
  dbName: string,
  storeName: string,
  version?: number,
): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request =
      version === undefined
        ? factory.open(dbName)
        : factory.open(dbName, version);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(storeName)) {
        database.createObjectStore(storeName);
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(
        request.error ?? new Error(`IndexedDB could not open "${dbName}".`),
      );
    };
  });
}

/**
 * Reads the value stored under `key`. Resolves `null` when there is none;
 * rejects when the request fails.
 */
function read(
  database: IDBDatabase,
  storeName: string,
  key: string,
): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    const request = database
      .transaction(storeName, "readonly")
      .objectStore(storeName)
      .get(key);
    request.onsuccess = () => {
      resolve(request.result === undefined ? null : request.result);
    };
    request.onerror = () => {
      reject(
        request.error ?? new Error("IndexedDB could not read the value."),
      );
    };
  });
}

/**
 * Runs `write` in a read-write transaction. Resolves once the transaction is
 * committed; rejects when it aborts or a call inside it throws.
 */
function commit(
  database: IDBDatabase,
  storeName: string,
  write: (store: IDBObjectStore) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(storeName, "readwrite");
    write(transaction.objectStore(storeName));
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onabort = () => {
      reject(
        transaction.error ??
          new Error("The IndexedDB transaction was aborted."),
      );
    };
  });
}
