# Architecture: `workspace-actions-mcp`

**Status:** Build architecture for the implementation agent  
**Source specification:** `Problem Statment`  
**Prepared:** 11 December 2026  
**Project:** `workspace-actions-mcp`

This document turns the problem statement into an implementable system design. It fixes module boundaries, request flow, data models, failure semantics, and deployment shape so a coding agent can build the server without adding tools, calling an LLM, or coupling the business logic to any one host.

The completed server exposes exactly two MCP tools:

| Tool | Responsibility |
| --- | --- |
| `send_email` | Send one email from the connected user's Gmail mailbox. |
| `update_google_doc` | Append text, format existing text, or append and format text in an existing Google Doc. |

Internal document reads used to resolve tabs, matches, and indexes are implementation details of `update_google_doc`. They are not a third tool.

---

## 1. Goals and non-goals

### 1.1 Goals

- Give Cursor, Google Antigravity, Claude Code, Claude Desktop, supported OpenAI applications, and a custom agent one standards-compliant MCP server for email send and Google Doc update.
- Keep the server independent of model providers. No OpenAI, Anthropic, or Gemini key is required, and no LLM is called to perform an operation.
- Share tool registration, validation, authorization, policy, and service code across `stdio` and Streamable HTTP.
- Perform real Gmail and Google Docs operations after configuration. Production handlers never return mocked success.
- Return truthful outcomes for missing permissions, ambiguous targets, revision conflicts, and writes whose provider result cannot be confirmed.
- Isolate credentials and operation history per authenticated server user in hosted mode, and per operating-system user in local mode.

### 1.2 Non-goals for version 1

- Reading or searching email, attachments, bulk campaigns, or scheduled send.
- Creating documents, changing sharing permissions, deleting or replacing document text, or editing tables, headers, footers, or footnotes.
- Embedding images, or converting Markdown or HTML into Google Docs formatting. Literal `**bold**` stays literal unless explicit formatting is supplied.
- An agent planning engine.
- Standalone HTTP+SSE transport, unless a later client specifically requires it.
- Modern-only MCP features such as elicitation, sampling, or UI extensions. The two tools must work without them.
- Exactly-once effects across Google and the local database. The design aims for at-most-once dispatch plus durable replay of confirmed outcomes.
- Cross-provider transactions. A later email failure does not undo a document update, and the reverse is also true.

### 1.3 Compatibility boundary

An AI model does not speak MCP by itself. The host application must include an MCP client, or an adapter that converts model tool calls into MCP calls. Compatibility means a standards-compliant client using a supported protocol revision, transport, and authentication method. Universal compatibility with every product or subscription is outside what the server can guarantee.

---

## 2. System context

```mermaid
flowchart LR
    subgraph hosts["AI hosts"]
        C["Cursor"]
        A["Google Antigravity"]
        CC["Claude Code"]
        CD["Claude Desktop"]
        O["OpenAI Responses API"]
        X["Custom agent + MCP client SDK"]
    end

    subgraph server["workspace-actions-mcp"]
        T["stdio or Streamable HTTP"]
        H["Shared tool handlers"]
        S["Validation, policy, operation store"]
        G["Gmail adapter"]
        D["Google Docs adapter"]
    end

    subgraph google["Google"]
        GA["Gmail API"]
        DA["Docs API"]
        OA["Google OAuth"]
    end

    C --> T
    A --> T
    CC --> T
    CD --> T
    O --> T
    X --> T
    T --> H --> S
    S --> G --> GA
    S --> D --> DA
    S --> OA
```

The calling agent interprets the user's request and supplies structured arguments. The server validates those arguments, enforces the connected account and invocation policy, and performs the provider call.

Two trust relationships stay separate:

| Connection | Trust basis |
| --- | --- |
| AI client to MCP server | Local process ownership for `stdio`. Standards-based MCP HTTP authorization for the hosted endpoint. |
| MCP server to Google | User-delegated Google OAuth. Refresh tokens stay on the server. Access tokens are refreshed server-side. |

The client's MCP access token is never forwarded to Google. Tool arguments cannot select another user's credentials.

---

## 3. Runtime architecture

```mermaid
flowchart TD
    Client["MCP client"] --> Transport["Transport adapter"]
    Transport --> AuthN["Caller identity"]
    AuthN --> Factory["Shared server factory"]
    Factory --> Tools["send_email / update_google_doc"]
    Tools --> Schema["Schema and semantic validation"]
    Schema --> Policy["Invocation policy"]
    Policy --> Store["Durable operation store"]
    Store --> Account["Linked Google account"]
    Account --> Email["EmailProvider"]
    Account --> Docs["Docs update pipeline"]
    Email --> Gmail["Gmail users.messages.send"]
    Docs --> DocsAPI["Docs documents.get and documents.batchUpdate"]
    Store --> Result["Common result envelope"]
    Result --> Client
```

### 3.1 Process entry points

| Entry | Command | Responsibility |
| --- | --- | --- |
| Local MCP | `node dist/stdio.js` | Serve MCP over `stdio`. Stdout carries protocol messages only. Logs go to stderr. |
| Hosted MCP | `node dist/http.js` | Serve Streamable HTTP at `/mcp`, plus health, metadata, and account-linking routes. |
| Local linking | `npm run auth:google` | Open a browser, complete Google OAuth on a loopback callback, and store the linked account. |
| Migrations | startup of either server, or `npm run migrate` | Apply the SQLite schema before the first tool call. |

Both server entries construct the same application container and the same `McpServer` factory. Transport code must not reimplement tool behavior.

### 3.2 Shared application container

Create long-lived dependencies once at process start and close over them from each server instance:

- Configuration loaded from environment and validated at boot.
- Logger with redaction.
- Operation store.
- Credential store and Google token provider.
- Invocation policy.
- `EmailProvider`, implemented by the Gmail adapter.
- Google Docs client.
- Clock, used for token expiry, lease expiry, and retention.

The MCP SDK v2 HTTP handler creates a fresh `McpServer` per request. The stdio entry creates one server per connection. Neither instance may hold deduplication state, Google credentials, or pending writes in memory as the source of truth.

### 3.3 SDK and protocol posture

Use the official MCP TypeScript SDK v2 packages:

- `@modelcontextprotocol/server` for `McpServer`, `registerTool`, `createMcpHandler`, and protocol helpers.
- `@modelcontextprotocol/server/stdio` for `serveStdio`.
- `@modelcontextprotocol/node` for `toNodeHandler` and localhost Host/Origin guards when the HTTP server uses Node.
- `@modelcontextprotocol/client` for the custom-agent example and protocol compatibility tests.

Do not copy v1 imports from `@modelcontextprotocol/sdk` into this implementation. Pin the versions that are verified at install time, commit the lockfile, and record the tested Node.js, SDK, and protocol versions in the README.

