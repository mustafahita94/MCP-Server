# Deployment plan — Vercel Hobby (workspace-actions-mcp)

## 1. Decision

Deploy this MCP server to **Vercel Hobby (free)** as a **Next.js** app exposing Streamable HTTP MCP at `/mcp`.

Vercel has **no persistent local disk**. Local SQLite under `DATA_DIR` will not survive. Hosted state (Google links, idempotency records, OAuth pending state) must live in **Turso** (free SQLite-compatible cloud DB).

| Piece | Choice |
| --- | --- |
| Compute | Vercel Hobby / Fluid functions |
| App shape | Next.js App Router routes in `app/` |
| Durable DB | Turso (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`) |
| Auth to `/mcp` | External JWT issuer (`MCP_AUTH_*`) |
| Google linking | Web OAuth client + HTTPS callback on the Vercel URL |

Local laptop use stays on **stdio** + local SQLite (`npm run auth:google`). Vercel is for remote MCP clients.

---

## 2. What gets deployed

| Route | Purpose |
| --- | --- |
| `/mcp` | MCP Streamable HTTP |
| `/healthz`, `/readyz` | Health |
| `/.well-known/oauth-protected-resource` | OAuth resource metadata |
| `/oauth/google/start` | Start Google link (Bearer required when hosted) |
| `/oauth/google/callback` | Google OAuth callback |
| `/account/google/revoke` | Revoke linked Google account |

Entry wiring:

- `app/**/route.ts` → `src/vercel-handler.ts` → `src/http-app.ts`
- On Vercel, `VERCEL=1` is set automatically; `TURSO_DATABASE_URL` is **required**

---

## 3. Prerequisites

### 3.1 Turso (free) — required

1. Create account at [turso.tech](https://turso.tech).
2. Create a database (e.g. `workspace-actions-mcp`).
3. Copy:
   - Database URL → `TURSO_DATABASE_URL` (`libsql://…`)
   - Auth token → `TURSO_AUTH_TOKEN`
4. Schema is applied automatically on first request (`operations`, `google_accounts`, `oauth_pending`).

### 3.2 Google Cloud — Web OAuth client

1. Enable **Gmail API** and **Google Docs API**.
2. Configure OAuth consent screen; add test users while in testing.
3. Create OAuth client type **Web application**.
4. After you know the Vercel URL, set redirect:

   `https://<your-app>.vercel.app/oauth/google/callback`

5. Scopes: `gmail.send`, `documents`, `openid`, `email`.

Do **not** reuse the local Desktop client for production redirect URIs. Desktop remains for local `stdio` only.

### 3.3 MCP JWT issuer

Hosted `/mcp` requires a Bearer JWT. Configure any OIDC-capable issuer (Auth0, Clerk, etc.) with:

| Claim | Value |
| --- | --- |
| `iss` | `MCP_AUTH_ISSUER` |
| `aud` | `MCP_AUTH_AUDIENCE` (usually `MCP_PUBLIC_URL`) |
| `sub` | Stable user id |
| JWKS | `MCP_AUTH_JWKS_URI` |

### 3.4 Encryption key

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Store as `TOKEN_ENCRYPTION_KEY`. Losing it makes stored Google refresh tokens unreadable.

---

## 4. Vercel project setup

1. Import **https://github.com/mustafahita94/MCP-Server** into Vercel.
2. Framework: **Next.js** (set in `vercel.json`).
3. Root directory: repository root (leave blank).
4. Build command: `next build` (set in `vercel.json` — do **not** use `npm run build`; that script is local/`tsc` for Docker/stdio).
5. Install command: `npm install`.
6. Node.js: **22.x** (from `package.json` engines).
7. Hobby plan is fine — no persistent disk needed when Turso is configured.

---

## 5. Environment variables (Vercel → Settings → Environment Variables)

Set for **Production** (and Preview if you test there):

### Required runtime

| Variable | Example |
| --- | --- |
| `NODE_ENV` | `production` |
| `LOG_LEVEL` | `info` |
| `DATA_DIR` | `/tmp` (scratch only; durable state is Turso) |
| `OPERATION_RETENTION_DAYS` | `30` |

### Required hosted auth

| Variable | Example |
| --- | --- |
| `MCP_PUBLIC_URL` | `https://<your-app>.vercel.app/mcp` |
| `MCP_AUTH_ISSUER` | `https://<tenant>.auth0.com/` |
| `MCP_AUTH_JWKS_URI` | `https://<tenant>.auth0.com/.well-known/jwks.json` |
| `MCP_AUTH_AUDIENCE` | same as `MCP_PUBLIC_URL` |
| `TOKEN_ENCRYPTION_KEY` | base64 32-byte key |

### Required Google (Web)

| Variable | Example |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Web client id |
| `GOOGLE_CLIENT_SECRET` | Web client secret |
| `GOOGLE_OAUTH_CLIENT_TYPE` | `web` |
| `GOOGLE_REDIRECT_URI` | `https://<your-app>.vercel.app/oauth/google/callback` |

### Required Turso

| Variable | Example |
| --- | --- |
| `TURSO_DATABASE_URL` | `libsql://….turso.io` |
| `TURSO_AUTH_TOKEN` | Turso token |

### Optional

| Variable | Notes |
| --- | --- |
| `HTTP_ALLOWED_ORIGINS` | Comma-separated browser origins if needed |
| `POLICY_PATH` | Not typically used on Vercel unless you bundle a policy file |

`VERCEL` is injected by the platform — do not set it yourself.

---

## 6. Deploy phases

### Phase 0 — Prep

- [ ] Turso DB + token ready
- [ ] JWT issuer + JWKS ready
- [ ] `TOKEN_ENCRYPTION_KEY` generated
- [ ] Google **Web** OAuth client created
- [ ] `npm test` / `npm run build` pass locally

### Phase 1 — First Vercel deploy

1. Connect the GitHub repo and deploy.
2. Note the production host: `https://<project>.vercel.app`.
3. Update env URLs to that host (`MCP_PUBLIC_URL`, `MCP_AUTH_AUDIENCE`, `GOOGLE_REDIRECT_URI`).
4. Register the Google redirect URI exactly.
5. Redeploy so env changes apply.

### Phase 2 — Verify

```text
GET https://<host>/healthz
GET https://<host>/readyz
GET https://<host>/.well-known/oauth-protected-resource
```

Expect `/mcp` without `Authorization` → **401**.

With a valid Bearer JWT:

1. `tools/list` → `send_email`, `update_google_doc`
2. `GET /oauth/google/start` → Google consent → callback success page
3. `send_email` with `dry_run: true` → `status: preview`

### Phase 3 — Connect clients

**Cursor**

```json
{
  "mcpServers": {
    "workspace-actions": {
      "url": "https://<host>/mcp"
    }
  }
}
```

Complete the client MCP auth against your JWT issuer, then link Google.

**Claude Code**

```bash
claude mcp add --transport http workspace-actions https://<host>/mcp
```

---

## 7. Local vs Vercel

| Mode | Command / URL | Storage | Google client |
| --- | --- | --- | --- |
| Local stdio | `npm run build && npm run auth:google && npm run start:stdio` | SQLite file under `DATA_DIR` | Desktop |
| Local Next preview | `npm run dev:vercel` | Local SQLite unless Turso env set | Desktop or Web |
| Vercel Hobby | `https://<host>/mcp` | **Turso required** | Web |

---

## 8. Operational notes

- **Cold starts:** first request may migrate schema and open Turso; keep health checks simple.
- **maxDuration:** `/mcp` is set to 60s in `vercel.json` (Hobby allows up to 300s if you raise it).
- **OAuth state:** pending Google link state is stored in Turso (`oauth_pending`), not in memory — required for serverless.
- **Secrets:** never commit `.env` / `credentials.json`.
- **Key rotation:** changing `TOKEN_ENCRYPTION_KEY` forces Google re-link.
- **Dockerfile:** still available for container hosts; this plan targets Vercel Hobby only.

---

## 9. Security checklist

- [ ] Turso token + Google secret + encryption key only in Vercel env
- [ ] Web Google client + exact HTTPS redirect
- [ ] JWT audience locked to `MCP_PUBLIC_URL`
- [ ] Prefer `dry_run` before live sends
- [ ] Deployment Protection on Preview if the JWT issuer is shared

---

## 10. Copy/paste execution checklist

**Prep**

- [ ] Turso URL + token
- [ ] Auth issuer + JWKS
- [ ] Encryption key
- [ ] Google Web client

**Vercel**

- [ ] Import GitHub repo
- [ ] Set all env vars (Section 5)
- [ ] Deploy
- [ ] Lock public URLs + Google redirect
- [ ] Redeploy

**Verify**

- [ ] Health / ready
- [ ] Resource metadata
- [ ] 401 without token
- [ ] Tools list with token
- [ ] Google link
- [ ] Email dry-run

**Clients**

- [ ] Cursor / Claude pointed at `https://<host>/mcp`

---

## 11. First milestone

**MVP on Vercel Hobby:** production URL live, Turso connected, JWT auth rejecting anonymous `/mcp`, one test user Google-linked, `send_email` dry-run succeeds from a remote MCP client.
