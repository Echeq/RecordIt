import type { SQLiteDatabase } from "expo-sqlite";

import type { SegmentRepository } from "../repositories";
import type { Segment } from "../types";
import { mapSegment, segmentValues, type SegmentRow } from "./rows";

const SEGMENT_COLUMNS =
  "id, session_id, idx, start_ms, end_ms, zh, confidence, source, is_final";

/** SQLite-backed segment repository. */
export class SqliteSegmentRepository implements SegmentRepository {
  constructor(private readonly db: SQLiteDatabase) {}

  async upsertSegment(segment: Segment): Promise<Segment> {
    await this.db.runAsync(
      `INSERT INTO segments (${SEGMENT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, idx) DO UPDATE SET
         id = excluded.id,
         start_ms = excluded.start_ms,
         end_ms = excluded.end_ms,
         zh = excluded.zh,
         confidence = excluded.confidence,
         source = excluded.source,
         is_final = excluded.is_final;`,
      segmentValues(segment),
    );
    return segment;
  }

  async listSegments(sessionId: string): Promise<readonly Segment[]> {
    const rows = await this.db.getAllAsync<SegmentRow>(
      `SELECT ${SEGMENT_COLUMNS} FROM segments WHERE session_id = ? ORDER BY idx ASC, id ASC;`,
      sessionId,
    );
    return rows.map(mapSegment);
  }

  async deleteSegmentsBySession(sessionId: string): Promise<void> {
    await this.db.runAsync(
      "DELETE FROM segments WHERE session_id = ?;",
      sessionId,
    );
  }
}