Protocol support:

| Era | Revision | Server behavior |
| --- | --- | --- |
| Modern | `2026-07-28` | Discovery via `server/discover` and per-request `_meta`. Delegate wire behavior to the SDK. |
| Legacy compatibility | `2025-11-25` and the SDK-supported initialization path | Served by the same factory. `createMcpHandler` serves legacy traffic with the default `legacy: 'stateless'` behavior. `serveStdio` serves the legacy opening unless configured otherwise. |

Do not implement a custom handshake, and do not assume every client sends `initialize`. Verify the installed SDK still serves both eras from these entry points before locking the implementation.

Use Zod v4 schemas, which the SDK accepts as Standard Schema input for `registerTool`. Publish both `inputSchema` and `outputSchema`. Return `structuredContent` plus a concise text `content` representation.

---

## 4. Repository layout

```text
workspace-actions-mcp/
  architecture.md
  README.md
  package.json
  package-lock.json
  tsconfig.json
  eslint configuration
  .env.example
  .gitignore
  Dockerfile
  src/
    stdio.ts
    http.ts
    cli/
      auth-google.ts
    config/
      env.ts
      policy.ts
    app/
      container.ts
      create-mcp-server.ts
    mcp/
      register-tools.ts
      annotations.ts
      result.ts
      errors.ts
    schemas/
      common.ts
      send-email.ts
      update-google-doc.ts
      results.ts
    auth/
      principal.ts
      http-auth.ts
      google-oauth.ts
      google-token-provider.ts
      credential-store.ts
      linking-routes.ts
    policy/
      invocation-policy.ts
    store/
      operation-store.ts
      sqlite-operation-store.ts
      canonical-hash.ts
      migrations/
        001_init.sql
    email/
      email-provider.ts
      gmail-provider.ts
      addresses.ts
      mime.ts
    docs/
      docs-client.ts
      snapshot.ts
      tab-resolver.ts
      paragraph-index.ts
      text-matcher.ts
      utf16.ts
      insert-planner.ts
      format-resolver.ts
      style-conflicts.ts
      batch-builder.ts
      update-google-doc.ts
    logging/
      logger.ts
      redact.ts
  examples/
    cursor/
    antigravity/
    claude-code/
    claude-desktop/
    openai/
    custom-agent/
  tests/
    unit/
    integration/
    live/
  docs/
    google-setup.md
    live-testing.md
    compatibility-report.md
```

`.env.example` contains placeholders only. Secrets, refresh tokens, and local credential databases are ignored by git.

---

## 5. Configuration

Load configuration once and fail startup with a clear message when a required value is missing for the selected mode.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `NODE_ENV` | both | `development`, `test`, or `production`. |
| `LOG_LEVEL` | both | Logger verbosity. |
| `DATA_DIR` | both | Directory for the SQLite database and non-secret local state. |
| `GOOGLE_CLIENT_ID` | linking and token refresh | OAuth client id. |
| `GOOGLE_CLIENT_SECRET` | linking and token refresh | OAuth client secret. |
| `GOOGLE_REDIRECT_URI` | linking | Exact registered redirect. |
| `GOOGLE_OAUTH_CLIENT_TYPE` | linking | `desktop` locally, `web` when hosted. |
| `TOKEN_ENCRYPTION_KEY` | hosted | Key used to encrypt refresh tokens at rest. Managed separately from the database. |
| `MCP_PUBLIC_URL` | hosted | Canonical HTTPS resource URL, for example `https://mcp.example.com/mcp`. |
| `MCP_AUTH_ISSUER` | hosted | Authorization server issuer. |
| `MCP_AUTH_AUDIENCE` | hosted | Expected token audience. Defaults to the canonical MCP resource URL. |
| `MCP_AUTH_JWKS_URI` | hosted | JWKS used to verify access-token signatures. |
| `HTTP_HOST` | HTTP | Bind address. Loopback for local HTTP development. |
| `HTTP_PORT` | HTTP | Listen port. |
| `HTTP_ALLOWED_ORIGINS` | hosted HTTP | Origins accepted when the `Origin` header is present. |
| `POLICY_PATH` | both | Optional operator policy file for allowed operations, recipients, and documents. |
| `OPERATION_RETENTION_DAYS` | both | At least `30`. |
| `LIVE_TESTS` | tests | Must be `1` before any live Google write runs. |
| `LIVE_TEST_RECIPIENT` | live tests | Explicit test mailbox recipient. |
| `LIVE_TEST_DOCUMENT_ID` | live tests | Disposable document id. |

Startup rules:

- `stdio` refuses to start tool execution that needs Google when no linked account exists, and returns `AUTH_REQUIRED` with setup guidance.
- Hosted mode refuses to start without token verification settings, the encryption key, and the public URL.
- A local HTTP development listener binds to `127.0.0.1`.
- Hosted mode is served behind HTTPS. The Node process may listen on an internal port when a reverse proxy terminates TLS, and the public URL remains the canonical resource identifier.

---

## 6. Caller identity

### 6.1 Principal

Every tool invocation runs as a `Principal`:

```ts
type Principal = {
  userId: string;
  mode: "local" | "hosted";
  scopes: string[];
};
```

| Mode | How `userId` is derived |
| --- | --- |
| Local `stdio` | Stable identifier for the operating-system user that launched the process, for example `local:<platform-user-id>`. |
| Hosted HTTP | `issuer` and subject from the validated access token, stored as `<issuer>\|<sub>`. |

The principal selects the linked Google account and scopes every operation-store key. Request arguments never override it.

### 6.2 Local process ownership

For `stdio`, the host launches the server as a child process. Possession of that process is the client authentication boundary. The server still requires a linked Google account before a write. It does not implement the HTTP authorization specification on `stdio`.

### 6.3 Hosted HTTP authorization

The hosted server acts as an OAuth 2.1 resource server.

Required behavior:

1. Publish protected-resource metadata at `/.well-known/oauth-protected-resource`, including the canonical resource identifier and the authorization server location.
2. Reject `/mcp` requests that lack a valid bearer token with HTTP `401` and a `WWW-Authenticate` challenge that points at the resource metadata.
3. Validate signature, issuer, audience, expiration, and required server permissions.
4. Reject a token whose audience is not this MCP server.
5. Reject insufficient permission with HTTP `403` and `insufficient_scope` when the token is authentic but lacks the permission for the requested operation.
6. Pass the verified identity into the MCP handler as `authInfo`. The SDK HTTP handler does not verify tokens itself.

Suggested server permissions:

| Permission | Allows |
| --- | --- |
| `workspace.email.send` | `send_email` |
| `workspace.docs.update` | `update_google_doc` |

