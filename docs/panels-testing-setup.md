# Panels Testing Setup Guide

Complete step-by-step guide to enable Google/Microsoft mail and calendar panels for testing in preview, staging, and local development.

---

## Overview

Panels require **separate OAuth credentials** from sign-in:
- **Sign-in**: `GOOGLE_CLIENT_ID` (scopes: `openid email profile`)
- **Panels**: `GOOGLE_PANELS_CLIENT_ID` (scopes: `gmail.readonly`, `calendar.readonly`)

---

## 1. Google Cloud Console Setup

### 1.1 Create Panels OAuth Client

1. Go to **Google Cloud Console → APIs & Services → Credentials**
2. Click **Create Credentials → OAuth client ID**
3. **Application type**: Web application
4. **Name**: "Desk Panels [Environment]" (e.g., "Desk Panels Preview")
5. **Authorized JavaScript origins**:
   ```
   https://ros-desk-staging.fly.dev
   https://ros-desk-production.fly.dev
   https://ros-desk-pr-<PR_NUMBER>.fly.dev
   http://localhost:5173
   ```
6. **Authorized redirect URIs** (note: `/connections/`, not `/auth/`):
   ```
   https://ros-desk-staging.fly.dev/connections/google/callback
   https://ros-desk-production.fly.dev/connections/google/callback
   https://ros-desk-pr-<PR_NUMBER>.fly.dev/connections/google/callback
   http://localhost:5173/connections/google/callback
   ```
7. Click **Create** → copy **Client ID** and **Client Secret**

### 1.2 Enable Required APIs

**APIs & Services → Library** → Enable:
- **Gmail API** (`gmail.googleapis.com`)
- **Google Calendar API** (`calendar-json.googleapis.com`)

### 1.3 Configure OAuth Consent Screen

**APIs & Services → OAuth consent screen**:

