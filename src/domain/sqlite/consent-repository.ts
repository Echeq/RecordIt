import type { SQLiteDatabase } from "expo-sqlite";

import type { ConsentRepository } from "../repositories";
import type { ConsentRecord } from "../types";
import { consentValues, mapConsent, type ConsentRow } from "./rows";

const CONSENT_COLUMNS =
  "id, session_id, scopes, granted, at, policy_version";

/** SQLite-backed consent repository. */
export class SqliteConsentRepository implements ConsentRepository {
  constructor(private readonly db: SQLiteDatabase) {}

  async createConsent(record: ConsentRecord): Promise<ConsentRecord> {
    await this.db.runAsync(
      `INSERT INTO consent_records (${CONSENT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?);`,
      consentValues(record),
    );
    return record;
  }

  async getConsentBySession(sessionId: string): Promise<ConsentRecord | null> {
    const row = await this.db.getFirstAsync<ConsentRow>(
      `SELECT ${CONSENT_COLUMNS} FROM consent_records WHERE session_id = ? ORDER BY at DESC, id DESC LIMIT 1;`,
      sessionId,
    );
    return row === null ? null : mapConsent(row);
  }
}