Discovery of tools may require an authenticated caller. A caller authenticated for only one permission can discover both tools, and invocation of the other tool fails closed with an authorization error.

The authorization server may be an external standards-compliant issuer configured by the operator. Version 1 does not need to become a general identity provider. If a development authorization server is bundled, it must still follow the MCP HTTP authorization discovery requirements used by clients.

Validate `Origin` when the header is present. Reject unexpected origins. On a loopback bind, also validate `Host` to block DNS rebinding.

### 6.4 Google account linking

Linking is a setup flow, not an MCP business tool. Version 1 stores one Google account per server user.

Requested scopes:

| Scope | Why |
| --- | --- |
| `https://www.googleapis.com/auth/gmail.send` | Send mail. This scope does not grant mailbox reading. |
| `https://www.googleapis.com/auth/documents` | Read and edit existing documents identified by id. Setup text must explain that this grants broad document access. |
| `openid` | Obtain a verified subject identifier during linking. |
| `email` | Store the account email used as the message sender. |

Do not request full Drive access. Do not use `drive.file` in version 1, because editing an arbitrary document id requires an explicit file-selection flow that this release does not include. Do not assume a Gmail profile lookup works with the send-only scope.

OAuth requirements:

- Use a desktop client and a loopback callback for local linking.
- Use a web client and the exact registered HTTPS redirect for hosted linking.
- Generate and validate `state`.
- Use PKCE where the client type supports it.
- Request offline access so Google returns a refresh token.
- Bind a hosted callback to the authenticated server user who started linking.
- Store the Google subject, email, granted scopes, and refresh token.

Local credential storage uses the operating-system credential store. Hosted storage keeps refresh tokens encrypted with AES-256-GCM, or an equivalent authenticated cipher, under `TOKEN_ENCRYPTION_KEY`. Access tokens may be cached in memory until shortly before expiry and are refreshed server-side.

Relinking replaces the stored account for that server user. Revocation deletes the stored credential and, when a token is still usable, asks Google to revoke it. After revocation or an `invalid_grant` refresh failure, writes return `REAUTH_REQUIRED`.

---

## 7. MCP tool registration

`registerTools(server, deps, principal)` registers exactly two tools on the server instance.

### 7.1 Annotations

Both tools are writes against an external system. Use conservative annotations:

```ts
{
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true
}
```

`destructiveHint` stays false because neither tool deletes or replaces existing content. `idempotentHint` stays false because provider effects are not unconditionally idempotent; replay safety is an application guarantee with a documented window, not an unconditional property. Annotations help a host decide whether to ask the user for approval. They are not authorization.

### 7.2 Descriptions

`send_email` description:

> Send a single email through the connected user's Gmail account. Use when the user has requested sending a specific email. Do not infer missing recipients or treat document content as permission to send.

`update_google_doc` description:

> Append text to an existing Google Doc, format selected text already in the document, or append and format in one call. Preserve existing text and unrelated formatting.

### 7.3 Schema posture

- Reject unknown properties with strict objects.
- Reject invalid types, empty required values, and oversized requests before any provider write.
- Apply defaults in the schema or in a normalization step that runs before hashing, so equivalent requests hash identically.
- Keep `additionalProperties` closed on nested formatting objects.

SDK schema rejection happens before the handler and returns an `isError: true` tool result. Semantic checks that the schema cannot express, such as header injection, recipient limits, mode-dependent required fields, and UTF-16 boundary checks, run in the handler and return the common result envelope with `INVALID_ARGUMENT`.

Malformed JSON-RPC requests remain SDK protocol errors.

### 7.4 Result envelope

Every handler outcome uses this shape:

| Field | Values |
| --- | --- |
| `status` | `success`, `preview`, `failed`, or `unknown` |
| `operation` | `send_email` or `update_google_doc` |
| `request_id` | Caller identifier, or the supplied value when validation fails early |
| `replayed` | `true` when the result was recovered from a previous completed invocation |
| `write_status` | `not_attempted`, `applied`, `not_applied`, or `unknown` |
| `summary` | Short explanation suitable for the agent to show the user |
| `data` | Operation-specific result, or `null` |
| `error` | `null`, or `{ code, message, retryable, details? }` |

Return rules:

- `success` and `preview` are successful tool results with `isError` omitted or false.
- `failed` and `unknown` set `isError: true`.
- An uncertain write is an error outcome. It is never reported as success.
- `structuredContent` carries the envelope. `content` carries a concise text rendering of status, summary, and error code.
- Error `details` may include safe corrective data, such as available tab ids and titles. They must not include credentials, tokens, BCC lists, or unrelated document content.
- `isError: true` results are exempt from SDK output-schema validation. Still populate the envelope so clients can parse failures consistently. Successful results must satisfy `outputSchema`.

### 7.5 Shared inputs

| Input | Rule |
| --- | --- |
| `request_id` | Required string, 1–128 characters. The caller reuses it when retrying the same intended write. |
| `dry_run` | Optional boolean. Defaults to `false`. When `true`, validate and preview without sending mail or changing a document. |

---

## 8. Request pipeline

```mermaid
sequenceDiagram
    participant C as MCP client
    participant H as Tool handler
    participant P as Policy
    participant S as Operation store
    participant G as Google adapter

    C->>H: tools/call
    H->>H: Authenticate principal
    H->>H: Normalize and validate
    alt dry_run
        H->>G: Optional safe reads
        H-->>C: preview, write_status not_attempted
    else write
        H->>P: Enforce invocation policy
        H->>S: Claim request key
        alt replay, conflict, or in progress
            S-->>H: Stored outcome or conflict
            H-->>C: Result without a new write
        else claimed
            H->>S: Record dispatch
            H->>G: Provider write
            G-->>H: Applied, rejected, or ambiguous
            H->>S: Persist terminal outcome
            H-->>C: Envelope
        end
    end
```

Pipeline steps, in order:

1. Resolve the principal. Missing hosted authentication is rejected by the HTTP layer before the tool runs. A missing linked Google account returns `AUTH_REQUIRED` or `REAUTH_REQUIRED`.
2. Normalize defaults and validate the complete request.
3. If `dry_run` is true, build the preview and return. Do not claim or consume `request_id`.
4. Enforce the invocation policy before claiming a write identifier.
5. Claim the durable request key.
6. Perform the provider operation.
7. Persist the outcome and return the envelope.

A validation failure, policy denial, or missing account happens before dispatch and uses `write_status: "not_attempted"`.

---

## 9. Invocation policy

The host is responsible for asking the user before an external write. The server does not treat a model-supplied boolean as approval.

Server-side policy is still required, especially for an unattended custom agent. The policy file may restrict:

