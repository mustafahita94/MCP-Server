import { google, type docs_v1 } from "googleapis";
import { AppError } from "../mcp/errors.js";
import type { GoogleTokenProvider } from "../auth/google-token-provider.js";
import type { Principal } from "../auth/principal.js";

export type DocumentSnapshot = {
  documentId: string;
  revisionId: string;
  title?: string;
  raw: docs_v1.Schema$Document;
};

export class DocsClient {
  constructor(private readonly tokens: GoogleTokenProvider) {}

  private async client(principal: Principal) {
    const { accessToken } = await this.tokens.getAccessToken(principal);
    const auth = new google.auth.OAuth2();
    auth.setCredentials({ access_token: accessToken });
    return google.docs({ version: "v1", auth });
  }

  async getDocument(
    principal: Principal,
    documentId: string,
  ): Promise<DocumentSnapshot> {
    try {
      const docs = await this.client(principal);
      const response = await docs.documents.get({
        documentId,
        includeTabsContent: true,
      });
      const revisionId = response.data.revisionId;
      if (!revisionId) {
        throw new AppError({
          code: "UPSTREAM_ERROR",
          message: "Google Docs did not return a revisionId",
        });
      }
      return {
        documentId,
        revisionId,
        title: response.data.title ?? undefined,
        raw: response.data,
      };
    } catch (error) {
      throw mapDocsError(error, "read");
    }
  }

  async batchUpdate(
    principal: Principal,
    documentId: string,
    request: docs_v1.Schema$BatchUpdateDocumentRequest,
  ): Promise<docs_v1.Schema$BatchUpdateDocumentResponse> {
    try {
      const docs = await this.client(principal);
      const response = await docs.documents.batchUpdate({
        documentId,
        requestBody: request,
      });
      return response.data;
    } catch (error) {
      throw mapDocsError(error, "write");
    }
  }
}

export function mapDocsError(
  error: unknown,
  phase: "read" | "write",
): AppError {
  const status =
    (error as { code?: number }).code ??
    (error as { response?: { status?: number } }).response?.status;
  const message = String(
    (error as { message?: string }).message ?? "Google Docs API error",
  );

  if (status === 404) {
    return new AppError({
      code: "DOCUMENT_NOT_FOUND_OR_INACCESSIBLE",
      message:
        "Document was not found or is inaccessible to the connected account",
      writeStatus: "not_attempted",
    });
  }

  if (status === 403 || status === 401) {
    if (/insufficient|scope|permission|forbidden/i.test(message)) {
      return new AppError({
        code: "PERMISSION_DENIED",
        message:
          "Google Docs permission is missing for the connected account. Relink with documents scope.",
        writeStatus: phase === "write" ? "not_applied" : "not_attempted",
      });
    }
    return new AppError({
      code: "REAUTH_REQUIRED",
      message: "Google Docs rejected the access token. Relink the Google account.",
      retryable: true,
      writeStatus: phase === "write" ? "not_applied" : "not_attempted",
    });
  }

  if (status === 400 && /revision|requiredRevisionId|writeControl/i.test(message)) {
    return new AppError({
      code: "REVISION_CONFLICT",
      message:
        "Document revision changed before the write. Reread and retry with the same request_id.",
      retryable: true,
      writeStatus: "not_applied",
    });
  }

  if (status === 429) {
    return new AppError({
      code: "RATE_LIMITED",
      message: "Google Docs rate limit exceeded. Retry later.",
      retryable: true,
      writeStatus: phase === "write" ? "not_applied" : "not_attempted",
    });
  }

  if (
    (error as { code?: string }).code === "ETIMEDOUT" ||
    (error as { code?: string }).code === "ECONNRESET" ||
    /timeout|network|socket/i.test(message)
  ) {
    return new AppError({
      code: phase === "write" ? "OUTCOME_UNKNOWN" : "UPSTREAM_ERROR",
      message:
        phase === "write"
          ? "The Docs write timed out or disconnected after dispatch. Verify before creating a new request_id."
          : "Timed out while reading the document.",
      retryable: phase !== "write",
      writeStatus: phase === "write" ? "unknown" : "not_attempted",
    });
  }

  if (error instanceof AppError) return error;

  return new AppError({
    code: "UPSTREAM_ERROR",
    message: `Google Docs API error: ${message}`,
    retryable: false,
    writeStatus: phase === "write" ? "not_applied" : "not_attempted",
  });
}
