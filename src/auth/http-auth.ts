import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppConfig } from "../config/env.js";
import {
  SCOPE_DOCS_UPDATE,
  SCOPE_EMAIL_SEND,
  createApiKeyPrincipal,
  createHostedPrincipal,
  type Principal,
} from "./principal.js";

export type AuthInfo = {
  clientId: string;
  scopes: string[];
  principal: Principal;
  token: string;
};

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

function getJwks(config: AppConfig) {
  if (!config.auth.jwksUri) {
    throw new Error("MCP_AUTH_JWKS_URI is not configured");
  }
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(config.auth.jwksUri));
  }
  return jwks;
}

function parseScopes(claim: unknown): string[] {
  if (Array.isArray(claim)) {
    return claim.map(String);
  }
  if (typeof claim === "string") {
    return claim.split(/\s+/).filter(Boolean);
  }
  return [SCOPE_EMAIL_SEND, SCOPE_DOCS_UPDATE];
}

function unauthorizedError(message: string): Error & { status: number } {
  const error = new Error(message) as Error & { status: number };
  error.status = 401;
  return error;
}

/** Compare secrets via SHA-256 digests so timingSafeEqual always sees equal-length buffers. */
export function apiKeyMatches(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function jwtAuthConfigured(config: AppConfig): boolean {
  return Boolean(config.auth.issuer && config.auth.jwksUri);
}

async function verifyJwt(
  config: AppConfig,
  token: string,
): Promise<AuthInfo> {
  const { payload } = await jwtVerify(token, getJwks(config), {
    issuer: config.auth.issuer,
    audience: config.auth.audience,
  });

  const subject = String(payload.sub ?? "");
  if (!subject) {
    throw unauthorizedError("Token missing subject");
  }

  const scopes = parseScopes(payload.scope ?? payload.scp);
  const principal = createHostedPrincipal({
    issuer: config.auth.issuer!,
    subject,
    scopes,
  });

  return {
    clientId: String(payload.client_id ?? payload.azp ?? subject),
    scopes,
    principal,
    token,
  };
}

/**
 * Hosted/private auth: prefer MCP_API_KEY (personal agents), else OIDC JWT.
 */
export async function verifyBearerToken(
  config: AppConfig,
  authorizationHeader: string | null,
): Promise<AuthInfo> {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    throw unauthorizedError("Missing bearer token");
  }

  const token = authorizationHeader.slice("Bearer ".length).trim();
  if (!token) {
    throw unauthorizedError("Empty bearer token");
  }

  if (config.mcpApiKey && apiKeyMatches(token, config.mcpApiKey)) {
    const principal = createApiKeyPrincipal();
    return {
      clientId: "mcp-api-key",
      scopes: principal.scopes,
      principal,
      token,
    };
  }

  if (jwtAuthConfigured(config)) {
    try {
      return await verifyJwt(config, token);
    } catch (error) {
      if ((error as { status?: number }).status) throw error;
      const authError = unauthorizedError("Invalid access token");
      (authError as Error & { cause?: unknown }).cause = error;
      throw authError;
    }
  }

  if (config.mcpApiKey) {
    throw unauthorizedError("Invalid API key");
  }

  throw unauthorizedError("No authentication method configured");
}

export function unauthorizedResponse(config: AppConfig): Response {
  const resource = config.mcpPublicUrl ?? "http://127.0.0.1/mcp";
  const origin = new URL(resource).origin;
  const resourceMetadata = `${origin}/.well-known/oauth-protected-resource`;

  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer realm="workspace-actions-mcp", resource_metadata="${resourceMetadata}", scope="${SCOPE_EMAIL_SEND} ${SCOPE_DOCS_UPDATE}"`,
    },
  });
}

export function forbiddenResponse(config: AppConfig, scope: string): Response {
  const origin = new URL(config.mcpPublicUrl ?? "http://127.0.0.1").origin;
  const resourceMetadata = `${origin}/.well-known/oauth-protected-resource`;
  return new Response(JSON.stringify({ error: "insufficient_scope" }), {
    status: 403,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer error="insufficient_scope", scope="${scope}", resource_metadata="${resourceMetadata}"`,
    },
  });
}

export function buildProtectedResourceMetadata(config: AppConfig): object {
  const resource = config.mcpPublicUrl!;
  const authorizationServers = config.auth.issuer
    ? [config.auth.issuer]
    : [];
  return {
    resource,
    authorization_servers: authorizationServers,
    scopes_supported: [SCOPE_EMAIL_SEND, SCOPE_DOCS_UPDATE],
    bearer_methods_supported: ["header"],
    // Private deployments authenticate with MCP_API_KEY as Bearer token.
    ...(config.mcpApiKey
      ? { mcp_api_key_supported: true }
      : {}),
  };
}
