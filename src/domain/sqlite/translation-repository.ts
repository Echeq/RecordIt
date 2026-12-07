import type { SQLiteDatabase } from "expo-sqlite";

import type { TranslationRepository } from "../repositories";
import type { SegmentTranslation } from "../types";
import {
  mapTranslation,
  translationValues,
  type TranslationRow,
} from "./rows";

const TRANSLATION_COLUMNS =
  "id, segment_id, lang, text, lane, confidence, created_at";

/** SQLite-backed translation repository. */
export class SqliteTranslationRepository implements TranslationRepository {
  constructor(private readonly db: SQLiteDatabase) {}

  async upsertTranslation(
    translation: SegmentTranslation,
  ): Promise<SegmentTranslation> {
    await this.db.runAsync(
      `INSERT INTO translations (${TRANSLATION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(segment_id, lang) DO UPDATE SET
         id = excluded.id,
         text = excluded.text,
         lane = excluded.lane,
         confidence = excluded.confidence,
         created_at = excluded.created_at;`,
      translationValues(translation),
    );
    return translation;
  }

  async listTranslations(
    segmentId: string,
  ): Promise<readonly SegmentTranslation[]> {
    const rows = await this.db.getAllAsync<TranslationRow>(
      `SELECT ${TRANSLATION_COLUMNS} FROM translations WHERE segment_id = ? ORDER BY created_at ASC, id ASC;`,
      segmentId,
    );
    return rows.map(mapTranslation);
  }
}
