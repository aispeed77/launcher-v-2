@echo off
setlocal EnableDelayedExpansion
title EXALT Windows Desktop Launcher Builder
echo ===============================================
echo  EXALT Windows Desktop Launcher Builder
echo ===============================================
echo.

:: Locate launcher\src-tauri\tauri.conf.json automatically
set "LAUNCHER_DIR="
if exist "%~dp0src-tauri\tauri.conf.json" (
    set "LAUNCHER_DIR=%~dp0"
) else if exist "%~dp0launcher\src-tauri\tauri.conf.json" (
    set "LAUNCHER_DIR=%~dp0launcher\"
) else (
    echo [ERROR] Could not find launcher\src-tauri\tauri.conf.json.
    echo Please extract the full EXALT-Windows-Launcher.zip first, then run BUILD_WINDOWS_EXE.bat inside the extracted folder.
    echo.
    pause
    exit /b 1
)

:: 1. Ensure Node.js is available
where node >nul 2>nul
if errorlevel 1 (
    if exist "C:\Program Files\nodejs\node.exe" (
        set "PATH=C:\Program Files\nodejs;%PATH%"
    ) else (
        echo [INFO] Node.js not found. Installing Node.js LTS automatically...
        where winget >nul 2>nul
        if not errorlevel 1 (
            winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
            set "PATH=C:\Program Files\nodejs;%PATH%"
        )
    )
)
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Install Node.js 22+ from https://nodejs.org and re-run this script.
    pause
    exit /b 1
)
echo [OK] Node.js ready.

:: 2. Ensure Rust / Cargo is available (check existing dir first, then auto-install)
if exist "%USERPROFILE%\.cargo\bin\cargo.exe" (
    set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
)
where cargo >nul 2>nul
if errorlevel 1 (
    echo [INFO] Rust not found. Downloading and installing Rust automatically...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $out = Join-Path $env:TEMP 'rustup-init.exe'; Invoke-WebRequest -Uri 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe' -OutFile $out -UseBasicParsing; if (-not (Test-Path $out)) { exit 1 }"
    if exist "%TEMP%\rustup-init.exe" (
        "%TEMP%\rustup-init.exe" -y --default-toolchain stable --profile minimal
        del /f /q "%TEMP%\rustup-init.exe" >nul 2>nul
        set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
    ) else (
        echo [INFO] Trying winget fallback for Rust...
        where winget >nul 2>nul && winget install -e --id Rustlang.Rustup --accept-source-agreements --accept-package-agreements
        set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
    )
)
where cargo >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Automatic Rust install failed. Please install from https://rustup.rs and re-run this script.
    pause
    exit /b 1
)
echo [OK] Rust ready:
cargo --version

:: 3. Check for Visual Studio C++ Build Tools (required by Rust MSVC / Tauri)
set "HAS_MSVC=0"
if exist "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" (
    for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do (
        set "HAS_MSVC=1"
    )
)
if "!HAS_MSVC!"=="0" (
    where cl >nul 2>nul && set "HAS_MSVC=1"
)
if "!HAS_MSVC!"=="0" (
    echo [INFO] Installing Microsoft C++ Build Tools via winget (required for Windows .exe)...
    where winget >nul 2>nul
    if not errorlevel 1 (
        winget install -e --id Microsoft.VisualStudio.2022.BuildTools --accept-source-agreements --accept-package-agreements --override "--quiet --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
    ) else (
        echo [WARNING] Install "Desktop development with C++" from https://visualstudio.microsoft.com/visual-cpp-build-tools/ if linking fails.
    )
)

:: 4. Install Tauri CLI & build standalone Steam-style EXALT.exe + .msi
cd /d "%LAUNCHER_DIR%"
if not defined EXALT_GOOGLE_OAUTH_CLIENT_ID (
    echo [ERROR] Set EXALT_GOOGLE_OAUTH_CLIENT_ID to your Google Desktop OAuth client ID before building.
    echo See ..\docs\DEPLOYMENT_FIREBASE_CLOUDFLARE.md for Firebase and Google sign-in setup.
    pause
    exit /b 1
)
echo.
echo Installing Tauri CLI dependencies...
call npm install
if errorlevel 1 (
    echo [ERROR] npm install failed inside launcher\.
    pause
    exit /b 1
)

echo.
echo Compiling EXALT Steam-style Windows Launcher (.exe / .msi)...
echo (The first Rust compile takes 2-5 minutes.)
call npm run build
if errorlevel 1 (
    echo.
    echo [ERROR] Build failed. Make sure Visual Studio C++ Build Tools ("Desktop development with C++") is installed.
    echo https://visualstudio.microsoft.com/visual-cpp-build-tools/
    pause
    exit /b 1
)

echo.
echo ===============================================
echo  [DONE] EXALT.exe installer is ready!
echo  Folder: %LAUNCHER_DIR%src-tauri\target\release\bundle\
echo ===============================================
if exist "%LAUNCHER_DIR%src-tauri\target\release\bundle\" (
    start "" explorer.exe "%LAUNCHER_DIR%src-tauri\target\release\bundle\"
)
pause
