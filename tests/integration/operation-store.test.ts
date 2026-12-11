import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteOperationStore } from "../../src/store/sqlite-operation-store.js";
import { NodeSqliteDatabase } from "../../src/store/node-sqlite-database.js";
import { successResult } from "../../src/mcp/result.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SqliteOperationStore", () => {
  it("claims once, replays completed results, and rejects conflicts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wa-mcp-"));
    dirs.push(dir);
    const store = await SqliteOperationStore.create({
      db: NodeSqliteDatabase.open(join(dir, "test.db")),
      retentionDays: 30,
    });

    const key = {
      userId: "local:1:test",
      toolName: "send_email" as const,
      requestId: "req-1",
    };

    const first = await store.claim(key, "hash-a");
    expect(first.kind).toBe("claimed");
    if (first.kind !== "claimed") return;

    await store.markDispatched(first.operationId);
    const result = successResult({
      operation: "send_email",
      requestId: "req-1",
      summary: "ok",
      data: { provider: "gmail" },
    });
    await store.complete(first.operationId, result);

    const replay = await store.claim(key, "hash-a");
    expect(replay.kind).toBe("replay");
    if (replay.kind === "replay") {
      expect(replay.result.replayed).toBe(true);
    }

    const conflict = await store.claim(key, "hash-b");
    expect(conflict.kind).toBe("conflict");

    store.close();
  });

  it("marks expired dispatched claims as unknown", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wa-mcp-"));
    dirs.push(dir);
    const store = await SqliteOperationStore.create({
      db: NodeSqliteDatabase.open(join(dir, "test.db")),
      retentionDays: 30,
      leaseMs: 1,
    });

    const key = {
      userId: "local:1:test",
      toolName: "update_google_doc" as const,
      requestId: "req-2",
    };
    const claimed = await store.claim(key, "hash-a");
    expect(claimed.kind).toBe("claimed");
    if (claimed.kind !== "claimed") return;
    await store.markDispatched(claimed.operationId);
    await new Promise((resolve) => setTimeout(resolve, 5));

    const recovered = await store.recoverAbandoned();
    expect(recovered).toBe(1);

    const again = await store.claim(key, "hash-a");
    expect(again.kind).toBe("unknown");
    store.close();
  });
});
