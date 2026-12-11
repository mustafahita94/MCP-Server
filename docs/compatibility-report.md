# Compatibility report

Prepared with the initial implementation of `workspace-actions-mcp`.

## Runtime

| Component | Version / note |
| --- | --- |
| Node.js | v26.13.1 during implementation (also targets Node 20.19+ / 22 LTS) |
| `@modelcontextprotocol/server` | 2.5.x |
| `@modelcontextprotocol/client` | 2.5.x |
| `@modelcontextprotocol/node` | 2.1.x |
| `zod` | 4.6.x (`zod/v4` Standard Schema + JSON Schema) |
| Protocol eras | Modern `2026-07-28` via SDK entry points; legacy compatibility via SDK defaults |
| Storage | Built-in `node:sqlite` (`DatabaseSync`) — chosen instead of `better-sqlite3` to avoid native Windows build tooling |

## Automated coverage

| Area | Status |
| --- | --- |
| Tool discovery over in-memory transport | Pass |
| Schema validation | Pass |
| Operation store claim/replay/conflict/unknown recovery | Pass |
| UTF-16 / text matching / style conflicts | Pass |
| `send_email` without linked Google account | Pass (`AUTH_REQUIRED`) |
| Live Gmail / Docs writes | Not run by default; see `docs/live-testing.md` |

## Client integrations

| Client | Example shipped | Smoke-tested in this checkout |
| --- | --- | --- |
| Cursor | `examples/cursor/` | Not tested against a live Cursor host in this implementation pass |
| Google Antigravity | `examples/antigravity/` | Not tested |
| Claude Code | `examples/claude-code/` | Not tested |
| Claude Desktop | `examples/claude-desktop/` | Not tested |
| OpenAI Responses API | `examples/openai/` | Not tested |
| Custom agent SDK client | `examples/custom-agent/client.ts` | Example provided; run after `npm run build` |

Label any later successful smoke tests here with client version and date.
