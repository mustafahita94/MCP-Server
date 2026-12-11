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

export async function createContainer(
  env: NodeJS.ProcessEnv = process.env,
): Promise<AppContainer> {
  const config = loadConfig(env);
  const logger = createLogger(config.logLevel);
  const sqliteStore = new SqliteOperationStore({
    dbPath: config.dbPath,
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
