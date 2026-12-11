# Deployment plan — Render (workspace-actions-mcp)

## 1. Decision

Deploy this MCP server to **Render** as a single Docker **Web Service** with a **persistent disk** at `/data`.

| Why Render | Why not Vercel |
| --- | --- |
| Long-running `node dist/http.js` | Serverless / ephemeral FS |
| SQLite needs durable disk (`VOLUME ["/data"]`) | No persistent local SQLite |
| Existing `Dockerfile` matches Render | Would require store rewrite (Postgres+) |
| Google OAuth link + MCP HTTP stay online | Cold starts / timeouts fight OAuth + MCP |

**Scale rule:** keep **one** Render instance while SQLite is the store. Do not enable autoscaling or multiple instances until the operation store is moved to a shared DB.

---

## 2. What gets deployed

| Piece | Detail |
| --- | --- |
| Entrypoint | `node dist/http.js` (from `Dockerfile`) |
| Protocol | Streamable HTTP MCP at `/mcp` |
| Health | `GET /healthz`, `GET /readyz` |
| Google linking | `GET /oauth/google/start`, `GET /oauth/google/callback` |
| Revoke | `POST /account/google/revoke` |
| Metadata | `GET /.well-known/oauth-protected-resource` |
| Data | SQLite + encrypted tokens under `DATA_DIR=/data` |

Hosted mode is activated when any of `MCP_PUBLIC_URL`, `MCP_AUTH_ISSUER`, or `MCP_AUTH_JWKS_URI` is set. All of the following then become **required**:

- `MCP_PUBLIC_URL`
- `MCP_AUTH_ISSUER`
- `MCP_AUTH_JWKS_URI`
- `TOKEN_ENCRYPTION_KEY`

The server is an **OAuth 2.1 resource server**: clients send a Bearer JWT; Google tokens stay server-side after linking.

---

## 3. Prerequisites

### 3.1 Repository

- Code builds via `Dockerfile` (`npm ci` → `npm run build` → `node dist/http.js`).
- Secrets never committed (`.env`, `credentials.json` stay local / gitignored).
- Prefer deploying from `main` (or a release tag) after `npm test` passes locally.

### 3.2 Google Cloud

1. Same project used for local testing (or a dedicated prod project).
2. APIs enabled: **Gmail API**, **Google Docs API**.
3. OAuth consent screen configured; add production users / publish when ready.
4. Create a **Web** OAuth client (hosted uses `GOOGLE_OAUTH_CLIENT_TYPE=web`).
5. Authorized redirect URI (exact match):

   `https://<RENDER_SERVICE_HOST>/oauth/google/callback`

6. Scopes (consent):

   - `https://www.googleapis.com/auth/gmail.send`
   - `https://www.googleapis.com/auth/documents`
   - `openid`
   - `email`

Local Desktop client credentials stay for laptop `stdio` only. Hosted Render uses the **Web** client id/secret.

### 3.3 MCP authorization server (JWT issuer)

Hosted `/mcp` rejects unauthenticated calls. You need an external OIDC/OAuth issuer that can mint access tokens with:

| Claim | Expected value |
| --- | --- |
| `iss` | Same as `MCP_AUTH_ISSUER` |
| `aud` | Same as `MCP_AUTH_AUDIENCE` (default = `MCP_PUBLIC_URL`) |
| `sub` | Stable end-user id (becomes the hosted principal) |
| `exp` | Valid not-expired |
| Optional `scope` / `scp` | Prefer `workspace.email.send` and `workspace.docs.update` |

Examples of issuers: Auth0, Clerk, WorkOS, Keycloak, or any standards-compliant AS your MCP clients can complete.

Also publish / configure JWKS so `MCP_AUTH_JWKS_URI` resolves (for Auth0: `https://<tenant>/.well-known/jwks.json`).

Protected-resource metadata will advertise:

- Resource: `MCP_PUBLIC_URL` (e.g. `https://workspace-actions-mcp.onrender.com/mcp`)
- Authorization servers: `[MCP_AUTH_ISSUER]`

---

## 4. Render service design

### 4.1 Service type

| Setting | Value |
| --- | --- |
| Type | Web Service |
| Runtime | Docker |
| Region | Choose closest to users (pin it; disk is regional) |
| Branch | `main` |
| Dockerfile path | `./Dockerfile` |
| Instance count | **1** |
| Plan | At least a plan that supports **persistent disks** |

### 4.2 Persistent disk

| Setting | Value |
| --- | --- |
| Mount path | `/data` |
| Size | Start 1 GB (SQLite + credential ciphertext; grow if needed) |

Without this disk, redeploys wipe operation history and Google link state.

