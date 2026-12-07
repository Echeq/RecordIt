import type { SQLiteDatabase } from "expo-sqlite";

import type { Repositories } from "../repositories";
import { SqliteConsentRepository } from "./consent-repository";
import { SqliteJobRepository } from "./job-repository";
import { SqliteSegmentRepository } from "./segment-repository";
import { SqliteSessionRepository } from "./session-repository";
import { SqliteStudyPackRepository } from "./study-pack-repository";
import { SqliteTranslationRepository } from "./translation-repository";
import type { SqliteRepositoryOptions } from "./options";

export { APP_DATABASE_NAME, openAppDatabase } from "./database";
export { migrate } from "../schema";
export type { Migration, MigrationDb, MigrationResult } from "../schema";
export { SqliteSessionRepository } from "./session-repository";
export { SqliteConsentRepository } from "./consent-repository";
export { SqliteSegmentRepository } from "./segment-repository";
export { SqliteTranslationRepository } from "./translation-repository";
export { SqliteStudyPackRepository } from "./study-pack-repository";
export { SqliteJobRepository } from "./job-repository";
export type { SqliteRepositoryOptions } from "./options";

/** Creates the SQLite repository set for a migrated database. */
export function createSqliteRepositories(
  db: SQLiteDatabase,
  options: SqliteRepositoryOptions = {},
): Repositories {
  return {
    sessions: new SqliteSessionRepository(db),
    consents: new SqliteConsentRepository(db),
    segments: new SqliteSegmentRepository(db),
    translations: new SqliteTranslationRepository(db),
    studyPacks: new SqliteStudyPackRepository(db),
    jobs: new SqliteJobRepository(db, options),
  };
}
