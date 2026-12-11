import { AppError } from "../mcp/errors.js";
import type { AppConfig } from "../config/env.js";
import type { CredentialStore, LinkedGoogleAccount } from "./credential-store.js";
import { refreshGoogleAccessToken, revokeGoogleToken } from "./google-oauth.js";
import type { Principal } from "./principal.js";

type CachedToken = {
  accessToken: string;
  expiresAt: number;
};

export class GoogleTokenProvider {
  private readonly cache = new Map<string, CachedToken>();

  constructor(
    private readonly config: AppConfig,
    private readonly credentials: CredentialStore,
  ) {}

  async getLinkedAccount(principal: Principal): Promise<LinkedGoogleAccount> {
    const account = await this.credentials.getLinkedAccount(principal.userId);
    if (!account) {
      throw new AppError({
        code: "AUTH_REQUIRED",
        message:
          "No Google account is linked. Run `npm run auth:google` (local) or complete the hosted linking flow.",
        retryable: true,
      });
    }
    return account;
  }

  async getAccessToken(principal: Principal): Promise<{
    accessToken: string;
    account: LinkedGoogleAccount;
  }> {
    const account = await this.getLinkedAccount(principal);
    const cached = this.cache.get(principal.userId);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return { accessToken: cached.accessToken, account };
    }

    try {
      const refreshed = await refreshGoogleAccessToken({
        config: this.config,
        refreshToken: account.refreshToken,
      });
      this.cache.set(principal.userId, {
        accessToken: refreshed.accessToken,
        expiresAt: refreshed.expiresAt,
      });
      return { accessToken: refreshed.accessToken, account };
    } catch (error) {
      const status = (error as { status?: number }).status;
      const body = String((error as { body?: string }).body ?? "");
      if (status === 400 || body.includes("invalid_grant")) {
        this.cache.delete(principal.userId);
        throw new AppError({
          code: "REAUTH_REQUIRED",
          message:
            "Google access was revoked or the refresh token is no longer valid. Relink the Google account.",
          retryable: true,
        });
      }
      throw new AppError({
        code: "UPSTREAM_ERROR",
        message: "Failed to refresh the Google access token.",
        retryable: true,
        details: { reason: String(error) },
      });
    }
  }

  async revoke(principal: Principal): Promise<void> {
    const account = await this.credentials.getLinkedAccount(principal.userId);
    if (account) {
      try {
        await revokeGoogleToken(account.refreshToken);
      } catch {
        // best effort
      }
      await this.credentials.deleteLinkedAccount(principal.userId);
      this.cache.delete(principal.userId);
    }
  }

  clearCache(userId?: string): void {
    if (userId) this.cache.delete(userId);
    else this.cache.clear();
  }
}
