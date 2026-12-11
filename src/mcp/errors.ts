export const ERROR_CODES = [
  "INVALID_ARGUMENT",
  "AUTH_REQUIRED",
  "REAUTH_REQUIRED",
  "PERMISSION_DENIED",
  "DOCUMENT_NOT_FOUND_OR_INACCESSIBLE",
  "TAB_REQUIRED",
  "TAB_NOT_FOUND",
  "TEXT_NOT_FOUND",
  "AMBIGUOUS_TARGET",
  "UNSUPPORTED_STRUCTURE",
  "REVISION_CONFLICT",
  "RATE_LIMITED",
  "IDEMPOTENCY_CONFLICT",
  "OPERATION_IN_PROGRESS",
  "UPSTREAM_ERROR",
  "OUTCOME_UNKNOWN",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type AppErrorDetails = Record<string, unknown> | undefined;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details: AppErrorDetails;
  readonly writeStatus: "not_attempted" | "not_applied" | "unknown";

  constructor(options: {
    code: ErrorCode;
    message: string;
    retryable?: boolean;
    details?: AppErrorDetails;
    writeStatus?: "not_attempted" | "not_applied" | "unknown";
  }) {
    super(options.message);
    this.name = "AppError";
    this.code = options.code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
    this.writeStatus = options.writeStatus ?? "not_attempted";
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