| Field | Value |
|-------|-------|
| **User Type** | External |
| **App name** | "Desk" (or your chosen name) |
| **User support email** | Your email |
| **Homepage** | `https://ros-desk-staging.fly.dev/` |
| **Privacy policy** | `https://ros-desk-staging.fly.dev/privacy` |
| **Authorized domains** | `ros-desk-staging.fly.dev` (`fly.dev` is a shared domain and can't be verified) |

**Scopes** (`gmail.readonly` only while you test Google mail; it stays behind `panels.google_mail` until the CASA assessment, ADR-0004):
```
openid
email
profile
https://www.googleapis.com/auth/gmail.readonly
https://www.googleapis.com/auth/calendar.readonly
```

**Letting testers in**: publish the staging project instead of listing test users; see "Let testers in without listing their emails" in `docs/runbooks/google-microsoft-panels.md`. While the project is still in "Testing" mode, only addresses under Test users can connect (max 100), and each connection expires after seven days.

---

## 2. GitHub Repository Secrets

Add these secrets in **Settings → Secrets and variables → Actions → Repository secrets**:

### Preview (per-PR deployments)
```
PREVIEW_GOOGLE_PANELS_CLIENT_ID
PREVIEW_GOOGLE_PANELS_CLIENT_SECRET
```

### Staging (main branch)
```
STAGING_GOOGLE_PANELS_CLIENT_ID
STAGING_GOOGLE_PANELS_CLIENT_SECRET
```

### Production (v0.* tags)
```
PRODUCTION_GOOGLE_PANELS_CLIENT_ID
PRODUCTION_GOOGLE_PANELS_CLIENT_SECRET
```

### Microsoft (if using Microsoft panels)
```
STAGING_MICROSOFT_CLIENT_ID
STAGING_MICROSOFT_CLIENT_SECRET
PRODUCTION_MICROSOFT_CLIENT_ID
PRODUCTION_MICROSOFT_CLIENT_SECRET
```

Previews don't receive Microsoft credentials, so the Microsoft panels can't be tested there.

---

## 3. Deploy Workflows

Nothing to add: `deploy-preview.yml`, `deploy-staging.yml` and `deploy-fly.yml` already copy these secrets onto the Fly app when they are set. A new or changed secret reaches the app on its next deploy. On staging and production, setting only half of a pair fails the deploy.

---

## 4. Feature Flags

Previews turn every flag on by themselves. Anywhere else, point `DATABASE_URL` at that environment's database and switch on what you want to test, for one account:

```bash
pnpm flags set panels.today --user you@example.com on             # required for any panel
pnpm flags set panels.google_calendar --user you@example.com on
pnpm flags set panels.google_mail --user you@example.com on       # not in production before CASA
pnpm flags set panels.microsoft --user you@example.com on
pnpm flags set panels.standards --user you@example.com on         # IMAP and CalDAV
```

`--global on` instead of `--user <email> on` switches it on for everyone, within a minute.

---

## 5. Local Development Setup

### 5.1 Local `.env` File

Add to your local `.env` (copy from `.env.example`):

```bash
# Panels OAuth (separate from sign-in)
GOOGLE_PANELS_CLIENT_ID=your-local-panels-client-id
GOOGLE_PANELS_CLIENT_SECRET=your-local-panels-client-secret

# Optional: Microsoft
MICROSOFT_CLIENT_ID=your-microsoft-client-id
MICROSOFT_CLIENT_SECRET=your-microsoft-client-secret
```

### 5.2 Local OAuth Redirect URI

In Google Cloud Console (local client), add:
```
http://localhost:5173/connections/google/callback
```

### 5.3 Turn the Flags On Locally

The API applies migrations when it starts. Then run the commands in section 4 with `DATABASE_URL=postgres://desk:desk@localhost:5432/desk`.

---

## 6. Testing the Panels Flow

### 6.1 Verify Deployment

Check deploy logs for:
```
flyctl secrets set ... GOOGLE_PANELS_CLIENT_ID=... GOOGLE_PANELS_CLIENT_SECRET=...
```

### 6.2 Connect Account

1. Open your deployed app: `https://ros-desk-pr-<PR>.fly.dev`
2. Sign in (regular Google sign-in)
3. Go to `/settings/connections`, reached from Settings
4. You should see **Google** as an available provider (if flags enabled)
5. Click **Google** → **Connect**
6. Approve the **Gmail + Calendar** permissions screen
7. After redirect, you'll see the account listed with calendar/mail capabilities

### 6.3 Enable Calendars/Mail Folders

1. Click the connected account
2. Toggle **calendars** and **mail folders** to "Enabled"
3. Open **Today** (`/today`) to see events and messages

---

## 7. Microsoft Panels (Optional)

### 7.1 Azure Portal Setup

1. Go to **Azure Portal → App registrations → New registration**
2. **Name**: "Desk Panels [Environment]"
3. **Redirect URI**: Web → `https://<origin>/connections/microsoft/callback`
4. **API permissions** (delegated):
   - `Calendars.Read`
   - `Mail.Read`
   - `User.Read`
   - `offline_access`
5. Grant admin consent if required

### 7.2 Add Secrets

Same pattern as Google: `MICROSOFT_CLIENT_ID/SECRET` per environment.

### 7.3 Enable Flag

Switch on `panels.microsoft` (section 4).

---

## 8. Standards-Based (CalDAV/IMAP) - No OAuth

For providers like Fastmail, iCloud, self-hosted:

1. Switch on `panels.standards` (section 4).
2. In the app, open `/settings/connections` and choose **Add another provider**
3. Fill in CalDAV/IMAP server details (host, port, username, password)
4. No OAuth client needed

---

## 9. Production Considerations

### CASA Assessment (Google Mail)

**Required for production Gmail access** (ADR-0004):
- `panels.google_mail` flag is gated behind CASA
- Staging works without CASA: for listed test users in "Testing" mode, or for up to 100 people in total once the staging project is published unverified
- To publish: Submit CASA assessment via Google Cloud Console
- Timeline: Can take weeks

### Workarounds for Production Launch

| Option | Description |
|--------|-------------|
| **Launch without Gmail** | Enable only `panels.google_calendar` + `panels.standards` |
| **Use standards for mail** | Fastmail/iCloud/self-hosted via IMAP (no CASA) |
| **Complete CASA** | Full verification for Gmail scope |

---

## 10. Troubleshooting

| Issue | Solution |
|-------|----------|
| "App not verified" | Expected on staging: choose Advanced, then continue |
| "Access blocked" for a tester | The project is still in Testing: publish it, or add the address as a test user |
| "Redirect URI mismatch" | Ensure `/connections/google/callback` (not `/auth/`) |
| Panels not showing | Check `panels.today` and the provider's own flag are on (section 4) |
| "Provider not configured" | Verify `GOOGLE_PANELS_CLIENT_ID` secret is set and deployed |
| Gmail not working | CASA required for production; on staging check `panels.google_mail` and the project's publishing status |
| Microsoft "invalid scope" | Ensure `offline_access` and `User.Read` are in token request |

---

## 11. Quick Verification Checklist

- [ ] Google Cloud: Panels OAuth client created with correct redirect URIs
- [ ] Google Cloud: Gmail API + Calendar API enabled
- [ ] Google Cloud: OAuth consent screen has gmail.readonly + calendar.readonly scopes
- [ ] Google Cloud: staging project published (or your email added as test user)
- [ ] GitHub: `*_GOOGLE_PANELS_CLIENT_ID/SECRET` secrets added per environment
- [ ] Deployed again since the secrets were added
- [ ] Flags: `panels.today` and the provider's flag on for your account
- [ ] Local: `.env` has `GOOGLE_PANELS_CLIENT_ID/SECRET`
- [ ] Test: Can connect Google account in `/connections` and see calendars/mail in Today panel