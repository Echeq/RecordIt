import { UniqueConstraintError } from "../errors";
import type { ConsentRepository } from "../repositories";
import type { ConsentRecord } from "../types";
import { copyConsent } from "./clone";

/** In-memory consent repository. */
export class MemoryConsentRepository implements ConsentRepository {
  private readonly records = new Map<string, ConsentRecord>();

  async createConsent(record: ConsentRecord): Promise<ConsentRecord> {
    if (this.records.has(record.id)) {
      throw new UniqueConstraintError("consent_records.id");
    }
    this.records.set(record.id, copyConsent(record));
    return copyConsent(record);
  }

  async getConsentBySession(sessionId: string): Promise<ConsentRecord | null> {
    const matches = [...this.records.values()].filter(
      (record) => record.sessionId === sessionId,
    );
    if (matches.length === 0) {
      return null;
    }
    matches.sort((left, right) =>
      left.at === right.at
        ? right.id.localeCompare(left.id)
        : right.at - left.at,
    );
    return copyConsent(matches[0]);
  }
}