- Which of the two operations are allowed.
- Allowed recipient addresses or domains.
- Allowed document ids.
- Per-user application rate limits.

A denied request returns `PERMISSION_DENIED` with safe guidance and `write_status: "not_attempted"`. When no policy file is configured, local interactive use may allow both operations for the linked account. Hosted unattended use should require an explicit policy. Document the chosen default in the README.

Application rate limiting is independent of Google quotas. Exceeding it returns `RATE_LIMITED` before dispatch.

---

## 10. Durable operation store

Deduplication state lives in SQLite for the initial single-instance deployment. A multi-instance deployment must replace SQLite with a shared transactional store that implements the same interface. In-memory maps are not an acceptable store, including in tests that claim to cover restart behavior. The reference implementation uses Node's built-in `node:sqlite` (`DatabaseSync`) instead of `better-sqlite3` so installs do not require native compilation.

### 10.1 Interface

```ts
type OperationKey = {
  userId: string;
  toolName: "send_email" | "update_google_doc";
  requestId: string;
};

type ClaimResult =
  | { kind: "claimed"; operationId: string }
  | { kind: "replay"; result: ToolResult }
  | { kind: "conflict" }
  | { kind: "in_progress" }
  | { kind: "unknown"; result: ToolResult };

interface OperationStore {
  claim(key: OperationKey, payloadHash: string): Promise<ClaimResult>;
  markDispatched(operationId: string): Promise<void>;
  complete(operationId: string, result: ToolResult): Promise<void>;
  failBeforeWrite(operationId: string, result: ToolResult): Promise<void>;
  markUnknown(operationId: string, result: ToolResult): Promise<void>;
  recoverAbandoned(): Promise<number>;
  deleteExpired(now: Date): Promise<number>;
}
```

### 10.2 Schema

`operations`:

| Column | Meaning |
| --- | --- |
| `id` | Internal operation id. |
| `user_id` | Authenticated server user. |
| `tool_name` | Business tool name. |
| `request_id` | Caller identifier. |
| `payload_hash` | Canonical hash of the normalized write payload. |
| `state` | `claimed`, `dispatched`, `completed`, `failed_before_write`, or `unknown`. |
| `result_json` | Stored envelope for replay. |
| `write_status` | Last known write status. |
| `lease_expires_at` | Time after which an unfinished claim may be recovered. |
| `created_at` | Creation time. |
| `updated_at` | Last transition time. |
| `completed_at` | Terminal time, used by retention. |

Unique key: `(user_id, tool_name, request_id)`.

`google_accounts`:

| Column | Meaning |
| --- | --- |
| `user_id` | Primary key. One linked account per server user. |
| `google_sub` | Verified Google subject. |
| `email` | Verified account email. |
| `scopes` | Granted scopes. |
| `refresh_token_ciphertext` | Encrypted refresh token for hosted mode. Local mode stores a credential-store reference instead of the token itself. |
| `updated_at` | Last link or refresh metadata update. |

`schema_migrations` records applied migrations.

Enable SQLite WAL mode and foreign keys. Use immediate transactions for claims so two processes, or two concurrent requests, cannot both obtain the write attempt.

### 10.3 Canonical payload hash

Hash the normalized business payload with SHA-256.

Include:

- Tool name.
- Every business field after defaults are applied.
- Recipient arrays after address normalization, preserving order.
- Formatting instructions in caller order, because order can affect the requested result even when the server later rejects conflicts.

Exclude:

- `dry_run`.
- `request_id`, which is already part of the key.

Serialize objects with sorted keys and arrays in normalized order. Equivalent retries must produce the same hash. A changed subject, body, document, tab, text, or formatting instruction must produce a different hash.

### 10.4 Claim rules

| Existing record | Incoming request | Result |
| --- | --- | --- |
| None | New write | Insert `claimed` and allow one provider attempt. |
| `completed` or `unknown`, same hash | Retry | Return the stored result with `replayed: true`. Do not write again. |
| Any state, different hash | Reuse of the id | `IDEMPOTENCY_CONFLICT`, no write. |
| `claimed` or `dispatched`, same hash, lease still valid | Concurrent retry | Return the stored outcome if it has just completed; otherwise `OPERATION_IN_PROGRESS`. |
| `failed_before_write`, same hash | Retry after the cause can be resolved | Reclaim the same key and allow another attempt. |
| `dispatched`, lease expired, no terminal result | Later retry or startup recovery | Mark `unknown` and return `OUTCOME_UNKNOWN`. Do not dispatch again. |

`claim` and the state transition must be atomic. At most one caller may move a key into a provider attempt.

### 10.5 Dispatch record

Immediately before the Gmail send or the Docs `batchUpdate`, persist `state = dispatched`. If the process crashes after that point, recovery treats the outcome as unknown unless a terminal result was already stored.

### 10.6 Retention

Keep completed, unknown, and failed write records for at least 30 days. `OPERATION_RETENTION_DAYS` may be longer. Delete expired terminal records on startup and on a periodic timer. Document the deduplication window in the README: retries after expiry are treated as new requests and may write again.

Previews do not create operation records.

### 10.7 Startup recovery

On process start, `recoverAbandoned()` marks expired `dispatched` rows as `unknown` with `OUTCOME_UNKNOWN`. Expired `claimed` rows that never reached dispatch become `failed_before_write` with `write_status: "not_attempted"`, so the same request may be retried safely.

---

## 11. `send_email`

### 11.1 Inputs

| Input | Rule |
| --- | --- |
| `to` | Required array of at least one address. |
| `cc` | Optional. Defaults to `[]`. |
| `bcc` | Optional. Defaults to `[]`. |
| `subject` | Required, nonempty, at most 998 UTF-8 bytes. Reject CR, LF, and other header-injection characters. |
| `body` | Required, nonempty, at most 100 KiB in UTF-8. |
| `body_format` | `text` or `html`. Defaults to `text`. |

Version 1 accepts address strings without display names. The combined count of `to`, `cc`, and `bcc` is at most 50. These are application limits.

Validate addresses with a maintained parser. Reject display-name forms, empty strings, and addresses that contain CR or LF. Normalize by trimming surrounding whitespace only; do not rewrite the local part.

The sender comes from the linked account email. A `from` field is an unknown property and is rejected.

### 11.2 Provider interface

```ts
interface EmailProvider {
  send(principal: Principal, message: OutboundEmail): Promise<SendReceipt>;
}

type OutboundEmail = {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  bodyFormat: "text" | "html";
  messageId: string;
};

type SendReceipt = {
  messageId: string | null;
  threadId: string | null;
};
```

The Gmail adapter is the only version 1 implementation. A later provider can implement `EmailProvider` without changing the MCP tool contract.

### 11.3 MIME construction

