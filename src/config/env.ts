import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import * as z from "zod/v4";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DATA_DIR: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z
    .string()
    .default("http://127.0.0.1:8765/oauth/google/callback"),
  GOOGLE_OAUTH_CLIENT_TYPE: z.enum(["desktop", "web"]).default("desktop"),
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  // Empty string in .env (MCP_API_KEY=) is treated as unset.
  MCP_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().min(16).optional(),
  ),
  MCP_PUBLIC_URL: z.string().url().optional(),
  MCP_AUTH_ISSUER: z.string().url().optional(),
  MCP_AUTH_AUDIENCE: z.string().optional(),
  MCP_AUTH_JWKS_URI: z.string().url().optional(),
  TURSO_DATABASE_URL: z.string().optional(),
  TURSO_AUTH_TOKEN: z.string().optional(),
  HTTP_HOST: z.string().default("127.0.0.1"),
  HTTP_PORT: z.coerce.number().int().positive().default(3000),
  HTTP_ALLOWED_ORIGINS: z.string().optional(),
  POLICY_PATH: z.string().optional(),
  OPERATION_RETENTION_DAYS: z.coerce.number().int().min(30).default(30),
  LIVE_TESTS: z.string().optional(),
  LIVE_TEST_RECIPIENT: z.string().optional(),
  LIVE_TEST_DOCUMENT_ID: z.string().optional(),
  VERCEL: z.string().optional(),
});

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  logLevel: "debug" | "info" | "warn" | "error";
  dataDir: string;
  dbPath: string;
  google: {
    clientId: string | undefined;
    clientSecret: string | undefined;
    redirectUri: string;
    clientType: "desktop" | "web";
  };
  tokenEncryptionKey: Buffer | undefined;
  mcpApiKey: string | undefined;
  mcpPublicUrl: string | undefined;
  auth: {
    issuer: string | undefined;
    audience: string | undefined;
    jwksUri: string | undefined;
  };
  /** True when /mcp and Google link routes require Bearer auth. */
  authRequired: boolean;
  http: {
    host: string;
    port: number;
    allowedOrigins: string[];
  };
  policyPath: string | undefined;
  operationRetentionDays: number;
  liveTests: boolean;
  liveTestRecipient: string | undefined;
  liveTestDocumentId: string | undefined;
  tursoDatabaseUrl: string | undefined;
  tursoAuthToken: string | undefined;
  isHosted: boolean;
};

function resolveDataDir(
  raw: string | undefined,
  options: { onVercel: boolean },
): string {
  if (raw && raw.trim()) {
    return isAbsolute(raw) ? raw : resolve(process.cwd(), raw);
  }
  // Vercel has no durable local disk; scratch only (Turso holds durable state).
  if (options.onVercel) {
    return "/tmp/workspace-actions-mcp";
  }
  if (process.env.NODE_ENV === "test") {
    return resolve(process.cwd(), "data", "test");
  }
  return join(homedir(), ".workspace-actions-mcp");
}

