import { UniqueConstraintError } from "../errors";
import type { TranslationRepository } from "../repositories";
import type { SegmentTranslation } from "../types";
import { copyTranslation } from "./clone";

function keyOf(segmentId: string, lang: string): string {
  return `${segmentId}\u0000${lang}`;
}

/** In-memory translation repository with `(segmentId, lang)` uniqueness. */
export class MemoryTranslationRepository implements TranslationRepository {
  private readonly translations = new Map<string, SegmentTranslation>();
  private readonly bySegmentLang = new Map<string, string>();

  async upsertTranslation(
    translation: SegmentTranslation,
  ): Promise<SegmentTranslation> {
    const key = keyOf(translation.segmentId, translation.lang);
    const existingForKey = this.bySegmentLang.get(key);
    const existingById = this.translations.get(translation.id);

    if (
      existingById !== undefined &&
      keyOf(existingById.segmentId, existingById.lang) !== key
    ) {
      throw new UniqueConstraintError("translations.id");
    }
    if (existingForKey !== undefined && existingForKey !== translation.id) {
      this.translations.delete(existingForKey);
    }

    this.translations.set(translation.id, copyTranslation(translation));
    this.bySegmentLang.set(key, translation.id);
    return copyTranslation(translation);
  }

  async listTranslations(
    segmentId: string,
  ): Promise<readonly SegmentTranslation[]> {
    return [...this.translations.values()]
      .filter((translation) => translation.segmentId === segmentId)
      .sort((left, right) =>
        left.createdAt === right.createdAt
          ? left.id.localeCompare(right.id)
          : left.createdAt - right.createdAt,
      )
      .map(copyTranslation);
  }
}