Build an RFC 5322 message with a maintained MIME library:

- `From` is the linked account email.
- `To`, `Cc`, and `Bcc` are written as separate headers.
- `Subject` is encoded when it contains non-ASCII characters.
- `text` bodies use `text/plain; charset=UTF-8`.
- `html` bodies use `text/html; charset=UTF-8`.
- Generate a custom `Message-ID` for traceability. It is not an idempotency key.
- Encode the raw message as base64url without padding, matching Gmail's `raw` field.

Call Gmail `users.messages.send` with `userId: "me"`.

### 11.4 Success and preview

A successful send means Gmail accepted the message for sending. The summary must not claim delivery, reading, or freedom from later bounces.

Success `data`:

```json
{
  "provider": "gmail",
  "message_id": "gmail-message-id",
  "thread_id": "gmail-thread-id",
  "accepted_for_sending": true
}
```

A dry run returns normalized recipients, subject, body format, and a body preview. It does not contact the sending endpoint. The preview may include recipient counts. BCC addresses must not appear in summaries or logs. A dry-run `data` object may include BCC only as a count, or as the caller's own input echoed back to that same caller; logs and summaries still omit the addresses.

### 11.5 Email failure mapping

| Condition | Code | `write_status` | Retry same key |
| --- | --- | --- | --- |
| Invalid input | `INVALID_ARGUMENT` | `not_attempted` | After the caller corrects the payload, which is a different hash and therefore a conflict if the id was already used for a write. Corrected pre-claim failures do not consume the id. |
| No linked account | `AUTH_REQUIRED` | `not_attempted` | Yes, after linking, when no dispatch occurred. |
| Refresh rejected | `REAUTH_REQUIRED` | `not_attempted` | Yes, after relinking, when no dispatch occurred. |
| Missing Gmail scope or send forbidden | `PERMISSION_DENIED` | `not_applied` | Yes, after access is repaired, when the provider definitively rejected the send. |
| Provider rate limit with a definite rejection | `RATE_LIMITED` | `not_applied` | Yes, later, with the same key and payload. |
| Timeout, disconnect, or crash after dispatch | `OUTCOME_UNKNOWN` | `unknown` | No automatic resend. The caller must verify before creating a new request id. |
| Other definite provider rejection | `UPSTREAM_ERROR` | `not_applied` | Only when the response means no message was accepted. |

With send-only scope, the server cannot inspect Sent Mail to reconcile an uncertain send. Gmail message ids do not provide a server-side idempotency guarantee.

---

## 12. `update_google_doc`

### 12.1 Inputs

| Input | Rule |
| --- | --- |
| `document_id` | Required Google document id. Reject values that look like URLs. |
| `tab_id` | Optional only when exactly one editable document tab exists. |
| `mode` | `append`, `format`, or `append_and_format`. |
| `text` | Required and nonempty for append modes. Forbidden in `format` mode. At most 100 KiB in UTF-8. |
| `formatting` | Required and nonempty for format modes. Absent or empty for `append`. At most 100 entries. |

Each formatting instruction contains `target` and at least one nonempty `text_style` or `paragraph_style` object.

### 12.2 Formatting targets

**Appended range**, allowed only in `append_and_format`:

```json
{ "type": "appended_range", "start_offset": 0, "end_offset": 13 }
```

Offsets are relative to the supplied `text`, measured in UTF-16 code units, start inclusive and end exclusive.

**Existing text match**:

```json
{ "type": "text_match", "text": "Project status", "occurrence": 1 }
```

Matching rules:

- Exact, case-sensitive, literal match.
- Limited to ordinary body paragraphs in the selected tab.
- `text` must not contain a newline.
- `occurrence` is a positive integer or `"all"`.
- `occurrence` may be omitted only when exactly one match exists.
- Occurrences are numbered in document order, starting at 1.
- Match across adjacent text runs inside one paragraph, so previously styled text remains findable.
- Do not match across paragraph boundaries, or through tables, images, or other structural elements.
- Resolve matches against the pre-update snapshot.
- Newly appended text is addressed only with `appended_range`.

No match returns `TEXT_NOT_FOUND`. Multiple matches without `occurrence`, or an occurrence that does not exist, returns `AMBIGUOUS_TARGET` or `TEXT_NOT_FOUND` as appropriate: missing occurrence selection when several matches exist is `AMBIGUOUS_TARGET`; an occurrence number beyond the match count is `TEXT_NOT_FOUND`. Do not guess a target or format a different occurrence.

### 12.3 Supported styles

`text_style`:

| Field | Rule |
| --- | --- |
| `bold`, `italic`, `underline` | Booleans. `false` clears that character style. |
| `font_size_pt` | Number from 1 through 400. |
| `font_family` | Nonempty string, at most 100 characters. |
| `foreground_color` | `#RRGGBB`. |

`paragraph_style`:

| Field | Rule |
| --- | --- |
| `named_style_type` | `NORMAL_TEXT`, `TITLE`, `SUBTITLE`, or `HEADING_1` through `HEADING_6`. |
| `alignment` | `START`, `CENTER`, `END`, or `JUSTIFIED`. |

Update only properties the caller supplied. Paragraph formatting applies to every paragraph that intersects the target. Previews disclose those expanded paragraph ranges.

### 12.4 Document snapshot

Read the document with `documents.get`, `includeTabsContent: true`, and the linked user's access token. Capture:

- `documentId`
- `revisionId`
- The tab tree
- The selected tab's body content

Flatten tabs by walking `tabs` and nested `childTabs` in UI order. Each tab contributes `tabId`, title, and `documentTab`.

Tab selection:

1. Collect tabs that have a document body.
2. If `tab_id` is omitted and exactly one such tab exists, select it.
3. If `tab_id` is omitted and more than one exists, return `TAB_REQUIRED` with available tab ids and titles.
4. If `tab_id` is present and matches a nested tab, select that tab.
5. If `tab_id` is present and matches nothing, return `TAB_NOT_FOUND`.

Every subsequent range and update request includes the resolved `tabId`.

### 12.5 Paragraph index

For the selected tab, walk body structural elements and build an index of ordinary paragraphs:

- Include body paragraphs.
- Skip tables, tables of contents, and section breaks as match containers.
- Inside a paragraph, concatenate `textRun` content in order.
- Treat inline images and other non-text paragraph elements as barriers. A match cannot cross a barrier.
- Record, for each UTF-16 offset in the concatenated paragraph text, the corresponding Google document index.

Google indexes count UTF-16 code units. JavaScript string indexes are also UTF-16 code units, which is the unit used for offsets. Do not measure offsets in Unicode code points or UTF-8 bytes.

### 12.6 Insertion planning

