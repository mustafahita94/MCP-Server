#!/usr/bin/env node
import { createContainer } from "../app/container.js";

async function main(): Promise<void> {
  const container = await createContainer();
  process.stderr.write(
    `Migrations applied. Database: ${container.config.dbPath}\n`,
  );
  container.close();
}

main().catch((error) => {
  process.stderr.write(`Migration failed: ${String(error)}\n`);
  process.exit(1);
});
