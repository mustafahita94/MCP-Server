import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { ToolResult } from "../mcp/result.js";
import type {
  ClaimResult,
  OperationKey,
  OperationStore,
} from "./operation-store.js";

const DEFAULT_LEASE_MS = 5 * 60 * 1000;

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  request_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  result_json TEXT,
  write_status TEXT,
  lease_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (user_id, tool_name, request_id)
);

CREATE INDEX IF NOT EXISTS idx_operations_state_lease
  ON operations (state, lease_expires_at);

CREATE INDEX IF NOT EXISTS idx_operations_completed_at
  ON operations (completed_at);

CREATE TABLE IF NOT EXISTS google_accounts (
  user_id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL,
  email TEXT NOT NULL,
  scopes TEXT NOT NULL,
  refresh_token_ciphertext TEXT,
  credential_ref TEXT,
  updated_at TEXT NOT NULL
);
`;

type OperationRow = {
  id: string;
  user_id: string;
  tool_name: string;
  request_id: string;
  payload_hash: string;
  state: string;
  result_json: string | null;
  write_status: string | null;
  lease_expires_at: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

export class SqliteOperationStore implements OperationStore {
  private readonly db: DatabaseSync;
  private readonly retentionDays: number;
  private readonly leaseMs: number;

  constructor(options: {
    dbPath: string;
    retentionDays: number;
    leaseMs?: number;
  }) {
    this.db = new DatabaseSync(options.dbPath);
    this.retentionDays = options.retentionDays;
    this.leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(INIT_SQL);
    const existing = this.db
      .prepare("SELECT id FROM schema_migrations WHERE id = ?")
      .get("001_init") as { id: string } | undefined;
    if (!existing) {
      this.db
        .prepare(
          "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)",
        )
        .run("001_init", new Date().toISOString());
    }
  }

  async claim(key: OperationKey, payloadHash: string): Promise<ClaimResult> {
    const now = new Date();
    const nowIso = now.toISOString();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare(
          `SELECT * FROM operations
           WHERE user_id = ? AND tool_name = ? AND request_id = ?`,
        )
        .get(key.userId, key.toolName, key.requestId) as
        | OperationRow
        | undefined;

      if (!existing) {
        const operationId = randomUUID();
        const leaseExpires = new Date(now.getTime() + this.leaseMs).toISOString();
        this.db
          .prepare(
            `INSERT INTO operations (
              id, user_id, tool_name, request_id, payload_hash, state,
              result_json, write_status, lease_expires_at, created_at, updated_at, completed_at
            ) VALUES (?, ?, ?, ?, ?, 'claimed', NULL, NULL, ?, ?, ?, NULL)`,
          )
          .run(
            operationId,
            key.userId,
            key.toolName,
            key.requestId,
            payloadHash,
            leaseExpires,
            nowIso,
            nowIso,
          );
        this.db.exec("COMMIT");
        return { kind: "claimed", operationId };
      }

      if (existing.payload_hash !== payloadHash) {
        this.db.exec("COMMIT");
        return { kind: "conflict" };
      }

      if (existing.state === "completed" && existing.result_json) {
        this.db.exec("COMMIT");
        return {
          kind: "replay",
          result: {
            ...JSON.parse(existing.result_json),
            replayed: true,
          } as ToolResult,
        };
      }

      if (existing.state === "unknown" && existing.result_json) {
        this.db.exec("COMMIT");
        return {
          kind: "unknown",
          result: {
            ...JSON.parse(existing.result_json),
            replayed: true,
          } as ToolResult,
        };
      }

      if (existing.state === "failed_before_write") {
        const leaseExpires = new Date(now.getTime() + this.leaseMs).toISOString();
        this.db
          .prepare(
            `UPDATE operations
             SET state = 'claimed',
                 result_json = NULL,
                 write_status = NULL,
                 lease_expires_at = ?,
                 updated_at = ?,
                 completed_at = NULL
             WHERE id = ?`,
          )
          .run(leaseExpires, nowIso, existing.id);
        this.db.exec("COMMIT");
        return { kind: "claimed", operationId: existing.id };
      }

      if (
        (existing.state === "claimed" || existing.state === "dispatched") &&
        existing.lease_expires_at <= nowIso
      ) {
        if (existing.state === "dispatched") {
          const unknownResult = {
            status: "unknown",
            operation: key.toolName,
            request_id: key.requestId,
            replayed: true,
            write_status: "unknown",
            summary:
              "Previous attempt may or may not have applied. Verify before creating a new request_id.",
            data: null,
            error: {
              code: "OUTCOME_UNKNOWN",
              message:
                "A previous attempt dispatched to the provider and did not record a terminal result.",
              retryable: false,
            },
          } satisfies ToolResult;
          this.db
            .prepare(
              `UPDATE operations
               SET state = 'unknown',
                   result_json = ?,
                   write_status = 'unknown',
                   updated_at = ?,
                   completed_at = ?
               WHERE id = ?`,
            )
            .run(
              JSON.stringify(unknownResult),
              nowIso,
              nowIso,
              existing.id,
            );
          this.db.exec("COMMIT");
          return { kind: "unknown", result: unknownResult };
        }

        const leaseExpires = new Date(now.getTime() + this.leaseMs).toISOString();
        this.db
          .prepare(
            `UPDATE operations
             SET state = 'claimed',
                 lease_expires_at = ?,
                 updated_at = ?,
                 completed_at = NULL,
                 result_json = NULL,
                 write_status = NULL
             WHERE id = ?`,
          )
          .run(leaseExpires, nowIso, existing.id);
        this.db.exec("COMMIT");
        return { kind: "claimed", operationId: existing.id };
      }

      this.db.exec("COMMIT");
      return { kind: "in_progress" };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async markDispatched(operationId: string): Promise<void> {
    const nowIso = new Date().toISOString();
    const leaseExpires = new Date(Date.now() + this.leaseMs).toISOString();
    this.db
      .prepare(
        `UPDATE operations
         SET state = 'dispatched', lease_expires_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(leaseExpires, nowIso, operationId);
  }

  async complete(operationId: string, result: ToolResult): Promise<void> {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE operations
         SET state = 'completed',
             result_json = ?,
             write_status = ?,
             updated_at = ?,
             completed_at = ?
         WHERE id = ?`,
      )
      .run(
        JSON.stringify(result),
        result.write_status,
        nowIso,
        nowIso,
        operationId,
      );
  }

  async failBeforeWrite(
    operationId: string,
    result: ToolResult,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE operations
         SET state = 'failed_before_write',
             result_json = ?,
             write_status = ?,
             updated_at = ?,
             completed_at = ?
         WHERE id = ?`,
      )
      .run(
        JSON.stringify(result),
        result.write_status,
        nowIso,
        nowIso,
        operationId,
      );
  }

  async markUnknown(operationId: string, result: ToolResult): Promise<void> {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE operations
         SET state = 'unknown',
             result_json = ?,
             write_status = 'unknown',
             updated_at = ?,
             completed_at = ?
         WHERE id = ?`,
      )
      .run(JSON.stringify(result), nowIso, nowIso, operationId);
  }

  async recoverAbandoned(): Promise<number> {
    const nowIso = new Date().toISOString();
    const abandoned = this.db
      .prepare(
        `SELECT * FROM operations
         WHERE state IN ('claimed', 'dispatched')
           AND lease_expires_at <= ?`,
      )
      .all(nowIso) as OperationRow[];

    let recovered = 0;
    for (const row of abandoned) {
      if (row.state === "dispatched") {
        const result: ToolResult = {
          status: "unknown",
          operation: row.tool_name as ToolResult["operation"],
          request_id: row.request_id,
          replayed: false,
          write_status: "unknown",
          summary:
            "Recovered abandoned dispatch after process restart. Verify before creating a new request_id.",
          data: null,
          error: {
            code: "OUTCOME_UNKNOWN",
            message:
              "A previous attempt dispatched to the provider and did not record a terminal result.",
            retryable: false,
          },
        };
        await this.markUnknown(row.id, result);
      } else {
        const result: ToolResult = {
          status: "failed",
          operation: row.tool_name as ToolResult["operation"],
          request_id: row.request_id,
          replayed: false,
          write_status: "not_attempted",
          summary: "Previous claim expired before provider dispatch.",
          data: null,
          error: {
            code: "UPSTREAM_ERROR",
            message: "Previous claim expired before provider dispatch.",
            retryable: true,
          },
        };
        await this.failBeforeWrite(row.id, result);
      }
      recovered += 1;
    }
    return recovered;
  }

  async deleteExpired(now: Date): Promise<number> {
    const cutoff = new Date(
      now.getTime() - this.retentionDays * 24 * 60 * 60 * 1000,
    ).toISOString();
    const result = this.db
      .prepare(
        `DELETE FROM operations
         WHERE completed_at IS NOT NULL
           AND completed_at < ?
           AND state IN ('completed', 'unknown', 'failed_before_write')`,
      )
      .run(cutoff);
    return Number(result.changes ?? 0);
  }

  close(): void {
    this.db.close();
  }

  /** Exposed for account storage helpers that share the same database. */
  getDatabase(): DatabaseSync {
    return this.db;
  }
}