### 4.3 Networking

| Setting | Value |
| --- | --- |
| Port | `3000` (`HTTP_PORT`, exposed in Dockerfile) |
| Health check path | `/healthz` |
| TLS | Render-managed HTTPS |

Optional: attach a custom domain later and update `MCP_PUBLIC_URL` + Google redirect + auth audience to match.

### 4.4 Process model

- Do **not** run multiple instances.
- Do **not** use a Background Worker for MCP; clients need the HTTP Web Service.
- Auto-deploy on push to `main` is fine once env and auth are stable.

---

## 5. Environment variables

Set these in the Render dashboard (Environment). Mark secrets as secret values.

### 5.1 Required — runtime

| Variable | Example / notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `LOG_LEVEL` | `info` |
| `DATA_DIR` | `/data` |
| `HTTP_HOST` | `0.0.0.0` |
| `HTTP_PORT` | `3000` |
| `OPERATION_RETENTION_DAYS` | `30` (minimum 30) |

### 5.2 Required — hosted MCP auth

| Variable | Example / notes |
| --- | --- |
| `MCP_PUBLIC_URL` | `https://<service>.onrender.com/mcp` |
| `MCP_AUTH_ISSUER` | `https://<your-auth-tenant>` |
| `MCP_AUTH_JWKS_URI` | `https://<your-auth-tenant>/.well-known/jwks.json` |
| `MCP_AUTH_AUDIENCE` | Usually same as `MCP_PUBLIC_URL` |
| `TOKEN_ENCRYPTION_KEY` | Base64 of **exactly 32 random bytes** |

Generate encryption key locally (do not reuse across envs):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Losing `TOKEN_ENCRYPTION_KEY` makes stored Google refresh tokens unreadable — users must re-link.

### 5.3 Required — Google OAuth (Web)

| Variable | Notes |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Web client id |
| `GOOGLE_CLIENT_SECRET` | Web client secret |
| `GOOGLE_REDIRECT_URI` | `https://<service>.onrender.com/oauth/google/callback` |
| `GOOGLE_OAUTH_CLIENT_TYPE` | `web` |

### 5.4 Optional

| Variable | Notes |
| --- | --- |
| `HTTP_ALLOWED_ORIGINS` | Comma-separated browser origins if browser clients call the service |
| `POLICY_PATH` | Path to invocation policy JSON (recipient/doc allowlists) if used |

---

## 6. Deployment phases

### Phase 0 — Prep (local)

1. Confirm `npm test` and `npm run build` pass.
2. Choose / create JWT issuer; note issuer URL + JWKS URL + intended audience.
3. Create Google **Web** OAuth client (redirect can be filled after Render URL exists).
4. Generate `TOKEN_ENCRYPTION_KEY`.
5. Push deployable commit to the branch Render will track.

### Phase 1 — Create Render service

1. New **Web Service** → connect repo → Docker.
2. Add persistent disk mounted at `/data`.
3. Set health check `/healthz`.
4. Set all env vars **except** you may temporarily use the provisional `*.onrender.com` host for URL-shaped vars.
5. Deploy once; note the public host, e.g. `https://workspace-actions-mcp.onrender.com`.

### Phase 2 — Lock public URLs

1. Set / update:
   - `MCP_PUBLIC_URL=https://<host>/mcp`
   - `GOOGLE_REDIRECT_URI=https://<host>/oauth/google/callback`
   - `MCP_AUTH_AUDIENCE` (if not defaulting correctly)
2. In Google Cloud, add the exact redirect URI on the Web client.
3. In the auth provider, register the API / resource audience as `MCP_PUBLIC_URL` (and whatever redirect/callback the MCP *client* needs — separate from Google linking).
4. Redeploy or restart so env takes effect.

### Phase 3 — Smoke verification

| Step | Expect |
| --- | --- |
| `GET https://<host>/healthz` | `{ "status": "ok" }` |
| `GET https://<host>/readyz` | `{ "status": "ready" }` |
| `GET https://<host>/.well-known/oauth-protected-resource` | JSON with `resource` + `authorization_servers` |
| `POST/GET https://<host>/mcp` without `Authorization` | `401` + `WWW-Authenticate` |
| Call `/mcp` with valid Bearer JWT | MCP session / tools available |
| `tools/list` | `send_email`, `update_google_doc` |
| Authenticated `GET /oauth/google/start` | Redirect to Google consent |
| Complete callback | Linked account for that JWT `sub` |
| `send_email` with `dry_run: true` | `status: preview` |
| Optional live send to a **test** inbox | `status: success` |

### Phase 4 — Connect clients

**Cursor (hosted URL shape):**

