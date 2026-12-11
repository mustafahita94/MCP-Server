# Live testing guide

Live writes are opt-in and use dedicated resources only.

```bash
export LIVE_TESTS=1
export LIVE_TEST_RECIPIENT=you@example.com
export LIVE_TEST_DOCUMENT_ID=your-disposable-doc-id
npm run auth:google
npm run build
# then run an authorized live smoke script or MCP Inspector against stdio
```

Rules:

- Never use production mailboxes or shared documents.
- Confirm every live send recipient explicitly.
- Prefer dry-run first.
- This repository does not authorize live writes by itself.
