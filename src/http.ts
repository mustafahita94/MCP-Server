#!/usr/bin/env node
import { createServer } from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  localhostHostValidation,
  localhostOriginValidation,
  originValidation,
  toNodeHandler,
} from "@modelcontextprotocol/node";
import { createContainer } from "./app/container.js";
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

async function main(): Promise<void> {
  const container = await createContainer();
  const { config, logger } = container;

  const mcpHandler = createMcpHandler(({ authInfo }) => {
    const principal =
      (authInfo as { principal?: ReturnType<typeof createLocalPrincipal> } | undefined)
        ?.principal ?? createLocalPrincipal();
    return createWorkspaceActionsServer(container, principal);
  });

  const nodeMcp = toNodeHandler(mcpHandler);
  const isLoopback =
    config.http.host === "127.0.0.1" || config.http.host === "localhost";
  const validateHost = isLoopback ? localhostHostValidation() : undefined;
  const validateOrigin = isLoopback
    ? localhostOriginValidation()
    : config.http.allowedOrigins.length > 0
      ? originValidation(config.http.allowedOrigins)
      : undefined;

  const linkStart = createGoogleLinkStartHandler(container);
  const linkCallback = createGoogleLinkCallbackHandler(container);
  const revoke = createGoogleRevokeHandler(container);

  const server = createServer(async (req, res) => {
    try {
      if (validateHost && !validateHost(req, res)) return;
      if (validateOrigin && !validateOrigin(req, res)) return;

      const host = req.headers.host ?? `${config.http.host}:${config.http.port}`;
      const url = new URL(req.url ?? "/", `http://${host}`);

      if (req.method === "GET" && url.pathname === "/healthz") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }

      if (req.method === "GET" && url.pathname === "/readyz") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ready" }));
        return;
      }

      if (
        req.method === "GET" &&
        url.pathname === "/.well-known/oauth-protected-resource"
      ) {
        if (!config.mcpPublicUrl) {
          res.writeHead(404).end("Not configured");
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(buildProtectedResourceMetadata(config)));
        return;
      }

      if (req.method === "GET" && url.pathname === "/oauth/google/callback") {
        const response = await linkCallback(
          new Request(url.toString(), { method: "GET" }),
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }

      if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
        if (config.isHosted) {
          try {
            const authInfo = await verifyBearerToken(
              config,
              typeof req.headers.authorization === "string"
                ? req.headers.authorization
                : null,
            );
            // Attach authInfo for toNodeHandler consumers via a monkey-patch on req.
            (req as { authInfo?: unknown }).authInfo = {
              ...authInfo,
              // createMcpHandler reads authInfo from fetch options; Node adapter
              // forwards req.authInfo when present in newer SDKs. We also wrap below.
            };
            // Use fetch-shaped path to pass authInfo reliably.
            const headerBag = new Headers();
            for (const [key, value] of Object.entries(req.headers)) {
              if (typeof value === "string") headerBag.set(key, value);
              else if (Array.isArray(value)) {
                for (const item of value) headerBag.append(key, item);
              }
            }
            const webRequest = new Request(url.toString(), {
              method: req.method,
              headers: headerBag,
              body:
                req.method === "GET" || req.method === "HEAD"
                  ? undefined
                  : await readBody(req),
              duplex: "half",
            } as RequestInit);
            const response = await mcpHandler.fetch(webRequest, {
              authInfo: {
                token: authInfo.token,
                clientId: authInfo.clientId,
                scopes: authInfo.scopes,
                // custom field consumed by our factory via cast
                principal: authInfo.principal,
              } as never,
            });
            res.writeHead(
              response.status,
              Object.fromEntries(response.headers),
            );
            const buf = Buffer.from(await response.arrayBuffer());
            res.end(buf);
            return;
          } catch (error) {
            if ((error as { status?: number }).status === 401) {
              const response = unauthorizedResponse(config);
              res.writeHead(
                response.status,
                Object.fromEntries(response.headers),
              );
              res.end(Buffer.from(await response.arrayBuffer()));
              return;
            }
            throw error;
          }
        }

        // Local HTTP mode: process ownership / loopback is the boundary.
        void nodeMcp(req, res);
        return;
      }

      if (req.method === "GET" && url.pathname === "/oauth/google/start") {
        let principal = createLocalPrincipal();
        if (config.isHosted) {
          const authInfo = await verifyBearerToken(
            config,
            typeof req.headers.authorization === "string"
              ? req.headers.authorization
              : null,
          );
          principal = authInfo.principal;
        }
        const response = await linkStart(principal);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }

      if (req.method === "POST" && url.pathname === "/account/google/revoke") {
        let principal = createLocalPrincipal();
        if (config.isHosted) {
          const authInfo = await verifyBearerToken(
            config,
            typeof req.headers.authorization === "string"
              ? req.headers.authorization
              : null,
          );
          principal = authInfo.principal;
        }
        const response = await revoke(principal);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }

      res.writeHead(404).end("Not found");
    } catch (error) {
      logger.error("http_request_failed", { error: String(error) });
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
      }
      res.end(JSON.stringify({ error: "internal_error" }));
    }
  });

  server.listen(config.http.port, config.http.host, () => {
    logger.info("http_server_listening", {
      host: config.http.host,
      port: config.http.port,
      hosted: config.isHosted,
    });
  });

  const shutdown = async () => {
    logger.info("http_server_shutting_down");
    await mcpHandler.close();
    container.close();
    server.close(() => process.exit(0));
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

function readBody(req: import("node:http").IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      message: "http_server_failed",
      error: String(error),
    })}\n`,
  );
  process.exit(1);
});
