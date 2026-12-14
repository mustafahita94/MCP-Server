# Deployment plan — Vercel Hobby (workspace-actions-mcp)

## 1. Decision

Deploy this MCP server to **Vercel Hobby (free)** as a **Next.js** app exposing Streamable HTTP MCP at `/mcp`.

This deployment is for **your private agents**, not public multi-user access. Auth is a shared secret: **`MCP_API_KEY`**.

Vercel has **no persistent local disk**. Local SQLite under `DATA_DIR` will not survive. Hosted state (Google links, idempotency records, OAuth pending state) must live in **Turso** (free SQLite-compatible cloud DB).

| Piece | Choice |
| --- | --- |
| Compute | Vercel Hobby / Fluid functions |
| App shape | Next.js App Router routes in `app/` |
| Durable DB | Turso (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`) |
| Auth to `/mcp` | **`MCP_API_KEY`** as `Authorization: Bearer …` |
| Google linking | Web OAuth client + HTTPS callback on the Vercel URL |

| Mode | When to use |
| --- | --- |
| Local **stdio** | Day-to-day on your laptop — **no** `MCP_API_KEY` required |
| **Vercel** `/mcp` | Remote agents (Cursor/Claude over HTTPS) — **`MCP_API_KEY` required** |

Optional later: OIDC JWT (`MCP_AUTH_*`) for multi-user. Not needed for private agents.

---

## 2. What gets deployed

| Route | Purpose |
| --- | --- |
| `/mcp` | MCP Streamable HTTP (Bearer required) |
| `/healthz`, `/readyz` | Health (public) |
| `/.well-known/oauth-protected-resource` | OAuth resource metadata |
| `/oauth/google/start` | Start Google link (**Bearer required**) |
| `/oauth/google/callback` | Google OAuth callback (public; uses one-time state in Turso) |
| `/account/google/revoke` | Revoke linked Google account (**Bearer required**) |

Entry wiring:

- `app/**/route.ts` → `src/vercel-handler.ts` → `src/http-app.ts`
- On Vercel, `VERCEL=1` is set automatically; `TURSO_DATABASE_URL` is **required**
- Build: `next build` via `vercel.json` (do **not** use `npm run build` on Vercel — that is local `tsc` for Docker/stdio)

---

## 3. Prerequisites

### 3.1 Turso (free) — required on Vercel

1. Create account at [turso.tech](https://turso.tech).
2. Create a database (e.g. `workspace-actions-mcp`).
3. Copy:
   - Database URL → `TURSO_DATABASE_URL` (`libsql://…`)
   - Auth token → `TURSO_AUTH_TOKEN`
4. Schema is applied automatically on first request (`operations`, `google_accounts`, `oauth_pending`).

### 3.2 Google Cloud — Web OAuth client

1. Enable **Gmail API** and **Google Docs API**.
2. Configure OAuth consent screen; add yourself as a test user while in testing.
3. Create OAuth client type **Web application** (separate from local Desktop).
4. After you know the Vercel URL, set redirect:

   `https://<your-app>.vercel.app/oauth/google/callback`

5. Scopes: `gmail.send`, `documents`, `openid`, `email`.

Do **not** reuse the local Desktop client for production redirect URIs.

### 3.3 `MCP_API_KEY` (private agents)

Generate once:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Rules:

- Min **16** characters (use the 32-byte generator above).
- Put the **same** value in:
  1. Local `.env` as `MCP_API_KEY=…` (optional for stdio; useful as your copy of the secret)
  2. **Vercel → Settings → Environment Variables** as `MCP_API_KEY`
  3. Cursor MCP config `headers.Authorization` as `Bearer <same key>`
- Never commit `.env` (it is gitignored). Vercel does **not** read your laptop `.env` — you must paste the key into the Vercel dashboard.

Clients call:

`Authorization: Bearer <MCP_API_KEY>`

### 3.4 Encryption key

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Store as `TOKEN_ENCRYPTION_KEY` on Vercel. Losing it makes stored Google refresh tokens unreadable (re-link Google).

---

## 4. Vercel project setup

1. Import **https://github.com/mustafahita94/MCP-Server** into Vercel.
2. Framework: **Next.js** (set in `vercel.json`).
3. Root directory: repository root (leave blank).
4. Build command: `next build` (set in `vercel.json`).
5. Install command: `npm install`.
6. Node.js: **22.x** (from `package.json` `engines`).
7. Hobby plan is fine — no persistent disk when Turso is configured.

---

## 5. Environment variables (Vercel → Settings → Environment Variables)

Set for **Production** (and Preview if you test there). Redeploy after changes.

### Required runtime

| Variable | Example |
| --- | --- |
| `NODE_ENV` | `production` |
| `LOG_LEVEL` | `info` |
| `DATA_DIR` | `/tmp` (scratch only; durable state is Turso) |
| `OPERATION_RETENTION_DAYS` | `30` |

### Required private auth

| Variable | Example |
| --- | --- |
| `MCP_PUBLIC_URL` | `https://<your-app>.vercel.app/mcp` |
| `MCP_API_KEY` | same secret as in your `.env` / Cursor header |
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

### Optional (multi-user JWT — skip for private agents)

| Variable | Notes |
| --- | --- |
| `MCP_AUTH_ISSUER` | OIDC issuer URL |
| `MCP_AUTH_JWKS_URI` | JWKS URL |
| `MCP_AUTH_AUDIENCE` | usually same as `MCP_PUBLIC_URL` |
| `HTTP_ALLOWED_ORIGINS` | browser origins if needed |
| `POLICY_PATH` | rarely used on Vercel |

`VERCEL` is injected by the platform — do not set it yourself.

Hosted mode requires **`MCP_API_KEY` and/or** the JWT pair. For this project, use **`MCP_API_KEY` only**.

---

## 6. Deploy phases

### Phase 0 — Prep

- [ ] Turso DB + token ready
- [ ] `MCP_API_KEY` generated and saved in local `.env` (your copy)
- [ ] `TOKEN_ENCRYPTION_KEY` generated
- [ ] Google **Web** OAuth client created
- [ ] Latest code on GitHub `main` (includes API-key auth)
- [ ] `npm test` / `npm run build` pass locally

### Phase 1 — First Vercel deploy

1. Connect the GitHub repo and set env vars (Section 5), including `MCP_API_KEY`.
2. Deploy.
3. Note the production host: `https://<project>.vercel.app`.
4. Update URL env vars to that host (`MCP_PUBLIC_URL`, `GOOGLE_REDIRECT_URI`).
5. Register the Google redirect URI exactly in Google Cloud.
6. Redeploy so URL env changes apply.

### Phase 2 — Verify

```text
GET https://<host>/healthz
GET https://<host>/readyz
GET https://<host>/.well-known/oauth-protected-resource
```

Expect `/mcp` without `Authorization` → **401**.

With `Authorization: Bearer <MCP_API_KEY>`:

1. `tools/list` → `send_email`, `update_google_doc`
2. `GET /oauth/google/start` (same Bearer) → Google consent → callback success page
3. `send_email` with `dry_run: true` → `status: preview`

### Phase 3 — Connect Cursor

Config file (project `.cursor/mcp.json` or global Cursor MCP settings):

```json
{
  "mcpServers": {
    "workspace-actions": {
      "url": "https://<host>/mcp",
      "headers": {
        "Authorization": "Bearer <MCP_API_KEY>"
      }
    }
  }
}
```

Use the **same** key as Vercel / `.env`. Reload MCP in Cursor after saving.

Then link Google once (browser) with the same Bearer header on `/oauth/google/start`.

**Claude Code** (if used):

```bash
claude mcp add --transport http workspace-actions https://<host>/mcp \
  --header "Authorization: Bearer <MCP_API_KEY>"
```

---

## 7. Local vs Vercel

| Mode | How | Auth | Storage | Google client |
| --- | --- | --- | --- | --- |
| Local stdio | `npm run build && npm run auth:google && npm run start:stdio` | None (local process) | SQLite under `DATA_DIR` | Desktop |
| Local `.env` | Keep `MCP_API_KEY=…` as your secret copy | Not used by stdio | — | — |
| Local Next preview | `npm run dev:vercel` + hosted env | Bearer if hosted env set | SQLite or Turso | Desktop or Web |
| Vercel Hobby | `https://<host>/mcp` | **`MCP_API_KEY` required** | **Turso required** | Web |

---

## 8. Operational notes

- **Cold starts:** first request may migrate schema and open Turso; keep health checks simple.
- **maxDuration:** `/mcp` is 60s in `vercel.json` (Hobby allows up to 300s if raised).
- **OAuth state:** pending Google link state is in Turso (`oauth_pending`), not memory.
- **Secrets:** never commit `.env` / `credentials.json`. Paste secrets into Vercel manually.
- **Key rotation:**
  - Change `MCP_API_KEY` → update Vercel + Cursor header; old clients get 401.
  - Change `TOKEN_ENCRYPTION_KEY` → Google must be re-linked.
- **Dockerfile:** still available for containers; this plan targets Vercel Hobby only.

---

## 9. Security checklist

- [ ] `MCP_API_KEY` set on Vercel (not only in local `.env`)
- [ ] Cursor sends `Authorization: Bearer <MCP_API_KEY>`
- [ ] Anonymous `/mcp` returns **401**
- [ ] Turso token + Google secret + encryption key only in Vercel env (and local `.env`)
- [ ] Web Google client + exact HTTPS redirect
- [ ] Prefer `dry_run` before live sends
- [ ] Deployment Protection on Preview if the URL is guessable

---

## 10. Copy/paste execution checklist

**Prep**

- [ ] Turso URL + token
- [ ] Generate `MCP_API_KEY` → local `.env` + Vercel
- [ ] Generate `TOKEN_ENCRYPTION_KEY` → Vercel
- [ ] Google Web client

**Vercel**

- [ ] Import GitHub repo
- [ ] Set all env vars (Section 5)
- [ ] Deploy
- [ ] Lock `MCP_PUBLIC_URL` + `GOOGLE_REDIRECT_URI`
- [ ] Redeploy

**Verify**

- [ ] `/healthz` / `/readyz`
- [ ] 401 without Bearer
- [ ] Tools list with `MCP_API_KEY`
- [ ] Google link with Bearer
- [ ] Email dry-run

**Clients**

- [ ] Cursor MCP JSON with `url` + `headers.Authorization`
- [ ] Same key as Vercel

---

## 11. First milestone

**MVP on Vercel Hobby:** production URL live, Turso connected, `MCP_API_KEY` rejecting anonymous `/mcp`, Google linked for the API-key owner, Cursor connected with Bearer header, `send_email` dry-run succeeds from your agent.
