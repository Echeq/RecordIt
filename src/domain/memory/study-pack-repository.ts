import type { StudyPackRepository } from "../repositories";
import type { StudyPackRecord } from "../types";
import { copyStudyPack } from "./clone";

/** In-memory study pack repository. */
export class MemoryStudyPackRepository implements StudyPackRepository {
  private readonly packs = new Map<string, StudyPackRecord>();

  async savePack(record: StudyPackRecord): Promise<StudyPackRecord> {
    this.packs.set(record.sessionId, copyStudyPack(record));
    return copyStudyPack(record);
  }

  async deletePack(sessionId: string): Promise<void> {
    this.packs.delete(sessionId);
  }

  async getPack(sessionId: string): Promise<StudyPackRecord | null> {
    const record = this.packs.get(sessionId);
    return record === undefined ? null : copyStudyPack(record);
  }
}
