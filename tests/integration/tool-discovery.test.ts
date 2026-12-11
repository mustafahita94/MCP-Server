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

describe("tool discovery", () => {
  it("exposes exactly send_email and update_google_doc", async () => {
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

    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["send_email", "update_google_doc"]);

    for (const tool of listed.tools) {
      expect(tool.inputSchema).toBeTruthy();
      expect(tool.annotations?.readOnlyHint).toBe(false);
      expect(tool.annotations?.openWorldHint).toBe(true);
    }

    await client.close();
    container.close();
  });
});
