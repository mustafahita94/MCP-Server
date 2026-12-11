import type { AppConfig } from "../config/env.js";
import { loadConfig } from "../config/env.js";
import { InvocationPolicy } from "../config/policy.js";
import { createLogger, type Logger } from "../logging/logger.js";
import { CredentialStore } from "../auth/credential-store.js";
import { GoogleTokenProvider } from "../auth/google-token-provider.js";
import { GmailProvider } from "../email/gmail-provider.js";
import type { EmailProvider } from "../email/email-provider.js";
import { DocsClient } from "../docs/docs-client.js";
import { SqliteOperationStore } from "../store/sqlite-operation-store.js";
import type { OperationStore } from "../store/operation-store.js";
import { LibsqlDatabase, type SqlDatabase } from "../store/sql-database.js";

export type AppContainer = {
  config: AppConfig;
  logger: Logger;
  store: OperationStore;
  credentials: CredentialStore;
  tokens: GoogleTokenProvider;
  email: EmailProvider;
  docs: DocsClient;
  policy: InvocationPolicy;
  close: () => void;
};

async function openDatabase(config: AppConfig): Promise<SqlDatabase> {
  if (config.tursoDatabaseUrl) {
    return LibsqlDatabase.open({
      url: config.tursoDatabaseUrl,
      authToken: config.tursoAuthToken,
    });
  }
  // Dynamic import keeps `node:sqlite` out of the Vercel/Turso bundle graph.
  const { NodeSqliteDatabase } = await import(
    "../store/node-sqlite-database.js"
  );
  return NodeSqliteDatabase.open(config.dbPath);
}

export async function createContainer(
  env: NodeJS.ProcessEnv = process.env,
): Promise<AppContainer> {
  const config = loadConfig(env);
  const logger = createLogger(config.logLevel);
  const db = await openDatabase(config);
  const sqliteStore = await SqliteOperationStore.create({
    db,
    retentionDays: config.operationRetentionDays,
  });
  const recovered = await sqliteStore.recoverAbandoned();
  if (recovered > 0) {
    logger.warn("recovered_abandoned_operations", { count: recovered });
  }
  await sqliteStore.deleteExpired(new Date());

  const credentials = new CredentialStore(sqliteStore.getDatabase(), config);
  const tokens = new GoogleTokenProvider(config, credentials);
  const email = new GmailProvider(tokens);
  const docs = new DocsClient(tokens);
  const policy = InvocationPolicy.fromFile(config.policyPath);

  return {
    config,
    logger,
    store: sqliteStore,
    credentials,
    tokens,
    email,
    docs,
    policy,
    close: () => {
      sqliteStore.close();
    },
  };
}

/** Reuse one container across warm serverless invocations. */
let cachedContainer: Promise<AppContainer> | undefined;

export function getSharedContainer(
  env: NodeJS.ProcessEnv = process.env,
): Promise<AppContainer> {
  cachedContainer ??= createContainer(env);
  return cachedContainer;
}
