#!/usr/bin/env node
import { createServer } from "node:http";
import {
  localhostHostValidation,
  localhostOriginValidation,
  originValidation,
} from "@modelcontextprotocol/node";
import { createContainer } from "./app/container.js";
import { createHttpApp } from "./http-app.js";

async function main(): Promise<void> {
  const container = await createContainer();
  const { config, logger } = container;
  const app = createHttpApp(container);

  const isLoopback =
    config.http.host === "127.0.0.1" || config.http.host === "localhost";
  const validateHost = isLoopback ? localhostHostValidation() : undefined;
  const validateOrigin = isLoopback
    ? localhostOriginValidation()
    : config.http.allowedOrigins.length > 0
      ? originValidation(config.http.allowedOrigins)
      : undefined;

  const server = createServer(async (req, res) => {
    try {
      if (validateHost && !validateHost(req, res)) return;
      if (validateOrigin && !validateOrigin(req, res)) return;

      const host = req.headers.host ?? `${config.http.host}:${config.http.port}`;
      const url = new URL(req.url ?? "/", `http://${host}`);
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

      const response = await app.handleRequest(webRequest);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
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
    await app.close();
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