function parseEncryptionKey(raw: string | undefined): Buffer | undefined {
  if (!raw) return undefined;
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key",
    );
  }
  return buf;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${details}`);
  }

  const onVercel = Boolean(parsed.data.VERCEL);
  const dataDir = resolveDataDir(parsed.data.DATA_DIR, { onVercel });
  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
  }

  const jwtConfigured = Boolean(
    parsed.data.MCP_AUTH_ISSUER && parsed.data.MCP_AUTH_JWKS_URI,
  );
  const apiKeyConfigured = Boolean(parsed.data.MCP_API_KEY);

  const isHosted = Boolean(
    onVercel ||
      parsed.data.MCP_PUBLIC_URL ||
      parsed.data.MCP_AUTH_ISSUER ||
      parsed.data.MCP_AUTH_JWKS_URI,
  );

  if (isHosted) {
    if (!parsed.data.MCP_PUBLIC_URL) {
      throw new Error("MCP_PUBLIC_URL is required in hosted mode");
    }
    if (!parsed.data.TOKEN_ENCRYPTION_KEY) {
      throw new Error("TOKEN_ENCRYPTION_KEY is required in hosted mode");
    }
    // Private agents: MCP_API_KEY. Multi-user: OIDC JWT. At least one required.
    if (!apiKeyConfigured && !jwtConfigured) {
      throw new Error(
        "Hosted mode requires MCP_API_KEY (recommended for private agents) or MCP_AUTH_ISSUER + MCP_AUTH_JWKS_URI",
      );
    }
    if (parsed.data.MCP_AUTH_ISSUER && !parsed.data.MCP_AUTH_JWKS_URI) {
      throw new Error(
        "MCP_AUTH_JWKS_URI is required when MCP_AUTH_ISSUER is set",
      );
    }
    if (parsed.data.MCP_AUTH_JWKS_URI && !parsed.data.MCP_AUTH_ISSUER) {
      throw new Error(
        "MCP_AUTH_ISSUER is required when MCP_AUTH_JWKS_URI is set",
      );
    }
  }

  if (onVercel && !parsed.data.TURSO_DATABASE_URL) {
    throw new Error(
      "TURSO_DATABASE_URL is required on Vercel (ephemeral filesystem cannot persist SQLite).",
    );
  }

  if (parsed.data.TURSO_DATABASE_URL && !parsed.data.TURSO_AUTH_TOKEN) {
    throw new Error(
      "TURSO_AUTH_TOKEN is required when TURSO_DATABASE_URL is set",
    );
  }

  if (
    onVercel &&
    parsed.data.GOOGLE_CLIENT_ID &&
    parsed.data.GOOGLE_OAUTH_CLIENT_TYPE !== "web"
  ) {
    throw new Error(
      "GOOGLE_OAUTH_CLIENT_TYPE must be 'web' on Vercel (use a Web application OAuth client).",
    );
  }

  const allowedOrigins = (parsed.data.HTTP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return {
    nodeEnv: parsed.data.NODE_ENV,
    logLevel: parsed.data.LOG_LEVEL,
    dataDir,
    dbPath: join(dataDir, "workspace-actions.db"),
    google: {
      clientId: parsed.data.GOOGLE_CLIENT_ID,
      clientSecret: parsed.data.GOOGLE_CLIENT_SECRET,
      redirectUri: parsed.data.GOOGLE_REDIRECT_URI,
      clientType: parsed.data.GOOGLE_OAUTH_CLIENT_TYPE,
    },
    tokenEncryptionKey: parseEncryptionKey(parsed.data.TOKEN_ENCRYPTION_KEY),
    mcpApiKey: parsed.data.MCP_API_KEY,
    mcpPublicUrl: parsed.data.MCP_PUBLIC_URL,
    auth: {
      issuer: parsed.data.MCP_AUTH_ISSUER,
      audience:
        parsed.data.MCP_AUTH_AUDIENCE ?? parsed.data.MCP_PUBLIC_URL ?? undefined,
      jwksUri: parsed.data.MCP_AUTH_JWKS_URI,
    },
    http: {
      host: parsed.data.HTTP_HOST,
      port: parsed.data.HTTP_PORT,
      allowedOrigins,
    },
    policyPath: parsed.data.POLICY_PATH,
    operationRetentionDays: parsed.data.OPERATION_RETENTION_DAYS,
    liveTests: parsed.data.LIVE_TESTS === "1",
    liveTestRecipient: parsed.data.LIVE_TEST_RECIPIENT,
    liveTestDocumentId: parsed.data.LIVE_TEST_DOCUMENT_ID,
    tursoDatabaseUrl: parsed.data.TURSO_DATABASE_URL,
    tursoAuthToken: parsed.data.TURSO_AUTH_TOKEN,
    isHosted,
    authRequired: isHosted || apiKeyConfigured,
  };
}

export function requireGoogleOAuthConfig(config: AppConfig): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  clientType: "desktop" | "web";
} {
  if (!config.google.clientId || !config.google.clientSecret) {
    throw new Error(
      "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required. Copy .env.example to .env and configure Google OAuth.",
    );
  }
  return {
    clientId: config.google.clientId,
    clientSecret: config.google.clientSecret,
    redirectUri: config.google.redirectUri,
    clientType: config.google.clientType,
  };
}
