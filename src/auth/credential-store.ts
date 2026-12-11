import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppConfig } from "../config/env.js";
import type { SqlDatabase } from "../store/sql-database.js";
import type { Principal } from "./principal.js";

export type LinkedGoogleAccount = {
  userId: string;
  googleSub: string;
  email: string;
  scopes: string[];
  refreshToken: string;
  updatedAt: string;
};

type StoredAccountRow = {
  user_id: string;
  google_sub: string;
  email: string;
  scopes: string;
  refresh_token_ciphertext: string | null;
  credential_ref: string | null;
  updated_at: string;
};

export class CredentialStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly config: AppConfig,
  ) {
    if (!existsSync(config.dataDir)) {
      mkdirSync(config.dataDir, { recursive: true });
    }
  }

  async getLinkedAccount(userId: string): Promise<LinkedGoogleAccount | null> {
    const row = await this.db.get<StoredAccountRow>(
      "SELECT * FROM google_accounts WHERE user_id = ?",
      [userId],
    );
    if (!row) return null;

    const refreshToken = this.readRefreshToken(row);
    if (!refreshToken) return null;

    return {
      userId: row.user_id,
      googleSub: row.google_sub,
      email: row.email,
      scopes: JSON.parse(row.scopes) as string[],
      refreshToken,
      updatedAt: row.updated_at,
    };
  }

  async saveLinkedAccount(account: {
    principal: Principal;
    googleSub: string;
    email: string;
    scopes: string[];
    refreshToken: string;
  }): Promise<LinkedGoogleAccount> {
    const updatedAt = new Date().toISOString();
    const ciphertext = this.encrypt(account.refreshToken);
    const credentialRef = this.config.isHosted
      ? null
      : this.writeLocalSecret(account.principal.userId, account.refreshToken);

    await this.db.run(
      `INSERT INTO google_accounts (
        user_id, google_sub, email, scopes, refresh_token_ciphertext, credential_ref, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        google_sub = excluded.google_sub,
        email = excluded.email,
        scopes = excluded.scopes,
        refresh_token_ciphertext = excluded.refresh_token_ciphertext,
        credential_ref = excluded.credential_ref,
        updated_at = excluded.updated_at`,
      [
        account.principal.userId,
        account.googleSub,
        account.email,
        JSON.stringify(account.scopes),
        this.config.isHosted ? ciphertext : null,
        credentialRef,
        updatedAt,
      ],
    );

    return {
      userId: account.principal.userId,
      googleSub: account.googleSub,
      email: account.email,
      scopes: account.scopes,
      refreshToken: account.refreshToken,
      updatedAt,
    };
  }

  async deleteLinkedAccount(userId: string): Promise<void> {
    const row = await this.db.get<StoredAccountRow>(
      "SELECT * FROM google_accounts WHERE user_id = ?",
      [userId],
    );
    if (row?.credential_ref) {
      try {
        const path = join(this.config.dataDir, "credentials", row.credential_ref);
        if (existsSync(path)) {
          writeFileSync(path, "");
        }
      } catch {
        // best effort
      }
    }
    await this.db.run("DELETE FROM google_accounts WHERE user_id = ?", [
      userId,
    ]);
  }

  async saveOAuthPending(input: {
    state: string;
    principal: Principal;
    codeVerifier: string;
  }): Promise<void> {
    await this.db.run(
      `INSERT INTO oauth_pending (state, principal_json, code_verifier, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(state) DO UPDATE SET
         principal_json = excluded.principal_json,
         code_verifier = excluded.code_verifier,
         created_at = excluded.created_at`,
      [
        input.state,
        JSON.stringify(input.principal),
        input.codeVerifier,
        new Date().toISOString(),
      ],
    );
  }

  async takeOAuthPending(state: string): Promise<{
    principal: Principal;
    codeVerifier: string;
    createdAt: number;
  } | null> {
    const row = await this.db.get<{
      principal_json: string;
      code_verifier: string;
      created_at: string;
    }>("SELECT * FROM oauth_pending WHERE state = ?", [state]);
    if (!row) return null;
    await this.db.run("DELETE FROM oauth_pending WHERE state = ?", [state]);
    return {
      principal: JSON.parse(row.principal_json) as Principal,
      codeVerifier: row.code_verifier,
      createdAt: Date.parse(row.created_at),
    };
  }

  private readRefreshToken(row: StoredAccountRow): string | null {
    if (row.refresh_token_ciphertext) {
      return this.decrypt(row.refresh_token_ciphertext);
    }
    if (row.credential_ref) {
      const path = join(this.config.dataDir, "credentials", row.credential_ref);
      if (!existsSync(path)) return null;
      const encrypted = readFileSync(path, "utf8");
      if (!encrypted) return null;
      return this.decrypt(encrypted);
    }
    return null;
  }

  private writeLocalSecret(userId: string, refreshToken: string): string {
    const dir = join(this.config.dataDir, "credentials");
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const ref = Buffer.from(userId).toString("base64url") + ".token";
    const path = join(dir, ref);
    writeFileSync(path, this.encrypt(refreshToken), { mode: 0o600 });
    return ref;
  }

  private encryptionKey(): Buffer {
    if (this.config.tokenEncryptionKey) {
      return this.config.tokenEncryptionKey;
    }
    return scryptSync(`workspace-actions-mcp:${this.config.dataDir}`, "salt", 32);
  }

  private encrypt(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey(), iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, encrypted]).toString("base64");
  }

  private decrypt(payload: string): string {
    const buf = Buffer.from(payload, "base64");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const encrypted = buf.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", this.encryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString("utf8");
  }
}
