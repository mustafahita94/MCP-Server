import { AppError, isAppError } from "../mcp/errors.js";
import {
  failedResult,
  previewResult,
  successResult,
  toMcpResponse,
  unknownOutcome,
  type McpToolResponse,
  type ToolResult,
} from "../mcp/result.js";
import type { Principal } from "../auth/principal.js";
import type { InvocationPolicy } from "../config/policy.js";
import type { Logger } from "../logging/logger.js";
import { canonicalPayloadHash } from "../store/canonical-hash.js";
import type { OperationStore } from "../store/operation-store.js";

export async function runWriteTool<TInput extends {
  request_id: string;
  dry_run: boolean;
}>(options: {
  operation: "send_email" | "update_google_doc";
  principal: Principal;
  input: TInput;
  payloadForHash: Record<string, unknown>;
  policyCheck: () => void;
  preview: () => Promise<{ summary: string; data: Record<string, unknown> }>;
  execute: () => Promise<{ summary: string; data: Record<string, unknown> }>;
  store: OperationStore;
  policy: InvocationPolicy;
  logger: Logger;
}): Promise<McpToolResponse> {
  const { operation, principal, input, store, logger } = options;
  const log = logger.child({
    operation,
    request_id: input.request_id,
    user_id: principal.userId,
    dry_run: input.dry_run,
  });

  try {
    if (input.dry_run) {
      const preview = await options.preview();
      const result = previewResult({
        operation,
        requestId: input.request_id,
        summary: preview.summary,
        data: preview.data,
      });
      log.info("dry_run_complete", { status: result.status });
      return toMcpResponse(result);
    }

    options.policyCheck();

    const payloadHash = canonicalPayloadHash(operation, options.payloadForHash);
    const claim = await store.claim(
      {
        userId: principal.userId,
        toolName: operation,
        requestId: input.request_id,
      },
      payloadHash,
    );

    if (claim.kind === "replay") {
      log.info("replayed", { status: claim.result.status });
      return toMcpResponse(claim.result);
    }
    if (claim.kind === "unknown") {
      log.warn("unknown_replay", { status: claim.result.status });
      return toMcpResponse(claim.result);
    }
    if (claim.kind === "conflict") {
      const result = failedResult({
        operation,
        requestId: input.request_id,
        error: new AppError({
          code: "IDEMPOTENCY_CONFLICT",
          message:
            "request_id was reused with a different payload. Use a new request_id or retry the original payload.",
        }),
      });
      return toMcpResponse(result);
    }
    if (claim.kind === "in_progress") {
      const result = failedResult({
        operation,
        requestId: input.request_id,
        error: new AppError({
          code: "OPERATION_IN_PROGRESS",
          message:
            "An identical request_id is already in progress. Retry after it completes.",
          retryable: true,
        }),
      });
      return toMcpResponse(result);
    }

    try {
      await store.markDispatched(claim.operationId);
      const executed = await options.execute();
      const result = successResult({
        operation,
        requestId: input.request_id,
        summary: executed.summary,
        data: executed.data,
        writeStatus: "applied",
      });
      await store.complete(claim.operationId, result);
      log.info("write_complete", { status: result.status });
      return toMcpResponse(result);
    } catch (error) {
      if (isAppError(error) && error.code === "OUTCOME_UNKNOWN") {
        const result = unknownOutcome({
          operation,
          requestId: input.request_id,
          message: error.message,
        });
        await store.markUnknown(claim.operationId, result);
        log.error("outcome_unknown", { code: error.code });
        return toMcpResponse(result);
      }

      if (
        isAppError(error) &&
        (error.writeStatus === "not_applied" ||
          error.writeStatus === "not_attempted")
      ) {
        const result = failedResult({
          operation,
          requestId: input.request_id,
          error,
        });
        await store.failBeforeWrite(claim.operationId, result);
        log.warn("write_rejected", { code: error.code });
        return toMcpResponse(result);
      }

      // Ambiguous non-AppError after dispatch.
      const result = unknownOutcome({
        operation,
        requestId: input.request_id,
        message: String((error as Error).message ?? error),
      });
      await store.markUnknown(claim.operationId, result);
      log.error("write_ambiguous", { error: String(error) });
      return toMcpResponse(result);
    }
  } catch (error) {
    const appError = isAppError(error)
      ? error
      : new AppError({
          code: "UPSTREAM_ERROR",
          message: String((error as Error).message ?? error),
        });
    const result = failedResult({
      operation,
      requestId: input.request_id,
      error: appError,
    });
    log.warn("tool_failed", { code: appError.code });
    return toMcpResponse(result);
  }
}

export function ensureResult(result: ToolResult): ToolResult {
  return result;
}
