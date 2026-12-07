import type { Repositories } from "../repositories";
import { MemoryConsentRepository } from "./consent-repository";
import { MemoryJobRepository } from "./job-repository";
import { MemorySegmentRepository } from "./segment-repository";
import { MemorySessionRepository } from "./session-repository";
import { MemoryStudyPackRepository } from "./study-pack-repository";
import { MemoryTranslationRepository } from "./translation-repository";
import type { MemoryRepositoryOptions } from "./options";

export { MemorySessionRepository } from "./session-repository";
export { MemoryConsentRepository } from "./consent-repository";
export { MemorySegmentRepository } from "./segment-repository";
export { MemoryTranslationRepository } from "./translation-repository";
export { MemoryStudyPackRepository } from "./study-pack-repository";
export { MemoryJobRepository } from "./job-repository";
export type { MemoryRepositoryOptions } from "./options";

/** Creates a fresh, deterministic in-memory repository set. */
export function createMemoryRepositories(
  options: MemoryRepositoryOptions = {},
): Repositories {
  return {
    sessions: new MemorySessionRepository(),
    consents: new MemoryConsentRepository(),
    segments: new MemorySegmentRepository(),
    translations: new MemoryTranslationRepository(),
    studyPacks: new MemoryStudyPackRepository(),
    jobs: new MemoryJobRepository(options),
  };
}
