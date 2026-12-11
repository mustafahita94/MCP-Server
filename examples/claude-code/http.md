# Claude Code — remote HTTP

```bash
claude mcp add --transport http workspace-actions https://mcp.example.com/mcp
```

Complete the hosted MCP authorization flow required by your Claude Code version, then link Google through `GET /oauth/google/start` with a valid MCP access token.

Do not put Google OAuth tokens in the Claude MCP configuration. The MCP bearer token and Google refresh token are separate.