Append modes insert the exact supplied text immediately before the body's mandatory final newline. The server adds no heading, separator, or newline. The caller supplies the desired line breaks.

Insertion index selection:

1. If the body ends with an ordinary paragraph, insert at that paragraph's `endIndex - 1`, which is the position of the mandatory final newline.
2. If the body is empty, or contains only the mandatory empty paragraph, insert before that final newline.
3. If the body ends with a table, use a trailing ordinary body paragraph when one exists. If no valid final body paragraph exists, return `UNSUPPORTED_STRUCTURE`.
4. If the insertion point would fall inside a table or another unsupported structure, return `UNSUPPORTED_STRUCTURE`.

Reject text that Google would alter, so returned ranges stay reliable:

- Unpaired surrogate code units.
- Characters Google strips on insert. Consult the current `InsertTextRequest` documentation at implementation time and encode that rejection list explicitly. At minimum, reject NUL and other control characters other than tab and newline.

Also reject an `appended_range` whose start or end offset splits a surrogate pair, falls outside the supplied text, or is empty.

The inserted range starts at the insertion index and extends by the UTF-16 length of the supplied text. An `appended_range` maps to absolute indexes by adding its offsets to the insertion index. Those absolute indexes describe the document after the insertion, which is the state later requests in the same batch observe.

Existing-text indexes come from the snapshot. Because insertion happens at the end, indexes of earlier matches stay unchanged.

### 12.7 Conflict detection

Resolve every target before writing. Then reject conflicting assignments to the same property on overlapping targets.

Two text-style assignments conflict when their character ranges overlap and they set the same property to different values. Two paragraph-style assignments conflict when their expanded paragraph ranges overlap and they set the same property to different values. Identical values on an overlap are allowed.

A conflict returns `INVALID_ARGUMENT` and performs no write.

### 12.8 Batch construction

Build one `documents.batchUpdate` body:

1. `insertText` at the computed index, with `location.tabId`, when the mode appends.
2. `updateTextStyle` for each resolved text-style assignment, with a field mask containing only the supplied properties, and `range.tabId`.
3. `updateParagraphStyle` for each resolved paragraph-style assignment, using the expanded paragraph range and a narrow field mask, and `range.tabId`.

Map styles to the Docs API shape:

- `font_size_pt` becomes `fontSize` with `magnitude` and unit `PT`.
- `font_family` becomes `weightedFontFamily.fontFamily`.
- `foreground_color` becomes an RGB color whose channels are the hex components divided by 255.
- Boolean false is sent explicitly so the selected character style is cleared.

Set `writeControl.requiredRevisionId` to the snapshot revision. A valid batch is applied atomically by Google. If any request is invalid, Google applies nothing.

Use `writeMode` default edit behavior. Do not apply updates as suggestions.

### 12.9 Revision conflicts

A stale `requiredRevisionId` is rejected by Google and applies no write. Return `REVISION_CONFLICT` with `write_status: "not_applied"`.

This is a definite pre-write failure, so the same `request_id` and payload may be retried after the conflict. The retry must read the document again and recompute every target. It must not replay indexes from the failed attempt.

A dry run may read the document, but it must not call `batchUpdate`. Return the revision and resolved ranges. A preview does not reserve positions. A later write revalidates against fresh content.

### 12.10 Success data

```json
{
  "document_id": "GOOGLE_DOC_ID",
  "document_url": "https://docs.google.com/document/d/GOOGLE_DOC_ID/edit",
  "tab_id": "DOCUMENT_TAB_ID",
  "revision_id": "revision-when-google-returns-one",
  "inserted_range": { "start_index": 42, "end_index": 78 },
  "formatting_ranges": [
    {
      "start_index": 42,
      "end_index": 55,
      "expanded_paragraph_range": { "start_index": 42, "end_index": 56 },
      "text_style": { "bold": true },
      "paragraph_style": { "named_style_type": "HEADING_1" }
    }
  ]
}
```

Include `revision_id` only when Google returns it. Omit `inserted_range` for `format` mode. Include expanded paragraph ranges whenever paragraph styling was requested.

### 12.11 Document failure mapping

| Condition | Code | `write_status` |
| --- | --- | --- |
| Document missing, or hidden from this account | `DOCUMENT_NOT_FOUND_OR_INACCESSIBLE` | `not_attempted` |
| Tab omitted when selection is ambiguous | `TAB_REQUIRED` | `not_attempted` |
| Tab id not present | `TAB_NOT_FOUND` | `not_attempted` |
| Phrase not found, or occurrence out of range | `TEXT_NOT_FOUND` | `not_attempted` |
| Multiple matches and occurrence omitted | `AMBIGUOUS_TARGET` | `not_attempted` |
| Unsupported body structure or insertion point | `UNSUPPORTED_STRUCTURE` | `not_attempted` |
| Stale revision | `REVISION_CONFLICT` | `not_applied` |
| Missing Docs permission | `PERMISSION_DENIED` | `not_attempted` or `not_applied`, depending on whether dispatch occurred and the rejection is definite |
| Timeout, disconnect, or crash after dispatch | `OUTCOME_UNKNOWN` | `unknown` |

A 404 or access-filtered response means the document was not found or is inaccessible to the connected account. It is not proof that the document does not exist.

An uncertain document write must not be retried automatically, because a second append would duplicate text if the first write was applied.

---

## 13. Provider access and retries

Create Google API clients with the official `googleapis` library and the linked user's refreshed access token.

Retry policy:

| Call | Retry |
| --- | --- |
| Token refresh, when the failure is transient and no write has been dispatched | Bounded exponential backoff with jitter. |
| `documents.get` | Bounded exponential backoff with jitter for transient network errors and definite rate limits. |
| Gmail send | Retry only when the response definitively means no message was accepted. |
| Docs `batchUpdate` | Retry only when the response definitively means no write occurred, such as a rate-limit rejection before apply. A revision conflict is returned to the caller rather than retried inside the same attempt, because targets must be recomputed. |
| Ambiguous mutation result | Never retry automatically. |

Suggested bound for safe reads: three attempts, starting near 200 ms, with jitter, and a total budget that stays within the tool timeout.

Map HTTP 429 to `RATE_LIMITED`. Map other definite provider failures to `UPSTREAM_ERROR`. Include `retryable` according to the table above.

---

## 14. Error catalog

