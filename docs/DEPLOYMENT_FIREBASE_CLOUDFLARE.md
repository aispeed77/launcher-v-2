# EXALT Deployment Guide (Firebase + Cloudflare Pages + Cloudflare R2 + Tauri + GitHub)

No VPS is required. Firebase Auth and Firestore are already provisioned and live for this project.

## 1. Firebase (Already Connected)
- **Project ID:** `strange-appliance-k19fm`
- **Firestore Database ID:** `ai-studio-08de8e59-ee76-49ff-a78d-f8c1174c5468`
- **Security Rules:** `firestore.rules` (deploy the current file before rollout; it enforces admin-only moderation, per-user library ownership, and owner-only player-profile reads)
- **Shared Accounts:** Both the web storefront and the Windows desktop launcher (`launcher/ui/`) sign into this exact same Firebase Auth project and sync to `/libraryItems`.

## 2. Cloudflare R2 (Game Builds & Artwork)
1. Create an R2 bucket named `exalt-builds` in Cloudflare Dashboard.
2. Attach a custom domain (e.g., `cdn.exalt.gg`).
3. Store `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` strictly as server/worker secrets—never in frontend or desktop code.
4. Developers authenticate with their Firebase ID token via `/functions/api/r2/upload-policy.ts` and upload builds (up to **4 GB / 4,096 MB** max per build) directly to R2. Use direct external download links for builds larger than 4 GB.

## 3. Cloudflare Pages (Web Store, Developer Portal & Admin Dashboard)
1. Connect your GitHub repository to **Cloudflare Pages**.
2. Set build command to `npm run build` and output directory to `dist`.
3. Add environment variables:
   - `FIREBASE_WEB_API_KEY` (public Web API key for Functions token verification)
   - `R2_PUBLIC_DOMAIN`
   - `WINDOWS_INSTALLER_URL` (set after step 4 below)

## 4. GitHub Actions Windows Launcher Build (`EXALT-Setup.exe`)
1. Push your repo to `main`.
2. `.github/workflows/build-windows-launcher.yml` automatically builds standalone `EXALT-Setup.exe` and `EXALT-Portable.exe` on `windows-latest`.
3. Tag a release (e.g., `v0.5.0`) to publish a direct download URL on GitHub Releases and paste it into `WINDOWS_INSTALLER_URL`.

## 5. EXALT Launcher Google Sign-In

The Tauri v2 Windows launcher uses Google's system-browser OAuth authorization-code flow with PKCE and a short-lived loopback callback on `127.0.0.1`. It exchanges the Google identity with Firebase Authentication; the Firebase refresh token is stored in Windows Credential Manager. The launcher sends only Firebase ID tokens over HTTPS to the existing EXALT API, where Firebase Admin verifies them.

### Firebase and Google setup

1. In Firebase Console, enable **Authentication → Sign-in method → Google** for the project.
2. In the same Google Cloud project, configure the OAuth consent screen and create an OAuth client of type **Desktop app**. Set its client ID as `EXALT_GOOGLE_OAUTH_CLIENT_ID` for every launcher build. The launcher intentionally does not fall back to the web client ID in `firebase-applet-config.json`. Do not use a client secret in the launcher.
3. The public Firebase API key and project ID default to `firebase-applet-config.json`. They can be overridden at build time with `EXALT_FIREBASE_API_KEY` and `EXALT_FIREBASE_PROJECT_ID`. These are client settings, not service-account credentials.
4. For GitHub Actions builds, add repository Variables named `EXALT_GOOGLE_OAUTH_CLIENT_ID`, `EXALT_FIREBASE_API_KEY`, and `EXALT_FIREBASE_PROJECT_ID`. The Windows build workflow fails early if the Desktop OAuth client ID is missing. The client ID must belong to a Desktop app in the Firebase project's Google Cloud project.
5. Rebuild the launcher whenever these public client settings change. For local Windows builds, set the variables in the shell before running `npm run build` from `launcher`.

### Backend identity and profile storage

The Node backend (`server.ts`) must be deployed as the existing HTTPS Cloud Run API; Cloudflare Pages does not run this Express server. It validates Firebase ID tokens with `firebase-admin` (`verifyIdToken` with revocation checks) and creates or updates the UID-keyed `playerProfiles/{uid}` Firestore document at sign-in. Client Firestore rules allow a player to read only their own profile and deny client writes.

- On Cloud Run, use the runtime service account with Firebase Authentication user-read permissions and Firestore/Datastore write permissions. Application Default Credentials are used automatically; do not deploy a service-account key file.
- Configure `FIREBASE_PROJECT_ID` and `FIREBASE_DATABASE_ID` on the backend. This project uses the named Firestore database ID in `firebase-applet-config.json`, not `(default)`; the backend now falls back to that file's database ID when the environment variable is omitted.
- For local backend development, set `FIREBASE_PROJECT_ID` and either `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON file outside the repository or `FIREBASE_SERVICE_ACCOUNT_JSON` to its JSON contents. Never add a service-account key or OAuth client secret to source control or the distributed launcher.
- The launcher currently sends requests to `EXALT_SERVER_URL` in `launcher/ui/app.js`. Deploy the Node backend at that HTTPS URL or update the constant before building the launcher. Cloudflare Pages environment variables do not configure this separate Cloud Run service.
- After deploying the updated rules, verify `/api/launcher/auth/direct` can create a profile in that named Firestore database. Firebase Admin bypasses client rules for writes; client rules still restrict profile reads to the owner.
- Keep the API reachable only over HTTPS in production. Its existing launcher auth endpoints use opaque sessions; Firebase ID tokens and their refresh token are not stored in launcher local storage. Launcher server sessions are memory-only and are recreated securely from the Windows Credential Manager session after a server restart.

### Tauri permissions and Windows build

No new Tauri plugin or capability permission is required: OAuth callback listening, token exchange, and Credential Manager access are implemented as Rust commands; browser launch uses the existing `open_external_url` command. Tauri v2 `core.invoke` is already enabled by the launcher configuration.

From `launcher` in PowerShell:

```powershell
$env:EXALT_GOOGLE_OAUTH_CLIENT_ID = "YOUR_DESKTOP_CLIENT_ID.apps.googleusercontent.com"
$env:EXALT_FIREBASE_API_KEY = "YOUR_FIREBASE_WEB_API_KEY"
$env:EXALT_FIREBASE_PROJECT_ID = "YOUR_FIREBASE_PROJECT_ID"
npm install
npm run dev
```

Use `npm run build` instead to create the Windows installer. The GitHub Actions workflow passes the configured OAuth client ID into the Tauri build, so that ID is compiled into the packaged executable. The packaged output is under `launcher/src-tauri/target/release/bundle/`. Windows builds require Rust, Node.js, and the Visual Studio C++ Build Tools.

### Authentication test checklist

With Google configured, Firebase Authentication enabled, the Admin SDK credentials set on the backend, and the backend served over HTTPS, test first-time registration, existing-account login, account switching, restart/automatic refresh, logout, denied/cancelled consent, invalid or revoked sessions, and offline/network failure. Also confirm that the browser returns to EXALT through the loopback callback in the packaged `.exe`, not only with `tauri dev`.
