/** Errors shared by the domain persistence implementations. */

/** Thrown when a unique constraint would be violated. */
export class UniqueConstraintError extends Error {
  /** Name of the violated constraint, for example `segments.session_id_idx`. */
  readonly constraint: string;

  constructor(constraint: string) {
    super(`Unique constraint violated: ${constraint}`);
    this.name = "UniqueConstraintError";
    this.constraint = constraint;
    Object.setPrototypeOf(this, UniqueConstraintError.prototype);
  }
}
