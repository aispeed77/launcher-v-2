# EXALT Deployment Guide (Firebase + Cloudflare Pages + Cloudflare R2 + Tauri + GitHub)

No VPS is required. Firebase Auth and Firestore are already provisioned and live for this project.

## 1. Firebase (Already Connected)
- **Project ID:** `strange-appliance-k19fm`
- **Firestore Database ID:** `ai-studio-08de8e59-ee76-49ff-a78d-f8c1174c5468`
- **Security Rules:** `firestore.rules` (deploy the current file before rollout; it enforces admin-only moderation, per-user library ownership, and owner-only player-profile reads)
- **Shared Accounts:** Both the web storefront and the Windows desktop launcher (`launcher/ui/`) sign into this exact same Firebase Auth project and sync to `/libraryItems`.

## 2. Cloudflare R2 (Game Builds)
1. Create an R2 bucket named `exalt-builds` in Cloudflare Dashboard.
2. Create an R2 API token scoped to `exalt-builds` with Object Read & Write permissions; the server uses it for signed upload, metadata checks, and launcher-gated downloads.
3. Store `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` only as backend/worker secrets—never in frontend or desktop code.
4. Developers authenticate with their Firebase ID token via `/api/r2/upload-policy` and upload builds (up to **4 GB / 4,096 MB** max per build) directly to R2. Use direct external download links for builds larger than 4 GB.
5. Configure the `exalt-builds` R2 bucket CORS policy to allow `PUT` and the `Content-Type` header from `https://launcher-v-2-beta.vercel.app` and any development origin used for local uploads.
6. Attach a custom domain only if you also need public R2 assets; package uploads/downloads use presigned S3-compatible URLs.

## 3. Cloudflare Pages (Web Store, Developer Portal & Admin Dashboard)
1. Connect your GitHub repository to **Cloudflare Pages**.
2. Set build command to `npm run build` and output directory to `dist`.
3. Add environment variables:
   - `FIREBASE_WEB_API_KEY` (public Web API key for Firebase ID-token verification)
   - `VITE_EXALT_API_URL` (public HTTPS URL of the Node API; used by store transactions and backend profile flows)
   - `VITE_EXALT_R2_API_URL` (optional; defaults to the current origin for `/api/r2/upload-policy`)
   - `VITE_EXALT_NEWS_API_URL` (set to the same Node API URL; Vercel uses its `/api` service rewrite by default)
   - `R2_PUBLIC_DOMAIN`
   - `WINDOWS_INSTALLER_URL` (set after step 4 below)

## 3a. Vercel App and Firebase Firestore

- Connect this repository to Vercel with the repository root as the project root. `vercel.json` defines the Vite app and FastAPI backend; `/api/news/*` and `/api/r2/upload-policy` are routed to FastAPI. News and R2 upload-policy requests use the same origin by default. The remaining Node API calls still use `VITE_EXALT_API_URL`.
- Set `FIREBASE_WEB_API_KEY`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` on the Vercel FastAPI backend service. The policy endpoint generates short-lived signed PUT URLs; R2 credentials stay server-side.
- The app's Firestore database and Firebase Storage bucket are configured in `firebase-applet-config.json`. Firebase hosts them separately from Vercel; deploy rules with `npx firebase-tools deploy --only firestore:rules,storage --project strange-appliance-k19fm`.
- `.firebaserc` and `firebase.json` select the existing Firebase project/database and Storage rules. The manual **Deploy Firebase Rules** GitHub Actions workflow requires a `FIREBASE_SERVICE_ACCOUNT` repository secret with Firestore and Storage rules deployment permissions. It deploys rules only; it does not create databases/buckets or migrate documents/files.
- Profile avatars, game artwork, announcement media, and trailers upload directly to Firebase Storage. The deployed `storage.rules` restrict writes to verified owners, validate content types and file sizes, and make uploaded media publicly readable. Game builds use Cloudflare R2, as described above.
- The Node download API needs the same R2 account, bucket, and credentials on its Cloud Run service to issue short-lived, launcher-gated download redirects. Deploy the updated `server.ts` before enabling uploaded builds.

## 4. GitHub Actions Windows Launcher Build (`EXALT-Setup.exe`)
1. Push your repo to `main`.
2. `.github/workflows/build-windows-launcher.yml` automatically builds standalone `EXALT-Setup.exe` and `EXALT-Portable.exe` on `windows-latest`.
3. Tag a release (e.g., `v0.5.0`) to publish a direct download URL on GitHub Releases and paste it into `WINDOWS_INSTALLER_URL`.

## 5. EXALT Launcher Google Sign-In

The Windows launcher starts a short-lived device pairing code and opens the web app in the system browser. After the signed-in user approves the code, the API transfers the Firebase refresh token once to the launcher, which stores it in Windows Credential Manager. Pairing state and opaque launcher sessions are shared through Firestore; sensitive session payloads are encrypted by the API.

### Firebase and Google setup

1. In Firebase Console, enable **Authentication → Sign-in method → Google** for the project.
2. Configure the Node backend on Cloud Run with `EXALT_LAUNCHER_PAIRING_ENCRYPTION_KEY` as a Secret Manager secret. Generate a fresh 32-byte key encoded as base64 (for example, with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). Do not commit the value or share it with the frontend or launcher.
3. Set `EXALT_LAUNCHER_WEB_URL=https://launcher-v-2-beta.vercel.app` on the Node backend and add `launcher-v-2-beta.vercel.app` to Firebase Authentication's authorized domains. The launcher opens this web app URL for account approval; its API calls still use the configured Node API URL.
4. Grant the Cloud Run runtime service account Firestore read/write access to the configured database. The API uses Firestore Admin SDK transactions to coordinate one-time pairing approvals and to persist encrypted launcher sessions across instances.
5. Configure Firestore TTL policies on the `expiresAt` timestamp field in both `launcherPairings` and `launcherSessions`. The API enforces expiry itself; TTL removes expired records asynchronously.
6. For GitHub Actions launcher builds, add repository Variables named `EXALT_GOOGLE_OAUTH_CLIENT_ID`, `EXALT_FIREBASE_API_KEY`, and `EXALT_FIREBASE_PROJECT_ID`. Do not pass `EXALT_GOOGLE_OAUTH_CLIENT_SECRET` or the pairing encryption key to GitHub Actions or the launcher build.
7. The public Firebase API key and project ID default to `firebase-applet-config.json`. They can be overridden at build time with `EXALT_FIREBASE_API_KEY` and `EXALT_FIREBASE_PROJECT_ID`. These are client settings, not service-account credentials.
8. Deploy the updated Node backend before rebuilding the launcher. For local Windows builds, set the public client settings in the shell before running `npm run build` from `launcher`.

