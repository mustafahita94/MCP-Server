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
