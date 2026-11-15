export type AppErrorCode =
  | "VALIDATION"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  /** The date falls in a closed period and no valid closing-date override was given. */
  | "CLOSED_PERIOD"
  /** The ledger failed an integrity check; reports are blocked. */
  | "INTEGRITY";

/** An expected, user-facing error. Anything else is a bug and is not shown to users. */
export class AppError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const validation = (m: string) => new AppError("VALIDATION", m);
export const forbidden = (m = "You do not have permission to do this.") => new AppError("FORBIDDEN", m);
export const notFound = (m = "Not found.") => new AppError("NOT_FOUND", m);
export const conflict = (m: string) => new AppError("CONFLICT", m);

/** True for a Postgres unique-constraint violation surfaced by Prisma. */
export function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
}
