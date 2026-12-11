import { google } from "googleapis";
import { AppError } from "../mcp/errors.js";
import type { GoogleTokenProvider } from "../auth/google-token-provider.js";
import type { Principal } from "../auth/principal.js";
import type {
  EmailProvider,
  OutboundEmail,
  SendReceipt,
} from "./email-provider.js";
import { buildRawMimeMessage } from "./mime.js";

export class GmailProvider implements EmailProvider {
  constructor(private readonly tokens: GoogleTokenProvider) {}

  async send(principal: Principal, message: OutboundEmail): Promise<SendReceipt> {
    const { accessToken } = await this.tokens.getAccessToken(principal);
    const auth = new google.auth.OAuth2();
    auth.setCredentials({ access_token: accessToken });
    const gmail = google.gmail({ version: "v1", auth });

    const { raw } = await buildRawMimeMessage(message);

    try {
      const response = await gmail.users.messages.send({
        userId: "me",
        requestBody: { raw },
      });

      return {
        messageId: response.data.id ?? null,
        threadId: response.data.threadId ?? null,
      };
    } catch (error) {
      throw mapGmailError(error);
    }
  }
}

export function mapGmailError(error: unknown): AppError {
  const status =
    (error as { code?: number; response?: { status?: number } }).code ??
    (error as { response?: { status?: number } }).response?.status;
  const message = String(
    (error as { message?: string }).message ?? "Gmail API error",
  );

  if (status === 401 || status === 403) {
    if (/insufficient|scope|permission|forbidden/i.test(message)) {
      return new AppError({
        code: "PERMISSION_DENIED",
        message:
          "Gmail send permission is missing for the connected account. Relink with gmail.send.",
        writeStatus: "not_applied",
      });
    }
    return new AppError({
      code: "REAUTH_REQUIRED",
      message: "Gmail rejected the access token. Relink the Google account.",
      retryable: true,
      writeStatus: "not_applied",
    });
  }

  if (status === 429) {
    return new AppError({
      code: "RATE_LIMITED",
      message: "Gmail rate limit exceeded. Retry later.",
      retryable: true,
      writeStatus: "not_applied",
    });
  }

  if (
    (error as { code?: string }).code === "ETIMEDOUT" ||
    (error as { code?: string }).code === "ECONNRESET" ||
    /timeout|network|socket/i.test(message)
  ) {
    return new AppError({
      code: "OUTCOME_UNKNOWN",
      message:
        "The Gmail send request timed out or disconnected after dispatch. Verify before creating a new request_id.",
      retryable: false,
      writeStatus: "unknown",
    });
  }

  return new AppError({
    code: "UPSTREAM_ERROR",
    message: `Gmail API error: ${message}`,
    retryable: false,
    writeStatus: "not_applied",
  });
}
