import type { SQLiteDatabase } from "expo-sqlite";

import type { StudyPackRepository } from "../repositories";
import type { StudyPackRecord } from "../types";
import { mapStudyPack, studyPackValues, type StudyPackRow } from "./rows";

const STUDY_PACK_COLUMNS =
  "session_id, schema_version, content, generator, status, updated_at";

/** SQLite-backed study pack repository. */
export class SqliteStudyPackRepository implements StudyPackRepository {
  constructor(private readonly db: SQLiteDatabase) {}

  async savePack(record: StudyPackRecord): Promise<StudyPackRecord> {
    await this.db.runAsync(
      `INSERT INTO study_packs (${STUDY_PACK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         schema_version = excluded.schema_version,
         content = excluded.content,
         generator = excluded.generator,
         status = excluded.status,
         updated_at = excluded.updated_at;`,
      studyPackValues(record),
    );
    return record;
  }

  async getPack(sessionId: string): Promise<StudyPackRecord | null> {
    const row = await this.db.getFirstAsync<StudyPackRow>(
      `SELECT ${STUDY_PACK_COLUMNS} FROM study_packs WHERE session_id = ?;`,
      sessionId,
    );
    return row === null ? null : mapStudyPack(row);
  }
}
