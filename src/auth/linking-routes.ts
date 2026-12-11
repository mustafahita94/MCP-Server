import type { AppContainer } from "../app/container.js";
import {
  createPendingGoogleLink,
  exchangeGoogleCode,
  identityFromIdToken,
} from "./google-oauth.js";
import type { Principal } from "./principal.js";

type PendingLink = {
  principal: Principal;
  codeVerifier: string;
  createdAt: number;
};

const pendingLinks = new Map<string, PendingLink>();

export function createGoogleLinkStartHandler(container: AppContainer) {
  return async (principal: Principal): Promise<Response> => {
    const pending = createPendingGoogleLink({ config: container.config });
    pendingLinks.set(pending.state, {
      principal,
      codeVerifier: pending.codeVerifier,
      createdAt: Date.now(),
    });
    return Response.redirect(pending.authUrl, 302);
  };
}

export function createGoogleLinkCallbackHandler(container: AppContainer) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");

    if (error) {
      return new Response(`Google authorization failed: ${error}`, {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    if (!state || !code) {
      return new Response("Missing state or code", { status: 400 });
    }

    const pending = pendingLinks.get(state);
    pendingLinks.delete(state);
    if (!pending || Date.now() - pending.createdAt > 10 * 60 * 1000) {
      return new Response("Invalid or expired OAuth state", { status: 400 });
    }

    try {
      const tokens = await exchangeGoogleCode({
        config: container.config,
        code,
        codeVerifier: pending.codeVerifier,
      });
      if (!tokens.idToken) {
        throw new Error("Missing id_token from Google");
      }
      const identity = identityFromIdToken(tokens.idToken);
      container.credentials.saveLinkedAccount({
        principal: pending.principal,
        googleSub: identity.sub,
        email: identity.email,
        scopes: tokens.scopes,
        refreshToken: tokens.refreshToken,
      });
      return new Response(
        "<html><body><h1>Google account linked</h1><p>You can close this window.</p></body></html>",
        {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        },
      );
    } catch (err) {
      container.logger.error("google_link_failed", { error: String(err) });
      return new Response(`Linking failed: ${String(err)}`, { status: 500 });
    }
  };
}

export function createGoogleRevokeHandler(container: AppContainer) {
  return async (principal: Principal): Promise<Response> => {
    await container.tokens.revoke(principal);
    return Response.json({ status: "revoked" });
  };
}
