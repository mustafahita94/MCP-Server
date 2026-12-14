import { describe, expect, it } from "vitest";
import {
  apiKeyMatches,
  verifyBearerToken,
} from "../../src/auth/http-auth.js";
import type { AppConfig } from "../../src/config/env.js";

function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: "test",
    logLevel: "error",
    dataDir: "/tmp",
    dbPath: "/tmp/test.db",
    google: {
      clientId: undefined,
      clientSecret: undefined,
      redirectUri: "http://127.0.0.1/callback",
      clientType: "web",
    },
    tokenEncryptionKey: Buffer.alloc(32),
    mcpApiKey: "test-secret-key-32chars-minimum!",
    mcpPublicUrl: "https://example.vercel.app/mcp",
    auth: {
      issuer: undefined,
      audience: undefined,
      jwksUri: undefined,
    },
    http: { host: "127.0.0.1", port: 3000, allowedOrigins: [] },
    policyPath: undefined,
    operationRetentionDays: 30,
    liveTests: false,
    liveTestRecipient: undefined,
    liveTestDocumentId: undefined,
    tursoDatabaseUrl: undefined,
    tursoAuthToken: undefined,
    isHosted: true,
    authRequired: true,
    ...overrides,
  };
}

describe("MCP_API_KEY auth", () => {
  it("matches equal keys and rejects unequal keys", () => {
    expect(apiKeyMatches("abc", "abc")).toBe(true);
    expect(apiKeyMatches("abc", "abd")).toBe(false);
    expect(apiKeyMatches("short", "longer-value")).toBe(false);
  });

  it("accepts a valid Bearer API key", async () => {
    const key = "test-secret-key-32chars-minimum!";
    const auth = await verifyBearerToken(
      baseConfig({ mcpApiKey: key }),
      `Bearer ${key}`,
    );
    expect(auth.clientId).toBe("mcp-api-key");
    expect(auth.principal.userId).toBe("apikey:owner");
    expect(auth.principal.mode).toBe("hosted");
  });

  it("rejects a wrong API key", async () => {
    await expect(
      verifyBearerToken(
        baseConfig(),
        "Bearer totally-wrong-api-key-value!!",
      ),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects missing Authorization header", async () => {
    await expect(verifyBearerToken(baseConfig(), null)).rejects.toMatchObject({
      status: 401,
    });
  });
});
