import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppConfig } from "../config/env.js";
import {
  SCOPE_DOCS_UPDATE,
  SCOPE_EMAIL_SEND,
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

export async function verifyBearerToken(
  config: AppConfig,
  authorizationHeader: string | null,
): Promise<AuthInfo> {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    const error = new Error("Missing bearer token") as Error & {
      status: number;
    };
    error.status = 401;
    throw error;
  }

  const token = authorizationHeader.slice("Bearer ".length).trim();
  if (!token) {
    const error = new Error("Empty bearer token") as Error & { status: number };
    error.status = 401;
    throw error;
  }

  try {
    const { payload } = await jwtVerify(token, getJwks(config), {
      issuer: config.auth.issuer,
      audience: config.auth.audience,
    });

    const subject = String(payload.sub ?? "");
    if (!subject) {
      const error = new Error("Token missing subject") as Error & {
        status: number;
      };
      error.status = 401;
      throw error;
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
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    const authError = new Error("Invalid access token") as Error & {
      status: number;
      cause?: unknown;
    };
    authError.status = 401;
    authError.cause = error;
    throw authError;
  }
}

export function unauthorizedResponse(config: AppConfig): Response {
  const resource = config.mcpPublicUrl ?? "http://127.0.0.1/mcp";
  const metadata = new URL("/.well-known/oauth-protected-resource", resource)
    .toString()
    .replace(/\/mcp\/\.well-known/, "/.well-known");
  // Prefer absolute well-known on the public origin.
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
  return {
    resource,
    authorization_servers: [config.auth.issuer],
    scopes_supported: [SCOPE_EMAIL_SEND, SCOPE_DOCS_UPDATE],
    bearer_methods_supported: ["header"],
  };
}
