# Google Cloud setup

1. Create a Google Cloud project.
2. Enable **Gmail API** and **Google Docs API**.
3. Configure the OAuth consent screen.
   - Add test users while the app is in testing.
   - Request scopes:
     - `https://www.googleapis.com/auth/gmail.send`
     - `https://www.googleapis.com/auth/documents`
     - `openid`
     - `email`
4. Create an OAuth client:
   - Local linking: **Desktop** client, redirect `http://127.0.0.1:8765/oauth/google/callback`
   - Hosted linking: **Web** client, exact HTTPS redirect for `/oauth/google/callback`
5. Copy the client id and secret into `.env`.
6. Run `npm run auth:google` locally, or open `/oauth/google/start` when hosted.

## Scope notes

- `gmail.send` can send mail but cannot read the mailbox.
- `documents` can see and edit Docs the connected account can access. Explain this during setup.
- Version 1 does not use `drive.file`. Editing an arbitrary document id requires the broader documents scope or an explicit file picker flow.

## Revocation

- Local: `POST /account/google/revoke` against a local HTTP listener, or delete the linked row and credential file under `DATA_DIR`.
- Hosted: authenticated `POST /account/google/revoke`.
- Users can also revoke access in their Google Account security settings.
