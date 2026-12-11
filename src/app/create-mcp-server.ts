import { McpServer } from "@modelcontextprotocol/server";
import type { AppContainer } from "./container.js";
import { registerTools } from "../mcp/register-tools.js";
import type { Principal } from "../auth/principal.js";

export const SERVER_INFO = {
  name: "workspace-actions-mcp",
  version: "1.0.0",
} as const;

export function createWorkspaceActionsServer(
  container: AppContainer,
  principal: Principal,
): McpServer {
  const server = new McpServer(SERVER_INFO);
  registerTools(server, container, principal);
  return server;
}