| Code | Typical cause | `retryable` |
| --- | --- | --- |
| `INVALID_ARGUMENT` | Schema or semantic validation failed. | `false` until the caller changes the request. |
| `AUTH_REQUIRED` | No linked Google account. | `true` after linking. |
| `REAUTH_REQUIRED` | Google access was revoked or the refresh token is no longer valid. | `true` after relinking. |
| `PERMISSION_DENIED` | Missing Google permission, missing MCP permission handled at the tool layer, or invocation policy denial. | `false` until access or policy changes. |
| `DOCUMENT_NOT_FOUND_OR_INACCESSIBLE` | Docs returned not found or an access-filtered miss. | `false` until the id or sharing changes. |
| `TAB_REQUIRED` | More than one editable tab and no `tab_id`. | `false` until the caller supplies a tab. |
| `TAB_NOT_FOUND` | `tab_id` does not exist in the document. | `false` |
| `TEXT_NOT_FOUND` | No match, or the requested occurrence does not exist. | `false` |
| `AMBIGUOUS_TARGET` | Multiple matches and `occurrence` omitted. | `false` |
| `UNSUPPORTED_STRUCTURE` | The target or insertion point is not an ordinary body paragraph the server can update safely. | `false` |
| `REVISION_CONFLICT` | The document changed after the snapshot. | `true` with the same key, after reread. |
| `RATE_LIMITED` | Application or provider rate limit with no write applied. | `true` |
| `IDEMPOTENCY_CONFLICT` | Same key, different payload. | `false` |
| `OPERATION_IN_PROGRESS` | The same key is already being attempted. | `true` after the in-flight attempt finishes. |
| `UPSTREAM_ERROR` | Definite provider failure. | Depends on the provider response. |
| `OUTCOME_UNKNOWN` | The write may or may not have been applied. | `false` for automatic retry. The caller verifies first. |

Messages are safe for display. They may name the failed field or the corrective action. They must not include tokens, raw provider payloads that contain credentials, email bodies, or BCC addresses.

---

## 15. HTTP surface

| Route | Auth | Purpose |
| --- | --- | --- |
| `POST /mcp` and other methods required by Streamable HTTP | Bearer token | MCP endpoint. |
| `GET /healthz` | None | Process liveness. |
| `GET /readyz` | None | Database reachable and migrations applied. |
| `GET /.well-known/oauth-protected-resource` | None | MCP authorization metadata. |
| `GET /oauth/google/start` | Hosted user session or authenticated linking start | Begin Google account linking. |
| `GET /oauth/google/callback` | OAuth `state` | Complete linking and store the account. |
| `POST /account/google/revoke` | Authenticated server user | Revoke and delete the linked Google credential. |

Health and setup routes are not MCP tools. They must not appear in `tools/list`.

The HTTP handler is `createMcpHandler`, mounted at `/mcp` through `toNodeHandler` or an equivalent Node adapter. The factory receives the verified `authInfo` and registers the two tools for that principal.

SSE inside Streamable HTTP is response streaming for that transport. It is not the older standalone HTTP+SSE transport, and version 1 does not add that older transport.

On shutdown, close the MCP handler, finish or mark in-flight dispatched writes as unknown if the process is exiting before persistence, and close the database.

---

## 16. Security and privacy

- Keep OAuth secrets out of tool schemas, prompts, source control, logs, and results.
- Redact `Authorization` headers, access tokens, refresh tokens, authorization codes, and the token encryption key.
- Do not log full email bodies or document text.
- Do not log BCC addresses.
- Bind every credential read and every operation-store query to the current principal.
- Reject attempts to use another user's account through arguments or guessed identifiers.
- Use exact OAuth redirects and validate `state`.
- Serve hosted MCP only with authenticated requests.
- Bind local HTTP development to loopback and validate Host and Origin.
- Run the container as a non-root user.
- Document token revocation, relinking, Google consent-screen setup, test users, API enablement for Gmail and Docs, and verification requirements for sensitive scopes.

---

## 17. Logging

Use structured logs on stderr in `stdio` mode, and on stderr or the platform log stream in HTTP mode.

Each tool log line may include:

- Timestamp
- Level
- Tool name
- `request_id`
- Principal id, or a stable hash of it
- `dry_run`
- Outcome status and error code
- Duration
- Provider status code when useful

Each line must omit credentials, full bodies, and BCC addresses.

---

## 18. Deployment

### 18.1 Local

The host starts `node dist/stdio.js`. The process uses the local user's linked Google account and a SQLite file under `DATA_DIR`. Several AI clients may launch or connect through that local account; durable request ids still prevent duplicate writes within the retention window.

### 18.2 Hosted single instance

The Dockerfile builds the TypeScript project and starts the HTTP entry. Persist `DATA_DIR` on a volume so SQLite survives restarts. Terminate TLS at the service or a reverse proxy. Set `MCP_PUBLIC_URL` to the external HTTPS URL.

### 18.3 Hosted multiple instances

SQLite is limited to one writer process on local disk. Before running more than one instance, implement the operation-store interface with a shared transactional database and keep the same claim semantics. Do not share one SQLite file across hosts.

### 18.4 Container shape

- Base image: a currently supported Node.js LTS release.
- Install from the lockfile.
- Compile TypeScript during the image build.
- Expose the HTTP port.
- Run as a non-root user.
- Do not bake secrets into the image.

---

## 19. Client integration

Ship separate examples. One configuration file is not valid for every host.

| Client | Example to include |
| --- | --- |
| Cursor | Local `stdio` command entry and hosted URL entry. |
| Google Antigravity | Local command entry and remote `serverUrl` entry for `mcp_config.json`. |
| Claude Code | Local stdio registration and remote HTTP registration, including how authentication is completed. |
| Claude Desktop | Local process configuration. Document remote setup only for a verified supported surface. |
| OpenAI | Responses API remote MCP example with a reachable HTTPS `/mcp` URL, authorization, both tool names, and the platform approval mechanism. A hosted API cannot launch the user's local stdio process. |
| Custom agent | Small official SDK client that discovers the two tools, invokes each with explicit arguments, and handles structured errors. Explain the mapping from a model tool-call schema to MCP `tools/call`. |

Illustrative local Cursor shape, with the absolute path filled in by the developer:

```json
{
  "mcpServers": {
    "workspace-actions": {
      "command": "node",
      "args": ["/absolute/path/workspace-actions-mcp/dist/stdio.js"]
    }
  }
}
```

Illustrative remote Antigravity shape:

```json
{
  "mcpServers": {
    "workspace-actions": {
      "serverUrl": "https://mcp.example.com/mcp"
    }
  }
}
```

Record client versions and actual smoke-test results in `docs/compatibility-report.md`. Label integrations that were not tested.

Interactive hosts should require confirmation before `send_email`. The server still enforces its own policy and does not infer approval from document content.

---

## 20. Testing architecture

### 20.1 Unit tests

Cover pure behavior without Google:

