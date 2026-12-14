import { createMcpHandler } from "@modelcontextprotocol/server";
import type { AppContainer } from "./app/container.js";
import { createWorkspaceActionsServer } from "./app/create-mcp-server.js";
import {
  buildProtectedResourceMetadata,
  unauthorizedResponse,
  verifyBearerToken,
} from "./auth/http-auth.js";
import {
  createGoogleLinkCallbackHandler,
  createGoogleLinkStartHandler,
  createGoogleRevokeHandler,
} from "./auth/linking-routes.js";
import { createLocalPrincipal } from "./auth/principal.js";

export function createHttpApp(container: AppContainer) {
  const { config, logger } = container;

  const mcpHandler = createMcpHandler(({ authInfo }) => {
    const principal =
      (
        authInfo as
          | { principal?: ReturnType<typeof createLocalPrincipal> }
          | undefined
      )?.principal ?? createLocalPrincipal();
    return createWorkspaceActionsServer(container, principal);
  });

  const linkStart = createGoogleLinkStartHandler(container);
  const linkCallback = createGoogleLinkCallbackHandler(container);
  const revoke = createGoogleRevokeHandler(container);

  const handleRequest = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/healthz") {
      return Response.json({ status: "ok" });
    }

    if (request.method === "GET" && url.pathname === "/readyz") {
      return Response.json({ status: "ready" });
    }

    if (
      request.method === "GET" &&
      url.pathname === "/.well-known/oauth-protected-resource"
    ) {
      if (!config.mcpPublicUrl) {
        return new Response("Not configured", { status: 404 });
      }
      return Response.json(buildProtectedResourceMetadata(config));
    }

    if (request.method === "GET" && url.pathname === "/oauth/google/callback") {
      return linkCallback(request);
    }

    if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
      if (config.authRequired) {
        try {
          const authInfo = await verifyBearerToken(
            config,
            request.headers.get("authorization"),
          );
          return mcpHandler.fetch(request, {
            authInfo: {
              token: authInfo.token,
              clientId: authInfo.clientId,
              scopes: authInfo.scopes,
              principal: authInfo.principal,
            } as never,
          });
        } catch (error) {
          if ((error as { status?: number }).status === 401) {
            return unauthorizedResponse(config);
          }
          throw error;
        }
      }

      return mcpHandler.fetch(request, {
        authInfo: {
          token: "local",
          clientId: "local",
          scopes: [],
          principal: createLocalPrincipal(),
        } as never,
      });
    }

    if (request.method === "GET" && url.pathname === "/oauth/google/start") {
      let principal = createLocalPrincipal();
      if (config.authRequired) {
        try {
          const authInfo = await verifyBearerToken(
            config,
            request.headers.get("authorization"),
          );
          principal = authInfo.principal;
        } catch (error) {
          if ((error as { status?: number }).status === 401) {
            return unauthorizedResponse(config);
          }
          throw error;
        }
      }
      return linkStart(principal);
    }

    if (request.method === "POST" && url.pathname === "/account/google/revoke") {
      let principal = createLocalPrincipal();
      if (config.authRequired) {
        try {
          const authInfo = await verifyBearerToken(
            config,
            request.headers.get("authorization"),
          );
          principal = authInfo.principal;
        } catch (error) {
          if ((error as { status?: number }).status === 401) {
            return unauthorizedResponse(config);
          }
          throw error;
        }
      }
      return revoke(principal);
    }

    return new Response("Not found", { status: 404 });
  };

  return {
    handleRequest,
    close: async () => {
      await mcpHandler.close();
    },
    logger,
  };
}
