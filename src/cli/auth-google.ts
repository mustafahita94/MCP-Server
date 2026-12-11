#!/usr/bin/env node
import { createContainer } from "../app/container.js";
import { createLocalPrincipal } from "../auth/principal.js";
import { runLocalGoogleLinking } from "../auth/google-oauth.js";

async function main(): Promise<void> {
  const container = await createContainer();
  const principal = createLocalPrincipal();

  process.stderr.write(
    "Starting Google account linking in the browser...\n" +
      "Scopes requested: gmail.send, documents, openid, email\n" +
      "The documents scope grants broad access to Google Docs you can open.\n",
  );

  try {
    const linked = await runLocalGoogleLinking({
      config: container.config,
      credentialStore: container.credentials,
      principal,
    });
    process.stderr.write(
      `Linked Google account ${linked.email} (sub=${linked.googleSub}) for ${principal.userId}\n`,
    );
  } finally {
    container.close();
  }
}

main().catch((error) => {
  process.stderr.write(`Google linking failed: ${String(error)}\n`);
  process.exit(1);
});
