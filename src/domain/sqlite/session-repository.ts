import type { SQLiteDatabase } from "expo-sqlite";

import type { SessionRepository, SessionUpdate } from "../repositories";
import type { Session } from "../types";
import { mapSession, sessionValues, type SessionRow } from "./rows";

const SESSION_COLUMNS =
  "id, title, started_at, ended_at, status, platform, asr_engine, target_language, audio_path, duration_ms, pack_status, source_language, study_pack_language";

/** SQLite-backed session repository. */
export class SqliteSessionRepository implements SessionRepository {
  constructor(private readonly db: SQLiteDatabase) {}

  async createSession(session: Session): Promise<Session> {
    await this.db.runAsync(
      `INSERT INTO sessions (${SESSION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      sessionValues(session),
    );
    return session;
  }

  async getSession(id: string): Promise<Session | null> {
    const row = await this.db.getFirstAsync<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM sessions WHERE id = ?;`,
      id,
    );
    return row === null ? null : mapSession(row);
  }

  async updateSession(id: string, patch: SessionUpdate): Promise<Session> {
    const existing = await this.getSession(id);
    if (existing === null) {
      throw new Error(`Session not found: ${id}`);
    }
    const merged: Session = { ...existing, ...patch, id };
    const values = sessionValues(merged).slice(1);
    await this.db.runAsync(
      `UPDATE sessions SET title = ?, started_at = ?, ended_at = ?, status = ?, platform = ?, asr_engine = ?, target_language = ?, audio_path = ?, duration_ms = ?, pack_status = ?, source_language = ?, study_pack_language = ? WHERE id = ?;`,
      [...values, merged.id],
    );
    return merged;
  }

  async listSessions(): Promise<readonly Session[]> {
    const rows = await this.db.getAllAsync<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM sessions ORDER BY started_at ASC, id ASC;`,
    );
    return rows.map(mapSession);
  }

  async deleteSession(id: string): Promise<void> {
    await this.db.runAsync("DELETE FROM sessions WHERE id = ?;", id);
  }
}
