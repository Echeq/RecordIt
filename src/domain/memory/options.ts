/** Shared options for in-memory repository implementations. */
export interface MemoryRepositoryOptions {
  /** Clock used for generated `updatedAt` values. Defaults to `Date.now`. */
  readonly now?: () => number;
}

export function resolveNow(
  options: MemoryRepositoryOptions = {},
): () => number {
  return options.now ?? (() => Date.now());
}
