import { describe, expect, it } from "@jest/globals";

import {
  LATEST_SCHEMA_VERSION,
  MIGRATIONS,
  migrate,
  type MigrationDb,
} from "../schema";

class FakeDb implements MigrationDb {
  version = 0;
  readonly appliedVersions: number[] = [];

  async getFirstAsync<T>(source: string): Promise<T | null> {
    if (source.toLowerCase().includes("user_version")) {
      return { user_version: this.version } as unknown as T;
    }
    return null;
  }

  async execAsync(source: string): Promise<void> {
    const match = /PRAGMA\s+user_version\s*=\s*(\d+)/i.exec(source);
    if (match !== null) {
      this.version = Number(match[1]);
      this.appliedVersions.push(this.version);
    }
  }
}

describe("schema migrations", () => {
  it("has sequential versions and non-empty statements", () => {
    const versions = MIGRATIONS.map((migration) => migration.version);
    expect(versions).toEqual(
      Array.from({ length: LATEST_SCHEMA_VERSION }, (_, index) => index + 1),
    );

    for (const migration of MIGRATIONS) {
      expect(migration.up.length).toBeGreaterThan(0);
      for (const statement of migration.up) {
        expect(statement.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("applies only pending versions and is idempotent", async () => {
    const db = new FakeDb();
    const versions = MIGRATIONS.map((migration) => migration.version);

    const first = await migrate(db);
    expect(first.from).toBe(0);
    expect(first.to).toBe(LATEST_SCHEMA_VERSION);
    expect(first.applied).toEqual(versions);
    expect(db.appliedVersions).toEqual(versions);

    const second = await migrate(db);
    expect(second.from).toBe(LATEST_SCHEMA_VERSION);
    expect(second.applied).toEqual([]);
    expect(db.appliedVersions).toEqual(versions);
  });
});