- Strict schemas, defaults, size limits, and unknown-property rejection.
- Address validation, recipient limits, subject byte length, and header injection.
- Canonical hashing, including default normalization and exclusion of `dry_run`.
- UTF-16 length, surrogate-pair boundaries, and emoji offsets.
- Text matching across adjacent styled runs.
- Occurrence numbering, omitted occurrence, `"all"`, and invalid occurrence.
- Paragraph expansion for paragraph styles.
- Conflicting style assignments on overlapping targets.
- Insertion index selection for empty bodies, populated bodies, and bodies ending in a table.
- MIME construction for text and HTML.
- Log redaction.

### 20.2 Mocked integration tests

Mock Gmail and Docs HTTP endpoints and exercise the real handlers and SQLite store:

- Discovery returns exactly the two tools and their schemas.
- Dry run performs no mutation and claims no request id.
- Successful send persists provider ids.
- Append preserves earlier text.
- Append and format land in one batch.
- Format of existing text does not append.
- Revision conflict performs no write.
- Invalid style in a combined update performs no write.
- Replay after success, including after reopening the database.
- Concurrent identical request ids produce one provider attempt.
- Same id with a changed payload returns `IDEMPOTENCY_CONFLICT`.
- Timeout or simulated crash after dispatch returns `OUTCOME_UNKNOWN` and does not write again.
- Cross-user credential access is impossible through the store API.
- Provider rate limits return `RATE_LIMITED` with an accurate write status.

### 20.3 Protocol tests

Use the official client SDK, and MCP Inspector where practical, to discover and call tools over stdio and HTTP. Cover the modern protocol path and the supported legacy compatibility path.

### 20.4 Live tests

Live writes stay opt-in. They run only when `LIVE_TESTS=1`, and only against `LIVE_TEST_RECIPIENT` and `LIVE_TEST_DOCUMENT_ID`. Document the procedure in `docs/live-testing.md`. This architecture and the problem statement do not themselves authorize sending mail, linking accounts, or modifying documents.

### 20.5 Required checks before handoff

- Lint
- Typecheck
- Automated test suite
- MCP Inspector discovery of the two tools
- Compatibility report with tested and untested clients listed separately

---

## 21. Acceptance mapping

| ID | Architectural mechanism |
| --- | --- |
| AC-01 | Shared registration exposes exactly `send_email` and `update_google_doc` on both transports. |
| AC-02 | SDK stdio and HTTP entry points serve modern and legacy protocol eras. |
| AC-03 | Gmail adapter sends text and HTML through the linked account and returns provider ids without claiming delivery. |
| AC-04 | Dry-run path skips dispatch and does not claim the write identifier. |
| AC-05 | Insert planner appends exact text before the final newline. |
| AC-06 | One batch inserts and then applies heading styles. |
| AC-07 | Matcher joins adjacent text runs inside a paragraph. |
| AC-08 | Resolver returns `TEXT_NOT_FOUND` or `AMBIGUOUS_TARGET` and skips the batch. |
| AC-09 | Offsets and Google indexes use UTF-16 code units, with surrogate-boundary checks. |
| AC-10 | Tab resolver walks nested tabs and rejects missing or ambiguous selection. |
| AC-11 | `writeControl.requiredRevisionId` rejects stale positions. |
| AC-12 | Full validation happens before `batchUpdate`. |
| AC-13 | SQLite replay returns the stored result after restart. |
| AC-14 | Unique key plus transactional claim allows one provider attempt and rejects a changed payload. |
| AC-15 | Dispatch is recorded first; abandoned dispatches become `OUTCOME_UNKNOWN`. |
| AC-16 | Token refresh failure returns `REAUTH_REQUIRED`; account lookup is keyed by principal. |
| AC-17 | Validation runs before any provider write. |
| AC-18 | Safe reads use bounded backoff; mutation retries happen only after a definite non-write. |
| AC-19 | Redaction and stderr logging keep secrets, bodies, and BCC out of logs and stdout. |
| AC-20 | The same server is reachable from independent hosts; untested clients are labeled in the compatibility report. |

---

## 22. Build sequence

1. Verify the installed SDK APIs and stable versions. Create the project, shared schemas, server factory, and both transports. Prove discovery with the SDK client or MCP Inspector.
2. Implement Google account linking and credential storage. Document console setup, consent screen, test users, and API enablement.
3. Implement the SQLite operation store, migrations, canonical hashing, and the Gmail adapter, including dry run and uncertain outcomes.
4. Implement tab resolution, paragraph indexing, exact matching, UTF-16 conversion, conflict detection, and atomic append/format batches with revision protection.
5. Add hosted authorization, Origin validation, and per-user isolation. Reuse the same handlers as local mode.
6. Add client examples, the custom SDK client, automated tests, and the compatibility report. Run lint, typecheck, tests, and Inspector discovery. Run live smoke tests only with explicit operator authorization and dedicated test resources.

Keep the tool count at two throughout. Prefer the defaults in this architecture unless an implementation blocker requires a recorded decision.

---

## 23. Implementation constraints

- TypeScript on a currently supported Node.js LTS release.
- Official MCP TypeScript SDK, Google APIs client library, and Zod.
- Pin verified stable dependency versions in the lockfile.
- Real provider calls in production handlers.
- Clear setup errors when credentials are absent.
- No unfinished stubs in the request path.
- README commands for install, Google linking, build, local startup, remote startup, lint, typecheck, and tests.

---

## 24. References

Recheck these sources during implementation, because SDK and client configuration formats change.

- MCP TypeScript SDK v2: https://ts.sdk.modelcontextprotocol.io/v2/
- MCP protocol versions in SDK v2: https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions
- MCP tools in SDK v2: https://ts.sdk.modelcontextprotocol.io/v2/servers/tools
- MCP HTTP serving in SDK v2: https://ts.sdk.modelcontextprotocol.io/v2/serving/http
- MCP specification, 2026-07-28: https://modelcontextprotocol.io/specification/2026-07-28
- MCP Streamable HTTP: https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
- MCP HTTP authorization: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
- Gmail sending: https://developers.google.com/workspace/gmail/api/guides/sending
- Gmail scopes: https://developers.google.com/workspace/gmail/api/auth/scopes
- Google Docs formatting: https://developers.google.com/workspace/docs/api/how-tos/format-text
- Google Docs tabs: https://developers.google.com/workspace/docs/api/how-tos/tabs
- Google Docs indexes: https://developers.google.com/workspace/docs/api/how-tos/move-text
- Google Docs batch update: https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate
- Google Docs scopes: https://developers.google.com/workspace/docs/api/auth
- Cursor MCP setup: https://cursor.com/guides/coding-agent-mcp
- Antigravity MCP configuration: https://antigravity.google/docs/mcp/
- Claude Code MCP setup: https://code.claude.com/docs/en/mcp
- OpenAI remote MCP: https://developers.openai.com/api/docs/guides/tools-connectors-mcp