```json
{
  "mcpServers": {
    "workspace-actions": {
      "url": "https://<host>/mcp"
    }
  }
}
```

Complete the client’s MCP OAuth / bearer flow against your configured issuer. Then link Google via `/oauth/google/start` with that same access token. Do **not** put Google refresh tokens in the client config.

**Claude Code:**

```bash
claude mcp add --transport http workspace-actions https://<host>/mcp
```

Then finish Claude’s MCP auth flow and Google linking as above.

### Phase 5 — Production hardening

1. Restrict OAuth consent / test users → production publishing when ready.
2. Add `HTTP_ALLOWED_ORIGINS` if browser-based callers exist.
3. Consider custom domain; update Google redirect + `MCP_PUBLIC_URL` + audience together.
4. Turn on Render deploy notifications / log drains.
5. Document who can rotate `TOKEN_ENCRYPTION_KEY` (rotation = re-link all users unless you build a re-encrypt path).
6. Keep local `stdio` for developer laptops; Render for shared / remote hosts.

---

## 7. Operational runbook (short)

### Logs

- Application logs go to Render log stream (structured JSON on stderr).
- Logs must not contain secrets, full email bodies, or BCC addresses (already redacted in-app).

### Linking / revoke

- Link: authenticated `GET /oauth/google/start` → Google → `/oauth/google/callback`.
- Revoke: authenticated `POST /account/google/revoke`, or user removes access in Google Account settings.

### Backups

- Snapshot or copy the Render disk (`/data`) on a schedule if operation history / links matter.
- Especially protect `/data/workspace-actions.db` and hosted token ciphertext.

### Redeploy

- Safe: new image with same disk + same `TOKEN_ENCRYPTION_KEY`.
- Unsafe: new disk or new encryption key without migration → users appear unlinked / undecryptable.

### Incidents

| Symptom | Likely cause |
| --- | --- |
| Boot error about hosted env | Missing `MCP_*` or `TOKEN_ENCRYPTION_KEY` |
| Persistent `401` on `/mcp` | Bad issuer/audience/JWKS or expired token |
| `AUTH_REQUIRED` / `REAUTH_REQUIRED` on tools | Google not linked or refresh invalid |
| Empty history after deploy | Disk not mounted or wrong `DATA_DIR` |
| Redirect mismatch | Google Web client URI ≠ `GOOGLE_REDIRECT_URI` |

---

## 8. Security checklist

- [ ] Secrets only in Render env (not git, not image layers)
- [ ] Web Google client + HTTPS redirect only
- [ ] JWT audience locked to this MCP resource URL
- [ ] Single instance while on SQLite
- [ ] Persistent disk at `/data`
- [ ] Strong unique `TOKEN_ENCRYPTION_KEY` per environment
- [ ] Consent screen scopes minimized (`gmail.send`, `documents`, `openid`, `email`)
- [ ] Live sends only to intended recipients; prefer `dry_run` first
- [ ] Optional `POLICY_PATH` allowlists for tighter prod control

---

## 9. Out of scope / later

| Item | When |
| --- | --- |
| Multi-instance / autoscaling | After replacing SQLite with a shared transactional store |
| Vercel | Not for this MCP process |
| Baking Desktop `credentials.json` into Render | Never — use Web client env vars |
| Using local `DATA_DIR=./data` tokens on Render | Different principal model; re-link in hosted mode |

---

## 10. Execution checklist (copy/paste)

**Prep**

- [ ] Auth issuer + JWKS ready
- [ ] Google Web OAuth client created
- [ ] `TOKEN_ENCRYPTION_KEY` generated
- [ ] Repo builds; tests green

**Render**

- [ ] Web Service + Docker
- [ ] Disk `/data`
- [ ] Health `/healthz`
- [ ] Env vars set (Section 5)
- [ ] First deploy succeeds

**Wire-up**

- [ ] `MCP_PUBLIC_URL` / redirect / audience match public host
- [ ] Google redirect URI registered
- [ ] Auth audience registered

**Verify**

- [ ] Health + ready
- [ ] Resource metadata
- [ ] `401` without token
- [ ] Tools list with token
- [ ] Google link
- [ ] Email dry-run (and optional live test)

**Clients**

- [ ] Cursor / Claude / other host pointed at `https://<host>/mcp`
- [ ] Operators documented for link + revoke

---

## 11. Suggested first milestone

**MVP on Render:** one instance, onrender.com hostname, Auth0 (or equivalent) JWT, Google Web OAuth, health checks green, one test user linked, `send_email` dry-run success from a remote MCP client.

After that MVP is stable, add custom domain and tighten consent / policy allowlists.
