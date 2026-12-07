import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";

import { migrate, type MigrationResult } from "../schema";

/** Production database file name. */
export const APP_DATABASE_NAME = "bingyan.db";

/**
 * Opens the app database, enables foreign keys and applies pending migrations.
 */
export async function openAppDatabase(
  databaseName: string = APP_DATABASE_NAME,
): Promise<SQLiteDatabase> {
  const db = await openDatabaseAsync(databaseName);
  await db.execAsync("PRAGMA foreign_keys = ON;");
  const result: MigrationResult = await migrate(db);
  void result;
  return db;
}
