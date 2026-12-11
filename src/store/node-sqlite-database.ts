import { DatabaseSync } from "node:sqlite";
import type { SqlDatabase, SqlValue } from "./sql-database.js";

function normalizeParams(params: SqlValue[] = []): SqlValue[] {
  return params;
}

/** Local Node.js SQLite (stdio / Docker). Not imported on the Vercel/Turso path. */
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
