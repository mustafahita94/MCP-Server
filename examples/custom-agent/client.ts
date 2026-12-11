/**
 * Minimal custom MCP client that discovers and invokes the two business tools.
 *
 * Usage:
 *   npx tsx examples/custom-agent/client.ts
 *
 * Set WORKSPACE_ACTIONS_CMD / WORKSPACE_ACTIONS_ARGS to override the stdio command.
 */
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { resolve } from "node:path";

async function main(): Promise<void> {
  const command = process.env.WORKSPACE_ACTIONS_CMD ?? "node";
  const args = process.env.WORKSPACE_ACTIONS_ARGS
    ? process.env.WORKSPACE_ACTIONS_ARGS.split(" ")
    : [resolve("dist/stdio.js")];

  const transport = new StdioClientTransport({ command, args });
  const client = new Client({
    name: "workspace-actions-custom-agent",
    version: "1.0.0",
  });

  await client.connect(transport);

  const tools = await client.listTools();
  console.log(
    "Discovered tools:",
    tools.tools.map((tool) => tool.name).join(", "),
  );

  const emailPreview = await client.callTool({
    name: "send_email",
    arguments: {
      request_id: "custom-agent-email-preview",
      to: ["recipient@example.com"],
      subject: "Custom agent preview",
      body: "This is a dry-run from the custom agent example.",
      body_format: "text",
      dry_run: true,
    },
  });
  console.log("send_email dry_run:", JSON.stringify(emailPreview, null, 2));

  const docPreview = await client.callTool({
    name: "update_google_doc",
    arguments: {
      request_id: "custom-agent-docs-preview",
      document_id: process.env.LIVE_TEST_DOCUMENT_ID ?? "REPLACE_WITH_DOC_ID",
      mode: "append",
      text: "Custom agent dry-run note\n",
      dry_run: true,
    },
  });
  console.log(
    "update_google_doc dry_run:",
    JSON.stringify(docPreview, null, 2),
  );

  await client.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
