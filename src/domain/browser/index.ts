/**
 * Browser persistence for the web build: repositories that stay in memory and
 * are mirrored into a persistent store across page reloads.
 */

export {
  createIndexedDbPersistentStore,
  createMemoryPersistentStore,
  type IndexedDbPersistentStoreOptions,
  type PersistentStore,
} from "./persistent-store";
export {
  createPersistentRepositories,
  type PersistentRepositories,
  type PersistentRepositoriesOptions,
  type RepositorySnapshot,
} from "./persistent-repositories";
