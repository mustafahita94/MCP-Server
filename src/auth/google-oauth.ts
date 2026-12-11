import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { URL } from "node:url";
import open from "open";
import type { AppConfig } from "../config/env.js";
import { requireGoogleOAuthConfig } from "../config/env.js";
import type { CredentialStore } from "./credential-store.js";
import type { Principal } from "./principal.js";

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/documents",
  "openid",
  "email",
] as const;

type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
  id_token?: string;
};

export type GoogleTokenSet = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scopes: string[];
  idToken?: string;
};

function base64Url(buffer: Buffer): string {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function createPkce(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length < 2 || !parts[1]) {
    throw new Error("Invalid id_token");
  }
  const payload = Buffer.from(
    parts[1].replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  ).toString("utf8");
  return JSON.parse(payload) as Record<string, unknown>;
}

export function buildGoogleAuthUrl(options: {
  config: AppConfig;
  state: string;
  codeChallenge: string;
}): string {
  const oauth = requireGoogleOAuthConfig(options.config);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", oauth.clientId);
  url.searchParams.set("redirect_uri", oauth.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeGoogleCode(options: {
  config: AppConfig;
  code: string;
  codeVerifier: string;
}): Promise<GoogleTokenSet> {
  const oauth = requireGoogleOAuthConfig(options.config);
  const body = new URLSearchParams({
    code: options.code,
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret,
    redirect_uri: oauth.redirectUri,
    grant_type: "authorization_code",
    code_verifier: options.codeVerifier,
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Google token exchange failed: ${response.status} ${text}`);
  }

  const json = (await response.json()) as TokenResponse;
  if (!json.refresh_token) {
    throw new Error(
      "Google did not return a refresh token. Revoke prior consent and retry with prompt=consent.",
    );
  }

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
    scopes: (json.scope ?? GOOGLE_SCOPES.join(" ")).split(/\s+/),
    idToken: json.id_token,
  };
}

export async function refreshGoogleAccessToken(options: {
  config: AppConfig;
  refreshToken: string;
}): Promise<{ accessToken: string; expiresAt: number; scopes: string[] }> {
  const oauth = requireGoogleOAuthConfig(options.config);
  const body = new URLSearchParams({
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret,
    refresh_token: options.refreshToken,
    grant_type: "refresh_token",
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(
      `Google token refresh failed: ${response.status} ${text}`,
    ) as Error & { status?: number; body?: string };
    error.status = response.status;
    error.body = text;
    throw error;
  }

  const json = (await response.json()) as TokenResponse;
  return {
    accessToken: json.access_token,
    expiresAt: Date.now() + json.expires_in * 1000,
    scopes: (json.scope ?? "").split(/\s+/).filter(Boolean),
  };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
}

export function identityFromIdToken(idToken: string): {
  sub: string;
  email: string;
} {
  const payload = decodeJwtPayload(idToken);
  const sub = String(payload.sub ?? "");
  const email = String(payload.email ?? "");
  if (!sub || !email) {
    throw new Error("id_token missing sub or email");
  }
  return { sub, email };
}

export async function runLocalGoogleLinking(options: {
  config: AppConfig;
  credentialStore: CredentialStore;
  principal: Principal;
}): Promise<{ email: string; googleSub: string }> {
  requireGoogleOAuthConfig(options.config);
  const redirect = new URL(options.config.google.redirectUri);
  if (redirect.hostname !== "127.0.0.1" && redirect.hostname !== "localhost") {
    throw new Error(
      "Local linking requires a loopback GOOGLE_REDIRECT_URI (127.0.0.1 or localhost)",
    );
  }

  const state = base64Url(randomBytes(16));
  const pkce = createPkce();
  const authUrl = buildGoogleAuthUrl({
    config: options.config,
    state,
    codeChallenge: pkce.challenge,
  });

  const port = Number(redirect.port || "80");
  const callbackPath = redirect.pathname;

  const result = await new Promise<{ code: string }>((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const requestUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
        if (requestUrl.pathname !== callbackPath) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const returnedState = requestUrl.searchParams.get("state");
        const code = requestUrl.searchParams.get("code");
        const error = requestUrl.searchParams.get("error");
        if (error) {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end(`Google authorization failed: ${error}`);
          server.close();
          reject(new Error(`Google authorization failed: ${error}`));
          return;
        }
        if (returnedState !== state || !code) {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("Invalid OAuth state or missing code");
          server.close();
          reject(new Error("Invalid OAuth state or missing code"));
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          "<html><body><h1>Google account linked</h1><p>You can close this window.</p></body></html>",
        );
        server.close();
        resolve({ code });
      } catch (error) {
        server.close();
        reject(error);
      }
    });

    server.listen(port, "127.0.0.1", () => {
      void open(authUrl).catch(() => {
        process.stderr.write(`Open this URL to authorize Google:\n${authUrl}\n`);
      });
    });

    server.on("error", reject);
  });

  const tokens = await exchangeGoogleCode({
    config: options.config,
    code: result.code,
    codeVerifier: pkce.verifier,
  });

  if (!tokens.idToken) {
    throw new Error("Google did not return an id_token; ensure openid email scopes are requested");
  }

  const identity = identityFromIdToken(tokens.idToken);
  await options.credentialStore.saveLinkedAccount({
    principal: options.principal,
    googleSub: identity.sub,
    email: identity.email,
    scopes: tokens.scopes.length > 0 ? tokens.scopes : [...GOOGLE_SCOPES],
    refreshToken: tokens.refreshToken,
  });

  return { email: identity.email, googleSub: identity.sub };
}

export function createPendingGoogleLink(options: {
  config: AppConfig;
}): {
  state: string;
  codeVerifier: string;
  authUrl: string;
} {
  const state = base64Url(randomBytes(16));
  const pkce = createPkce();
  return {
    state,
    codeVerifier: pkce.verifier,
    authUrl: buildGoogleAuthUrl({
      config: options.config,
      state,
      codeChallenge: pkce.challenge,
    }),
  };
}
