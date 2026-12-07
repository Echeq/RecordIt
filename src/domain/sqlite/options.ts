/** Shared options for SQLite repository implementations. */
export interface SqliteRepositoryOptions {
  /** Clock used for generated `updatedAt` values. Defaults to `Date.now`. */
  readonly now?: () => number;
}

export function resolveNow(
  options: SqliteRepositoryOptions = {},
): () => number {
  return options.now ?? (() => Date.now());
}
