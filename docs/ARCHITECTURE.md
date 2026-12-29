# EXALT Ecosystem Architecture & Deployment Guide

## Active Monorepo Structure
- `/src` — Live React + TypeScript + Vite web application uniting Storefront, PDP, Launcher companion, Developer Portal, Community Hub, and Admin Dashboard (visible and accessible only to verified admin accounts).
- `/server.ts` — Express API server with SSRF-safe external download URL verification (`/api/verify-link`), SHA-256 format validation (`/api/hash-check`), launcher manifest delivery (`/api/launcher/manifest/:gameId`), Windows build script download (`/api/launcher/build-script`), and per-game PowerShell installer generation (`/api/launcher/windows-helper`).
- `/shared` — Shared TypeScript domain types for the free-games distribution ecosystem.
- `/launcher` — Native Windows **Tauri v2 (Rust)** desktop client implementing streaming HTTPS downloads, SHA-256 verification, ZIP extraction with path-traversal protection, disk space inspection, and process launching.
- `/.github/workflows/build-windows-launcher.yml` — Automated GitHub Actions `windows-latest` CI workflow compiling downloadable NSIS `.exe` and `.msi` installers.
- `/backend` — Lightweight **Python FastAPI** reference backend designed for a small 1 vCPU / 2 GB RAM Ubuntu VPS.
- `/database` — PostgreSQL migration schema (`schema.sql`).
- `/firestore.rules` & `/firebase-blueprint.json` — Live deployed Firebase Firestore security rules & blueprint (free-games-only enforcement with `priceUsd == 0` for developer submissions).

## Building the Windows `.exe` Launcher
### Option 1 — Local one-click build on Windows
1. Install Rust (`rustup`), Node.js 22+, and Microsoft C++ Build Tools (with WebView2 runtime).
2. Run `launcher\BUILD_WINDOWS_EXE.bat` from the repository root.
3. NSIS `.exe` and `.msi` installers are written under `launcher\src-tauri\target\release\bundle\`.

### Option 2 — Automated GitHub Actions build (no local compiler needed)
Push this repository to GitHub and trigger the **Build Windows Launcher** workflow in the Actions tab. The `windows-latest` runner compiles and uploads both `.exe` and `.msi` artifacts for download.

## Ubuntu 2 GB RAM VPS Deployment Notes
- Keep game packages off the VPS disk — use Cloudflare R2 / S3 presigned multipart uploads (Method A) or verified external mirrors (Method B).
- Put Nginx or Caddy with HTTPS in front of `node server.ts` or `uvicorn backend.main:app --workers 1`.
- All catalog games are currently distributed free to claim with payments disabled for this release.
