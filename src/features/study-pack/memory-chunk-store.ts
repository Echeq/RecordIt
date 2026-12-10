/**
 * Process-lifetime `ChunkStore` that keeps chunk packs in a `Map`. Nothing is
 * written to disk and the contents vanish with the instance, so each pipeline
 * run should get its own store unless sharing cached chunks is intended.
 */

import type { LecturePackV2 } from "../../domain/lecturepack-v2";

import type { ChunkStore } from "./types";

export class MemoryChunkStore implements ChunkStore {
  private readonly packs = new Map<string, LecturePackV2>();

  async get(key: string): Promise<LecturePackV2 | null> {
    return this.packs.get(key) ?? null;
  }

  async set(key: string, pack: LecturePackV2): Promise<void> {
    this.packs.set(key, pack);
  }

  async clear(key: string): Promise<void> {
    this.packs.delete(key);
  }

  async list(): Promise<readonly string[]> {
    return [...this.packs.keys()].sort();
  }
}
