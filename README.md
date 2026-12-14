# workspace-actions-mcp

Model Context Protocol (MCP) server that exposes exactly two business tools:

- `send_email` — send one email through the connected user's Gmail account
- `update_google_doc` — append and/or format text in an existing Google Doc

The server does not call an LLM and does not require OpenAI, Anthropic, or Gemini API keys. Host applications with an MCP client discover and invoke the tools.

## Requirements

- Node.js 22.x (uses built-in `node:sqlite` locally; Turso on Vercel)
- Google Cloud OAuth client with Gmail API and Google Docs API enabled

Pinned packages (see lockfile for exact versions):

- `@modelcontextprotocol/server` / `@modelcontextprotocol/client` 2.5.x
- `@modelcontextprotocol/node` 2.1.x
- `zod` 4.6.x
- Protocol support: `2026-07-28` plus SDK-supported `2025-11-25` compatibility path

## Quick start (local stdio)

```bash
cp .env.example .env
# set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
npm install
npm run build
npm run auth:google
```

## Hosted deploy (Vercel Hobby)

See [`deployment-plan.md`](deployment-plan.md). Hosted mode needs:

- Vercel project (Next.js app in this repo)
- Turso database (`TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`) — required on Vercel
- `MCP_API_KEY` (private Bearer secret for your agents) and Google **Web** OAuth client
- `TOKEN_ENCRYPTION_KEY`
- Optional: OIDC JWT (`MCP_AUTH_*`) instead of / in addition to the API key

Add to your MCP host using an absolute path, for example Cursor:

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

More client examples live under `examples/`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run typecheck` | Typecheck without emit |
| `npm run lint` | ESLint |
| `npm test` | Unit and mocked integration tests |
| `npm run auth:google` | Link a Google account via loopback OAuth |
| `npm run migrate` | Apply SQLite migrations |
| `npm run start:stdio` | Start MCP over stdio |
| `npm run start:http` | Start Streamable HTTP on `/mcp` |
| `npm run dev:vercel` | Next.js local server (Vercel-shaped routes) |
| `npm run build:next` | Build the Next.js app for Vercel |

## Configuration

See `.env.example`. Important variables:

- `DATA_DIR` — SQLite DB and encrypted credential files
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI`
- Hosted mode: `MCP_PUBLIC_URL`, `MCP_API_KEY`, `TOKEN_ENCRYPTION_KEY` (optional `MCP_AUTH_*` JWT)
- Optional `POLICY_PATH` for recipient/document allowlists

Deduplication window: completed write records are retained for at least `OPERATION_RETENTION_DAYS` (minimum 30).

## Security notes

- MCP access tokens are never forwarded to Google.
- Tool arguments cannot select another user's Google credentials.
- Logs omit credentials, full bodies, and BCC addresses.
- `stdio` keeps protocol traffic on stdout and logs on stderr.
- Local HTTP development binds to loopback and validates Host/Origin.

## Architecture

See `architecture.md` and `Problem Statment` for the full specification. Setup details: `docs/google-setup.md`. Compatibility status: `docs/compatibility-report.md`.
