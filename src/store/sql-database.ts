import { DatabaseSync } from "node:sqlite";
import { createClient, type Client } from "@libsql/client";

export type SqlValue = string | number | bigint | null | Uint8Array;

export interface SqlDatabase {
  exec(sql: string): Promise<void>;
  get<T extends Record<string, unknown>>(
    sql: string,
    params?: SqlValue[],
  ): Promise<T | undefined>;
  all<T extends Record<string, unknown>>(
    sql: string,
    params?: SqlValue[],
  ): Promise<T[]>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): void;
}

function normalizeParams(params: SqlValue[] = []): SqlValue[] {
  return params;
}

export class NodeSqliteDatabase implements SqlDatabase {
  constructor(private readonly db: DatabaseSync) {}

  static open(dbPath: string): NodeSqliteDatabase {
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    return new NodeSqliteDatabase(db);
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async get<T extends Record<string, unknown>>(
    sql: string,
    params: SqlValue[] = [],
  ): Promise<T | undefined> {
    return this.db.prepare(sql).get(...normalizeParams(params)) as
      | T
      | undefined;
  }

  async all<T extends Record<string, unknown>>(
    sql: string,
    params: SqlValue[] = [],
  ): Promise<T[]> {
    return this.db.prepare(sql).all(...normalizeParams(params)) as T[];
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    const result = this.db.prepare(sql).run(...normalizeParams(params));
    return { changes: Number(result.changes ?? 0) };
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = await fn();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}

export class LibsqlDatabase implements SqlDatabase {
  constructor(private readonly client: Client) {}

  static open(options: { url: string; authToken?: string }): LibsqlDatabase {
    const client = createClient({
      url: options.url,
      authToken: options.authToken,
    });
    return new LibsqlDatabase(client);
  }

  async exec(sql: string): Promise<void> {
    await this.client.executeMultiple(sql);
  }

  async get<T extends Record<string, unknown>>(
    sql: string,
    params: SqlValue[] = [],
  ): Promise<T | undefined> {
    const result = await this.client.execute({
      sql,
      args: normalizeParams(params),
    });
    const row = result.rows[0];
    return row as unknown as T | undefined;
  }

  async all<T extends Record<string, unknown>>(
    sql: string,
    params: SqlValue[] = [],
  ): Promise<T[]> {
    const result = await this.client.execute({
      sql,
      args: normalizeParams(params),
    });
    return result.rows as unknown as T[];
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    const result = await this.client.execute({
      sql,
      args: normalizeParams(params),
    });
    return { changes: Number(result.rowsAffected ?? 0) };
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    // Turso HTTP transactions are limited; serialize critical sections in-process.
    return fn();
  }

  close(): void {
    this.client.close();
  }
}
