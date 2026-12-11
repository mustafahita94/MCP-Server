# Claude Code — local stdio

```bash
claude mcp add workspace-actions -- node /absolute/path/workspace-actions-mcp/dist/stdio.js
```

Complete Google linking first:

```bash
cd /absolute/path/workspace-actions-mcp
cp .env.example .env
# fill GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
npm run build
npm run auth:google
```

Authentication for stdio is process ownership. Claude Code launches the server as a child process. Google credentials are linked separately via `npm run auth:google`.
