#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createContainer } from "./app/container.js";
import { createWorkspaceActionsServer } from "./app/create-mcp-server.js";
import { createLocalPrincipal } from "./auth/principal.js";

async function main(): Promise<void> {
  const container = await createContainer();
  const principal = createLocalPrincipal();

  container.logger.info("stdio_server_starting", {
    user_id: principal.userId,
    data_dir: container.config.dataDir,
  });

  await serveStdio(() => createWorkspaceActionsServer(container, principal));
}

main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      message: "stdio_server_failed",
      error: String(error),
    })}\n`,
  );
  process.exit(1);
});
