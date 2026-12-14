# Claude Code — remote HTTP (private API key)

Generate a key once:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Set the same value as `MCP_API_KEY` on Vercel, then register the server with that Bearer token (exact Claude Code flag may vary by version):

```bash
claude mcp add --transport http workspace-actions https://your-app.vercel.app/mcp \
  --header "Authorization: Bearer YOUR_MCP_API_KEY"
```

Link Google once via `GET /oauth/google/start` with the same `Authorization: Bearer …` header.

Do not put Google OAuth tokens in the Claude MCP configuration. The MCP API key and Google refresh token are separate.
