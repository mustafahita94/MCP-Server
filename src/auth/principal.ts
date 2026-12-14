import { userInfo } from "node:os";

export type Principal = {
  userId: string;
  mode: "local" | "hosted";
  scopes: string[];
};

export const SCOPE_EMAIL_SEND = "workspace.email.send";
export const SCOPE_DOCS_UPDATE = "workspace.docs.update";

export function createLocalPrincipal(): Principal {
  const info = userInfo();
  const username = info.username || "unknown";
  const uid =
    typeof info.uid === "number" && info.uid >= 0
      ? String(info.uid)
      : username;
  return {
    userId: `local:${uid}:${username}`,
    mode: "local",
    scopes: [SCOPE_EMAIL_SEND, SCOPE_DOCS_UPDATE],
  };
}

export function createHostedPrincipal(options: {
  issuer: string;
  subject: string;
  scopes?: string[];
}): Principal {
  return {
    userId: `${options.issuer}|${options.subject}`,
    mode: "hosted",
    scopes: options.scopes ?? [SCOPE_EMAIL_SEND, SCOPE_DOCS_UPDATE],
  };
}

/** Single-owner principal for private MCP_API_KEY auth (personal agents). */
export function createApiKeyPrincipal(options?: {
  subject?: string;
  scopes?: string[];
}): Principal {
  const subject = options?.subject ?? "owner";
  return {
    userId: `apikey:${subject}`,
    mode: "hosted",
    scopes: options?.scopes ?? [SCOPE_EMAIL_SEND, SCOPE_DOCS_UPDATE],
  };
}

export function principalHasScope(
  principal: Principal,
  scope: string,
): boolean {
  return principal.scopes.includes(scope);
}