The legacy `/api/launcher/auth/google/exchange` endpoint, if used, needs `EXALT_GOOGLE_OAUTH_CLIENT_ID` and `EXALT_GOOGLE_OAUTH_CLIENT_SECRET` on the backend only. The browser-based device-pairing flow does not put the client secret in the launcher.

### Backend identity and profile storage

The Node backend (`server.ts`) must be deployed as the existing HTTPS Cloud Run API; Cloudflare Pages does not run this Express server. It validates Firebase ID tokens with `firebase-admin` (`verifyIdToken` with revocation checks) and creates or updates the UID-keyed `playerProfiles/{uid}` Firestore document at sign-in. Client Firestore rules allow a player to read only their own profile and deny client writes.

- On Cloud Run, use the runtime service account with Firebase Authentication user-read permissions and Firestore/Datastore write permissions. Application Default Credentials are used automatically; do not deploy a service-account key file.
- Configure `FIREBASE_PROJECT_ID` and `FIREBASE_DATABASE_ID` on the backend. This project uses the named Firestore database ID in `firebase-applet-config.json`, not `(default)`; the backend now falls back to that file's database ID when the environment variable is omitted.
- For local backend development, set `FIREBASE_PROJECT_ID` and either `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON file outside the repository or `FIREBASE_SERVICE_ACCOUNT_JSON` to its JSON contents. Never add a service-account key or OAuth client secret to source control or the distributed launcher.
- The launcher sends requests to `EXALT_SERVER_URL` in `launcher/ui/app.js`. Deploy the Node backend at that HTTPS URL or update the constant before building the launcher. Cloudflare Pages environment variables do not configure this separate Cloud Run service.
- Verify device pairing across separate backend instances: start a code on the launcher, approve it in the browser, and poll from the launcher. Confirm the approved account can load its library, then restart the launcher and verify it restores the session from Windows Credential Manager.
- Keep the API reachable only over HTTPS in production. The browser approval endpoint verifies the Firebase refresh token against the signed-in account. The API encrypts session records and the one-time pairing credential in Firestore; the launcher strips the refresh token before writing its opaque session to local storage and keeps the persistent credential only in Windows Credential Manager.

### Wallet purchases and game gifts

Paid game purchases and free/paid game gifts are submitted to the Node API at `/api/store/purchases` and `/api/store/gifts`. The API requires a verified Firebase ID token and performs price/promo validation, wallet debit, order and developer-ledger writes, library ownership, and gift creation with Firebase Admin in Firestore transactions. The web app calls these same-origin routes, so production routing must send `/api/store/*` to the deployed Node backend. Deploy the updated `server.ts` before enabling the new purchase flow; the backend needs the same Firebase Admin credentials and named database configuration described above. No wallet or order writes for purchases or gifts are made directly by the browser.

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

With Google configured, Firebase Authentication enabled, the Admin SDK credentials and pairing encryption key set on the backend, Firestore TTL policies configured, and the backend served over HTTPS, test approval, expired/used codes, wrong-account approval, cross-instance polling, restart/automatic refresh, logout, invalid or revoked sessions, and offline/network failure. Confirm the refresh credential is present in Windows Credential Manager and absent from launcher local storage.
