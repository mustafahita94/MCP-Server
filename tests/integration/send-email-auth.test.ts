import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createContainer } from "../../src/app/container.js";
import { createWorkspaceActionsServer } from "../../src/app/create-mcp-server.js";
import { createLocalPrincipal } from "../../src/auth/principal.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("send_email without linked account", () => {
  it("returns AUTH_REQUIRED on dry_run when Google is not linked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wa-mcp-"));
    dirs.push(dir);

    const container = await createContainer({
      ...process.env,
      DATA_DIR: dir,
      NODE_ENV: "test",
      LOG_LEVEL: "error",
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const server = createWorkspaceActionsServer(
      container,
      createLocalPrincipal(),
    );
    await server.connect(serverTransport);

    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(clientTransport);

    const result = await client.callTool({
      name: "send_email",
      arguments: {
        request_id: "auth-check-1",
        to: ["recipient@example.com"],
        subject: "Hello",
        body: "Body",
        dry_run: true,
      },
    });

    expect(result.isError).toBe(true);
    const structured = result.structuredContent as {
      error?: { code?: string };
      write_status?: string;
    };
    expect(structured.error?.code).toBe("AUTH_REQUIRED");
    expect(structured.write_status).toBe("not_attempted");

    await client.close();
    container.close();
  });
});
