import type { ErrorCode } from "./errors.js";
import { AppError, isAppError } from "./errors.js";

export type WriteStatus =
  | "not_attempted"
  | "applied"
  | "not_applied"
  | "unknown";

export type ResultStatus = "success" | "preview" | "failed" | "unknown";

export type ToolResultError = {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
};

export type ToolResult = {
  status: ResultStatus;
  operation: "send_email" | "update_google_doc";
  request_id: string;
  replayed: boolean;
  write_status: WriteStatus;
  summary: string;
  data: Record<string, unknown> | null;
  error: ToolResultError | null;
};

export type McpToolResponse = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: ToolResult;
  isError?: boolean;
};

export function successResult(options: {
  operation: ToolResult["operation"];
  requestId: string;
  summary: string;
  data: Record<string, unknown> | null;
  replayed?: boolean;
  writeStatus?: WriteStatus;
}): ToolResult {
  return {
    status: "success",
    operation: options.operation,
    request_id: options.requestId,
    replayed: options.replayed ?? false,
    write_status: options.writeStatus ?? "applied",
    summary: options.summary,
    data: options.data,
    error: null,
  };
}

export function previewResult(options: {
  operation: ToolResult["operation"];
  requestId: string;
  summary: string;
  data: Record<string, unknown> | null;
}): ToolResult {
  return {
    status: "preview",
    operation: options.operation,
    request_id: options.requestId,
    replayed: false,
    write_status: "not_attempted",
    summary: options.summary,
    data: options.data,
    error: null,
  };
}

export function failedResult(options: {
  operation: ToolResult["operation"];
  requestId: string;
  error: AppError | ToolResultError;
  summary?: string;
  data?: Record<string, unknown> | null;
  replayed?: boolean;
}): ToolResult {
  const error: ToolResultError = isAppError(options.error)
    ? {
        code: options.error.code,
        message: options.error.message,
        retryable: options.error.retryable,
        ...(options.error.details ? { details: options.error.details } : {}),
      }
    : options.error;

  const writeStatus = isAppError(options.error)
    ? options.error.writeStatus
    : "not_attempted";

  return {
    status: error.code === "OUTCOME_UNKNOWN" ? "unknown" : "failed",
    operation: options.operation,
    request_id: options.requestId,
    replayed: options.replayed ?? false,
    write_status:
      error.code === "OUTCOME_UNKNOWN" ? "unknown" : writeStatus,
    summary:
      options.summary ??
      `${error.code}: ${error.message}`,
    data: options.data ?? null,
    error,
  };
}

export function toMcpResponse(result: ToolResult): McpToolResponse {
  const textParts = [
    `status=${result.status}`,
    `operation=${result.operation}`,
    `request_id=${result.request_id}`,
    `write_status=${result.write_status}`,
    result.summary,
  ];
  if (result.error) {
    textParts.push(`error=${result.error.code}`);
  }

  const response: McpToolResponse = {
    content: [{ type: "text", text: textParts.join(" | ") }],
    structuredContent: result,
  };

  if (result.status === "failed" || result.status === "unknown") {
    response.isError = true;
  }

  return response;
}

export function unknownOutcome(options: {
  operation: ToolResult["operation"];
  requestId: string;
  message?: string;
  replayed?: boolean;
}): ToolResult {
  return failedResult({
    operation: options.operation,
    requestId: options.requestId,
    replayed: options.replayed,
    error: new AppError({
      code: "OUTCOME_UNKNOWN",
      message:
        options.message ??
        "The provider write may or may not have been applied. Verify before creating a new request_id.",
      retryable: false,
      writeStatus: "unknown",
    }),
  });
}
