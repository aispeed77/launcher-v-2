// EXALT Universal Windows Desktop Launcher (Tauri v2 / Rust)
// Features:
// - Streaming HTTPS downloads with pause, resume, cancel, SHA-256 verification, and safe ZIP extraction
// - Native Windows file/folder pickers for adding non-EXALT, portable, DRM-free, and external games
// - Safe read-only discovery of installed Steam, Epic Games, GOG, and local game folders (never bypasses DRM)
// - Real process launching with custom launch args, working directories, live playtime tracking, and stop control
// - Missing executable detection, folder size calculation, and user-initiated Windows desktop shortcuts
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Disks, Pid, System};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

const EXALT_DISCORD_APP_ID: &str = "1587344409823940620";
const FIREBASE_REFRESH_CREDENTIAL_SERVICE: &str = "gg.exalt.launcher";
const FIREBASE_REFRESH_CREDENTIAL_USER: &str = "firebase-refresh-token";

struct DownloadState {
    cancel: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
}

struct RunningGame {
    pid: u32,
    started_at: Instant,
}

struct DiscordRpcState {
    client_id: Option<String>,
    stream: Option<DiscordIpcStream>,
}

#[derive(Default)]
struct LauncherRegistry {
    downloads: Mutex<HashMap<String, DownloadState>>,
    running: Mutex<HashMap<String, RunningGame>>,
    discord: Mutex<Option<DiscordRpcState>>,
}

#[cfg(target_os = "windows")]
type DiscordIpcStream = File;

#[cfg(not(target_os = "windows"))]
type DiscordIpcStream = std::os::unix::net::UnixStream;

fn open_discord_ipc_socket() -> Option<DiscordIpcStream> {
    #[cfg(target_os = "windows")]
    {
        for i in 0..10 {
            let pipe = format!(r"\\.\pipe\discord-ipc-{i}");
            if let Ok(file) = fs::OpenOptions::new().read(true).write(true).open(&pipe) {
                return Some(file);
            }
        }
        None
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut bases: Vec<String> = Vec::new();
        for var in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
            if let Ok(v) = std::env::var(var) {
                if !v.is_empty() {
                    bases.push(v);
                }
            }
        }
        bases.push("/tmp".into());
        for base in bases {
            for i in 0..10 {
                let path = PathBuf::from(&base).join(format!("discord-ipc-{i}"));
                if let Ok(stream) = std::os::unix::net::UnixStream::connect(&path) {
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
                    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
                    return Some(stream);
                }
            }
        }
        None
    }
}

fn write_discord_packet(
    stream: &mut DiscordIpcStream,
    opcode: u32,
    payload: &serde_json::Value,
) -> io::Result<()> {
    let body =
        serde_json::to_vec(payload).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend_from_slice(&opcode.to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(&body);
    stream.write_all(&frame)?;
    stream.flush()
}

fn read_discord_packet_nonfatal(stream: &mut DiscordIpcStream) {
    let mut header = [0u8; 8];
    if stream.read_exact(&mut header).is_ok() {
        let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        if len > 0 && len <= 65536 {
            let mut buf = vec![0u8; len];
            let _ = stream.read_exact(&mut buf);
        }
    }
}

#[derive(Clone, Serialize)]
struct DownloadProgress {
    game_id: String,
    downloaded_bytes: u64,
    total_bytes: u64,
    status: String,
}

#[derive(Serialize)]
struct DiskInfo {
    mount: String,
    available_bytes: u64,
    total_bytes: u64,
}

#[derive(Serialize)]
struct FolderInspection {
    folder_path: String,
    size_bytes: u64,
    executables: Vec<String>,
}

#[derive(Serialize)]
struct DetectedGame {
    source: String,
    title: String,
    install_dir: String,
    executable_path: String,
    size_bytes: u64,
}

#[derive(Serialize)]
struct RunningStatus {
    game_id: String,
    pid: u32,
    elapsed_seconds: u64,
    alive: bool,
}

#[derive(Serialize)]
struct HashCheckResult {
    sha256: String,
    matches: bool,
}

fn ensure_safe_install_path(base: &Path, relative: &Path) -> Result<PathBuf, String> {
    for comp in relative.components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err("Archive entry attempted path traversal.".into());
        }
    }
    Ok(base.join(relative))
}

fn is_likely_helper_exe(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("unins")
        || lower.contains("crash")
        || lower.contains("vcredist")
        || lower.contains("dxsetup")
        || lower.contains("directx")
        || lower.contains("redist")
        || lower.contains("updater")
        || lower.contains("setup")
}

fn compute_dir_size(path: &Path, depth: u8) -> u64 {
    if depth > 4 {
        return 0;
    }
    let mut total: u64 = 0;
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_file() {
            total = total.saturating_add(meta.len());
        } else if meta.is_dir() {
            total = total.saturating_add(compute_dir_size(&entry.path(), depth + 1));
        }
    }
    total
}

fn find_candidate_exes(dir: &Path, depth: u8, out: &mut Vec<String>) {
    if depth > 2 || out.len() >= 12 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if ext == "exe" && !is_likely_helper_exe(fname) {
                out.push(p.to_string_lossy().to_string());
            }
        } else if p.is_dir() {
            find_candidate_exes(&p, depth + 1, out);
        }
    }
}

fn parse_simple_vdf_value(content: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.to_lowercase().starts_with(&needle.to_lowercase()) {
            let parts: Vec<&str> = trimmed.split('"').collect();
            if parts.len() >= 4 {
                return Some(parts[3].replace("\\\\", "\\"));
            }
        }
    }
    None
}

fn parse_all_steam_library_paths(steam_root: &Path) -> Vec<PathBuf> {
    let mut libs = vec![steam_root.to_path_buf()];
    let vdf = steam_root.join("steamapps").join("libraryfolders.vdf");
    if let Ok(text) = fs::read_to_string(vdf) {
        for line in text.lines() {
            if let Some(p) = parse_simple_vdf_value(line, "path") {
                let pb = PathBuf::from(p);
                if pb.exists() && !libs.contains(&pb) {
                    libs.push(pb);
                }
            }
        }
    }
    libs
}

#[tauri::command]
fn get_available_disk_space(target_dir: String) -> Result<DiskInfo, String> {
    let disks = Disks::new_with_refreshed_list();
    let target = PathBuf::from(&target_dir);
    let mut best: Option<DiskInfo> = None;
    for disk in &disks {
        if target.starts_with(disk.mount_point()) {
            best = Some(DiskInfo {
                mount: disk.mount_point().to_string_lossy().to_string(),
                available_bytes: disk.available_space(),
                total_bytes: disk.total_space(),
            });
            break;
        }
    }
    best.ok_or_else(|| "Unable to determine disk space for target directory.".into())
}

#[tauri::command]
fn pick_executable_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("Game executables", &["exe", "bat", "lnk", "AppImage"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_game_folder() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn verify_executable_exists(executable_path: String) -> bool {
    let p = PathBuf::from(executable_path.trim());
    p.exists() && p.is_file()
}

#[tauri::command]
fn inspect_game_folder(folder_path: String) -> Result<FolderInspection, String> {
    let path = PathBuf::from(folder_path.trim());
    if !path.exists() || !path.is_dir() {
        return Err("Selected folder does not exist.".into());
    }
    let mut executables = Vec::new();
    find_candidate_exes(&path, 0, &mut executables);
    let size_bytes = compute_dir_size(&path, 0);
    Ok(FolderInspection {
        folder_path: path.to_string_lossy().to_string(),
        size_bytes,
        executables,
    })
}

#[tauri::command]
fn detect_installed_store_games() -> Vec<DetectedGame> {
    let mut detected = Vec::new();

    // 1. Read-only Steam manifest discovery (does NOT bypass DRM or touch Steam auth)
    let steam_candidates = [
        PathBuf::from(r"C:\Program Files (x86)\Steam"),
        PathBuf::from(r"C:\Program Files\Steam"),
    ];
    for root in steam_candidates {
        if !root.exists() {
            continue;
        }
        for lib in parse_all_steam_library_paths(&root) {
            let apps_dir = lib.join("steamapps");
            let Ok(entries) = fs::read_dir(&apps_dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !name.starts_with("appmanifest_") || !name.ends_with(".acf") {
                    continue;
                }
                let Ok(acf) = fs::read_to_string(entry.path()) else {
                    continue;
                };
                let Some(title) = parse_simple_vdf_value(&acf, "name") else {
                    continue;
                };
                let Some(dir_name) = parse_simple_vdf_value(&acf, "installdir") else {
                    continue;
                };
                if title
                    .to_lowercase()
                    .contains("steamworks common redistributables")
                {
                    continue;
                }
                let install_dir = apps_dir.join("common").join(dir_name);
                if !install_dir.exists() {
                    continue;
                }
                let mut exes = Vec::new();
                find_candidate_exes(&install_dir, 0, &mut exes);
                let size_bytes = parse_simple_vdf_value(&acf, "SizeOnDisk")
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0);
                detected.push(DetectedGame {
                    source: "steam".into(),
                    title,
                    install_dir: install_dir.to_string_lossy().to_string(),
                    executable_path: exes.first().cloned().unwrap_or_default(),
                    size_bytes,
                });
            }
        }
    }

    // 2. Read-only Epic Games manifest discovery
    let epic_manifests = PathBuf::from(r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests");
    if epic_manifests.exists() {
        if let Ok(entries) = fs::read_dir(epic_manifests) {
            for entry in entries.flatten() {
                if entry.path().extension().and_then(|e| e.to_str()) != Some("item") {
                    continue;
                }
                let Ok(raw) = fs::read_to_string(entry.path()) else {
                    continue;
                };
                let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
                    continue;
                };
                let title = val
                    .get("DisplayName")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let loc = val
                    .get("InstallLocation")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let exe_rel = val
                    .get("LaunchExecutable")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if title.is_empty() || loc.is_empty() {
                    continue;
                }
                let install_dir = PathBuf::from(&loc);
                if !install_dir.exists() {
                    continue;
                }
                let exe_path = if !exe_rel.is_empty() {
                    install_dir.join(exe_rel).to_string_lossy().to_string()
                } else {
                    let mut exes = Vec::new();
                    find_candidate_exes(&install_dir, 0, &mut exes);
                    exes.first().cloned().unwrap_or_default()
                };
                detected.push(DetectedGame {
                    source: "epic".into(),
                    title,
                    install_dir: loc,
                    executable_path: exe_path,
                    size_bytes: val.get("InstallSize").and_then(|v| v.as_u64()).unwrap_or(0),
                });
            }
        }
    }

    // 3. Common DRM-free / GOG folders
    for (label, base) in [("gog", r"C:\GOG Games"), ("local", r"C:\Games")] {
        let dir = PathBuf::from(base);
        if !dir.exists() {
            continue;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let title = entry.file_name().to_string_lossy().to_string();
            let mut exes = Vec::new();
            find_candidate_exes(&p, 0, &mut exes);
            if exes.is_empty() {
                continue;
            }
            detected.push(DetectedGame {
                source: label.into(),
                title,
                install_dir: p.to_string_lossy().to_string(),
                executable_path: exes[0].clone(),
                size_bytes: compute_dir_size(&p, 0),
            });
        }
    }

    detected
}

#[tauri::command]
fn verify_file_sha256(
    file_path: String,
    expected_sha256: String,
) -> Result<HashCheckResult, String> {
    let mut file = File::open(file_path.trim()).map_err(|e| format!("Failed to open file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let actual = hex::encode(hasher.finalize());
    let expected = expected_sha256.trim().to_lowercase();
    let matches = expected.is_empty() || actual == expected;
    Ok(HashCheckResult {
        sha256: actual,
        matches,
    })
}

fn sanitize_download_filename(raw: &str, fallback_ext: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .collect();
    let trimmed = cleaned.trim_matches('.').to_string();
    if trimmed.is_empty() {
        format!("package.{fallback_ext}")
    } else if !trimmed.contains('.') {
        format!("{trimmed}.{fallback_ext}")
    } else {
        trimmed
    }
}

fn extract_filename_from_content_disposition(header: &str) -> Option<String> {
    for part in header.split(';') {
        let p = part.trim();
        if let Some(rest) = p.strip_prefix("filename=") {
            let unquoted = rest.trim().trim_matches('"').trim_matches('\'');
            if !unquoted.is_empty() {
                return Some(unquoted.to_string());
            }
        }
    }
    None
}

fn is_zip_magic(path: &Path) -> bool {
    let Ok(mut f) = File::open(path) else {
        return false;
    };
    let mut header = [0u8; 4];
    if io::Read::read_exact(&mut f, &mut header).is_err() {
        return false;
    }
    header == [0x50, 0x4b, 0x03, 0x04] || header == [0x50, 0x4b, 0x05, 0x06]
}

#[tauri::command]
async fn install_game_package(
    app: AppHandle,
    registry: State<'_, LauncherRegistry>,
    game_id: String,
    download_url: String,
    install_dir: String,
    expected_sha256: Option<String>,
) -> Result<String, String> {
    let is_local_dev = download_url.starts_with("http://localhost:")
        || download_url.starts_with("http://127.0.0.1:");
    if !download_url.starts_with("https://") && !is_local_dev {
        return Err("Only HTTPS package URLs are allowed in EXALT Launcher.".into());
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    let paused_flag = Arc::new(AtomicBool::new(false));
    registry
        .downloads
        .lock()
        .map_err(|_| "Registry lock error")?
        .insert(
            game_id.clone(),
            DownloadState {
                cancel: cancel_flag.clone(),
                paused: paused_flag.clone(),
            },
        );

    let cleanup_registry = || {
        if let Ok(mut map) = registry.downloads.lock() {
            map.remove(&game_id);
        }
    };

    let dest_dir = PathBuf::from(&install_dir);
    if let Err(e) = fs::create_dir_all(&dest_dir) {
        cleanup_registry();
        return Err(format!("Failed to create install dir: {e}"));
    }

    let client = match reqwest::Client::builder()
        .user_agent("EXALT-Launcher/0.5.0")
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            cleanup_registry();
            return Err(e.to_string());
        }
    };

    let resp = match client.get(&download_url).send().await {
        Ok(r) => r,
        Err(e) => {
            cleanup_registry();
            return Err(format!("Download request failed: {e}"));
        }
    };

    if !resp.status().is_success() {
        let code = resp.status();
        cleanup_registry();
        return Err(format!("Server returned HTTP {code}"));
    }

    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if content_type.contains("text/html") {
        cleanup_registry();
        return Err("Rejected: URL returned an HTML webpage instead of a game package.".into());
    }

    let header_sha = resp
        .headers()
        .get("x-exalt-sha256")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s.len() == 64);

    let cd_filename = resp
        .headers()
        .get("content-disposition")
        .and_then(|v| v.to_str().ok())
        .and_then(extract_filename_from_content_disposition);

    let url_path_name = download_url
        .split('?')
        .next()
        .and_then(|s| s.rsplit('/').next())
        .filter(|s| s.contains('.') && !s.eq_ignore_ascii_case("download"))
        .map(|s| s.to_string());

    let raw_filename = cd_filename
        .or(url_path_name)
        .unwrap_or_else(|| format!("{game_id}.zip"));
    let safe_filename = sanitize_download_filename(&raw_filename, "zip");
    let target_file = ensure_safe_install_path(&dest_dir, Path::new(&safe_filename))
        .unwrap_or_else(|_| dest_dir.join(format!("{game_id}.download.bin")));

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    let mut file = match File::create(&target_file) {
        Ok(f) => f,
        Err(e) => {
            cleanup_registry();
            return Err(e.to_string());
        }
    };
    let mut hasher = Sha256::new();
    let mut stream = resp.bytes_stream();

    while let Some(chunk) = stream.next().await {
        while paused_flag.load(Ordering::Relaxed) {
            if cancel_flag.load(Ordering::Relaxed) {
                let _ = fs::remove_file(&target_file);
                cleanup_registry();
                return Err("Download cancelled by user.".into());
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        if cancel_flag.load(Ordering::Relaxed) {
            let _ = fs::remove_file(&target_file);
            cleanup_registry();
            return Err("Download cancelled by user.".into());
        }
        let bytes = match chunk {
            Ok(b) => b,
            Err(e) => {
                let _ = fs::remove_file(&target_file);
                cleanup_registry();
                return Err(format!("Stream error: {e}"));
            }
        };
        if let Err(e) = file.write_all(&bytes) {
            let _ = fs::remove_file(&target_file);
            cleanup_registry();
            return Err(e.to_string());
        }
        hasher.update(&bytes);
        downloaded += bytes.len() as u64;

        let _ = app.emit(
            "download-progress",
            DownloadProgress {
                game_id: game_id.clone(),
                downloaded_bytes: downloaded,
                total_bytes,
                status: "downloading".into(),
            },
        );
    }

    if let Err(e) = file.flush() {
        cleanup_registry();
        return Err(e.to_string());
    }
    drop(file);

    let _ = app.emit(
        "download-progress",
        DownloadProgress {
            game_id: game_id.clone(),
            downloaded_bytes: downloaded,
            total_bytes: total_bytes.max(downloaded),
            status: "verifying".into(),
        },
    );

    let digest = hex::encode(hasher.finalize());
    let expected = expected_sha256
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .or(header_sha);

    if let Some(exp) = expected {
        if digest != exp {
            let _ = fs::remove_file(&target_file);
            cleanup_registry();
            return Err("SHA-256 verification failed. Package removed for safety.".into());
        }
    }

    let lower_name = safe_filename.to_lowercase();
    let should_extract_zip = lower_name.ends_with(".zip") || is_zip_magic(&target_file);

    if should_extract_zip {
        let _ = app.emit(
            "download-progress",
            DownloadProgress {
                game_id: game_id.clone(),
                downloaded_bytes: downloaded,
                total_bytes: total_bytes.max(downloaded),
                status: "extracting".into(),
            },
        );

        let zip_file = match File::open(&target_file) {
            Ok(f) => f,
            Err(e) => {
                cleanup_registry();
                return Err(e.to_string());
            }
        };
        let mut archive = match zip::ZipArchive::new(zip_file) {
            Ok(a) => a,
            Err(e) => {
                let _ = fs::remove_file(&target_file);
                cleanup_registry();
                return Err(format!("Invalid ZIP archive: {e}"));
            }
        };

        for i in 0..archive.len() {
            let mut entry = match archive.by_index(i) {
                Ok(e) => e,
                Err(e) => {
                    cleanup_registry();
                    return Err(e.to_string());
                }
            };
            let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
                continue;
            };
            let out_path = match ensure_safe_install_path(&dest_dir, &rel) {
                Ok(p) => p,
                Err(e) => {
                    cleanup_registry();
                    return Err(e);
                }
            };
            if entry.is_dir() {
                if let Err(e) = fs::create_dir_all(&out_path) {
                    cleanup_registry();
                    return Err(e.to_string());
                }
            } else {
                if let Some(parent) = out_path.parent() {
                    if let Err(e) = fs::create_dir_all(parent) {
                        cleanup_registry();
                        return Err(e.to_string());
                    }
                }
                let mut outfile = match File::create(&out_path) {
                    Ok(f) => f,
                    Err(e) => {
                        cleanup_registry();
                        return Err(e.to_string());
                    }
                };
                if let Err(e) = io::copy(&mut entry, &mut outfile) {
                    cleanup_registry();
                    return Err(e.to_string());
                }
            }
        }
        let _ = fs::remove_file(&target_file);
    }

    cleanup_registry();
    Ok(digest)
}

#[tauri::command]
fn pause_download(registry: State<'_, LauncherRegistry>, game_id: String) {
    if let Ok(map) = registry.downloads.lock() {
        if let Some(st) = map.get(&game_id) {
            st.paused.store(true, Ordering::Relaxed);
        }
    }
}

#[tauri::command]
fn resume_download(registry: State<'_, LauncherRegistry>, game_id: String) {
    if let Ok(map) = registry.downloads.lock() {
        if let Some(st) = map.get(&game_id) {
            st.paused.store(false, Ordering::Relaxed);
        }
    }
}

#[tauri::command]
fn cancel_download(registry: State<'_, LauncherRegistry>, game_id: String) {
    if let Ok(map) = registry.downloads.lock() {
        if let Some(st) = map.get(&game_id) {
            st.cancel.store(true, Ordering::Relaxed);
        }
    }
}

#[tauri::command]
fn launch_game_with_options(
    registry: State<'_, LauncherRegistry>,
    game_id: String,
    executable_path: String,
    launch_args: Option<String>,
    working_dir: Option<String>,
) -> Result<u32, String> {
    let path = PathBuf::from(executable_path.trim());
    if !path.exists() || !path.is_file() {
        return Err("Game executable not found. Use 'Locate game' to update its path.".into());
    }
    let work_dir = match working_dir {
        Some(w) if !w.trim().is_empty() && PathBuf::from(&w).is_dir() => PathBuf::from(w),
        _ => path
            .parent()
            .ok_or("Invalid executable directory.")?
            .to_path_buf(),
    };

    let mut cmd = Command::new(&path);
    cmd.current_dir(&work_dir);
    if let Some(raw_args) = launch_args {
        // Basic whitespace tokenization without invoking a shell interpreter (prevents shell injection)
        for token in raw_args.split_whitespace() {
            cmd.arg(token);
        }
    }

    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch executable: {e}"))?;
    let pid = child.id();
    if let Ok(mut map) = registry.running.lock() {
        map.insert(
            game_id,
            RunningGame {
                pid,
                started_at: Instant::now(),
            },
        );
    }
    Ok(pid)
}

#[tauri::command]
fn launch_game(
    registry: State<'_, LauncherRegistry>,
    executable_path: String,
) -> Result<u32, String> {
    launch_game_with_options(registry, "quick".into(), executable_path, None, None)
}

#[tauri::command]
fn poll_running_games(registry: State<'_, LauncherRegistry>) -> Vec<RunningStatus> {
    let mut out = Vec::new();
    let has_running = registry
        .running
        .lock()
        .map(|m| !m.is_empty())
        .unwrap_or(false);
    if !has_running {
        return out;
    }
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All);
    let Ok(mut map) = registry.running.lock() else {
        return out;
    };
    let mut finished = Vec::new();
    for (gid, info) in map.iter() {
        let alive = sys.process(Pid::from_u32(info.pid)).is_some();
        out.push(RunningStatus {
            game_id: gid.clone(),
            pid: info.pid,
            elapsed_seconds: info.started_at.elapsed().as_secs(),
            alive,
        });
        if !alive {
            finished.push(gid.clone());
        }
    }
    for gid in finished {
        map.remove(&gid);
    }
    out
}

#[tauri::command]
fn stop_game(registry: State<'_, LauncherRegistry>, game_id: String) -> Result<(), String> {
    let pid = {
        let Ok(mut map) = registry.running.lock() else {
            return Err("Registry lock error".into());
        };
        map.remove(&game_id).map(|g| g.pid)
    };
    let Some(pid) = pid else {
        return Ok(());
    };
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All);
    if let Some(proc_info) = sys.process(Pid::from_u32(pid)) {
        proc_info.kill();
    }
    Ok(())
}

#[tauri::command]
fn create_desktop_shortcut(
    game_name: String,
    executable_path: String,
    working_dir: Option<String>,
    launch_args: Option<String>,
) -> Result<String, String> {
    let clean_name: String = game_name
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-' || *c == '_')
        .take(48)
        .collect();
    if clean_name.trim().is_empty() {
        return Err("Invalid shortcut name.".into());
    }
    let exe = PathBuf::from(executable_path.trim());
    if !exe.exists() {
        return Err("Executable path does not exist.".into());
    }
    let work = working_dir
        .filter(|w| !w.trim().is_empty())
        .unwrap_or_else(|| {
            exe.parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()
        });
    let args = launch_args.unwrap_or_default().replace('\'', "''");
    let exe_str = exe.to_string_lossy().replace('\'', "''");
    let work_str = work.replace('\'', "''");

    #[cfg(target_os = "windows")]
    {
        let script = format!(
            "$ws = New-Object -ComObject WScript.Shell; $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '{}.lnk'; $sc = $ws.CreateShortcut($lnk); $sc.TargetPath = '{}'; $sc.WorkingDirectory = '{}'; $sc.Arguments = '{}'; $sc.Save(); Write-Output $lnk",
            clean_name.trim(),
            exe_str,
            work_str,
            args
        );
        let output = Command::new("powershell")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ])
            .output()
            .map_err(|e| format!("Failed to create shortcut: {e}"))?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string());
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (exe_str, work_str, args);
        Err("Desktop shortcuts (.lnk) are supported on Windows.".into())
    }
}

#[tauri::command]
fn uninstall_game(install_dir: String) -> Result<(), String> {
    let path = PathBuf::from(&install_dir);
    if path.exists() {
        fs::remove_dir_all(&path).map_err(|e| format!("Failed to remove directory: {e}"))?;
    }
    Ok(())
}

#[derive(Serialize)]
struct DiscordRpcResult {
    connected: bool,
    message: String,
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let is_local_dev =
        trimmed.starts_with("http://localhost:") || trimmed.starts_with("http://127.0.0.1:");
    if !trimmed.starts_with("https://") && !is_local_dev {
        return Err("Only HTTPS sign-in links can be opened.".into());
    }
    open_external_url_platform(trimmed)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FirebaseLoginResult {
    id_token: String,
    uid: String,
    email: String,
    display_name: String,
    photo_url: String,
}

#[derive(Deserialize)]
struct GoogleTokenResponse {
    #[serde(rename = "idToken")]
    id_token: String,
}

#[derive(Deserialize)]
struct FirebaseSignInResponse {
    #[serde(rename = "idToken")]
    id_token: String,
    #[serde(rename = "refreshToken")]
    refresh_token: String,
    #[serde(rename = "localId")]
    uid: String,
    email: Option<String>,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    #[serde(rename = "photoUrl")]
    photo_url: Option<String>,
}

#[derive(Deserialize)]
struct FirebaseRefreshResponse {
    #[serde(rename = "id_token")]
    id_token: String,
    #[serde(rename = "refresh_token")]
    refresh_token: String,
    #[serde(rename = "user_id")]
    uid: String,
}

enum OAuthCallback {
    Ignore,
    Code(String),
    Cancelled,
    Failed(String),
}

fn parse_oauth_callback(request_line: &str, expected_state: &str) -> OAuthCallback {
    let mut parts = request_line.split_whitespace();
    if parts.next() != Some("GET") {
        return OAuthCallback::Ignore;
    }
    let Some(path_and_query) = parts.next() else {
        return OAuthCallback::Ignore;
    };
    let Ok(callback_url) = Url::parse(&format!("http://127.0.0.1{path_and_query}")) else {
        return OAuthCallback::Ignore;
    };
    if callback_url.path() != "/" {
        return OAuthCallback::Ignore;
    }
    let query: HashMap<_, _> = callback_url.query_pairs().into_owned().collect();
    if query.get("state").map(String::as_str) != Some(expected_state) {
        return OAuthCallback::Ignore;
    }
    if query.get("error").map(String::as_str) == Some("access_denied") {
        return OAuthCallback::Cancelled;
    }
    if let Some(error) = query.get("error") {
        return OAuthCallback::Failed(format!("Google sign-in failed: {error}"));
    }
    match query.get("code") {
        Some(code) if !code.is_empty() => OAuthCallback::Code(code.clone()),
        _ => OAuthCallback::Failed("Google did not return an authorization code.".into()),
    }
}

async fn respond_to_oauth_callback(
    stream: &mut tokio::net::TcpStream,
    status: &str,
    message: &str,
) -> Result<(), String> {
    let body = format!(
        "<!doctype html><html><meta charset=\"utf-8\"><title>EXALT sign-in</title>\
         <body style=\"font-family:system-ui;background:#090b0e;color:#f1f3f5;display:grid;\
         place-items:center;min-height:90vh\"><main><h1>EXALT</h1><p>{message}</p>\
         <p>You can close this browser tab and return to EXALT.</p></main></body></html>"
    );
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
    stream
        .write_all(response.as_bytes())
        .await
        .map_err(|error| format!("Could not complete the sign-in callback: {error}"))?;
    Ok(())
}

fn firebase_refresh_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(
        FIREBASE_REFRESH_CREDENTIAL_SERVICE,
        FIREBASE_REFRESH_CREDENTIAL_USER,
    )
    .map_err(|error| format!("Windows Credential Manager is unavailable: {error}"))
}

#[tauri::command]
fn store_firebase_refresh_token(refresh_token: String) -> Result<(), String> {
    let refresh_token = refresh_token.trim();
    if refresh_token.len() < 20 || refresh_token.len() > 4096 {
        return Err("The received Firebase session credential is invalid.".into());
    }
    firebase_refresh_entry()?
        .set_password(refresh_token)
        .map_err(|error| {
            format!("Could not save the session in Windows Credential Manager: {error}")
        })
}

#[tauri::command]
async fn google_oauth_login(
    state: String,
    code_verifier: String,
    server_url: String,
) -> Result<FirebaseLoginResult, String> {
    let client_id = env!("EXALT_GOOGLE_OAUTH_CLIENT_ID").trim();
    eprintln!(
        "EXALT OAuth diagnostic: client ID present = {}, length = {}",
        !client_id.is_empty(),
        client_id.len()
    );
    let firebase_api_key = env!("EXALT_FIREBASE_API_KEY").trim();
    if client_id.is_empty() || !client_id.ends_with(".apps.googleusercontent.com") {
        return Err("Set EXALT_GOOGLE_OAUTH_CLIENT_ID to the Google OAuth desktop client ID, then rebuild EXALT.".into());
    }
    if firebase_api_key.is_empty() {
        return Err("Firebase API key is missing. Configure the Firebase client settings and rebuild EXALT.".into());
    }
    if !(32..=128).contains(&state.len())
        || !state
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        || !(43..=128).contains(&code_verifier.len())
        || !code_verifier.bytes().all(|byte| {
            byte.is_ascii_alphanumeric()
                || byte == b'-'
                || byte == b'_'
                || byte == b'.'
                || byte == b'~'
        })
    {
        return Err("Invalid OAuth state or PKCE verifier.".into());
    }

    let backend_base = Url::parse(server_url.trim()).map_err(|_| {
        "The EXALT API URL is invalid. Please update the launcher and try again.".to_string()
    })?;
    let local_backend = backend_base.scheme() == "http"
        && matches!(
            backend_base.host_str(),
            Some("localhost") | Some("127.0.0.1")
        );
    if (backend_base.scheme() != "https" && !local_backend)
        || backend_base.host_str().is_none()
        || !backend_base.username().is_empty()
        || backend_base.password().is_some()
        || backend_base.path() != "/"
        || backend_base.query().is_some()
        || backend_base.fragment().is_some()
    {
        return Err("The EXALT API URL must use HTTPS.".into());
    }
    let exchange_url = backend_base
        .join("/api/launcher/auth/google/exchange")
        .map_err(|_| "Could not prepare the secure EXALT sign-in request.".to_string())?;

    let code_challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(code_verifier.as_bytes()));
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|error| format!("Could not start the secure local sign-in callback: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Could not determine the sign-in callback port: {error}"))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/");

    let mut auth_url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
        .map_err(|error| format!("Could not prepare Google sign-in: {error}"))?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", "openid email profile")
        .append_pair("state", &state)
        .append_pair("code_challenge", &code_challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("prompt", "select_account");
    open_external_url(auth_url.to_string())?;

    let deadline = tokio::time::Instant::now() + Duration::from_secs(300);
    let authorization_code = loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err("Google sign-in timed out. Please try again.".into());
        }
        let (mut stream, address) = tokio::time::timeout(remaining, listener.accept())
            .await
            .map_err(|_| "Google sign-in timed out. Please try again.".to_string())?
            .map_err(|error| format!("Could not receive the sign-in callback: {error}"))?;
        if !address.ip().is_loopback() {
            continue;
        }
        let mut request = [0u8; 8192];
        let read_len =
            match tokio::time::timeout(Duration::from_secs(10), stream.read(&mut request)).await {
                Ok(Ok(length)) if length > 0 => length,
                _ => continue,
            };
        let request = String::from_utf8_lossy(&request[..read_len]);
        let request_line = request.lines().next().unwrap_or_default();
        match parse_oauth_callback(request_line, &state) {
            OAuthCallback::Ignore => {
                let _ = respond_to_oauth_callback(
                    &mut stream,
                    "400 Bad Request",
                    "This callback is not for EXALT.",
                )
                .await;
            }
            OAuthCallback::Code(code) => {
                respond_to_oauth_callback(&mut stream, "200 OK", "Sign-in complete.").await?;
                break code;
            }
            OAuthCallback::Cancelled => {
                respond_to_oauth_callback(&mut stream, "200 OK", "Sign-in was cancelled.").await?;
                return Err("Google sign-in was cancelled.".into());
            }
            OAuthCallback::Failed(error) => {
                respond_to_oauth_callback(
                    &mut stream,
                    "400 Bad Request",
                    "Sign-in could not be completed.",
                )
                .await?;
                return Err(error);
            }
        }
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| format!("Could not initialize secure sign-in: {error}"))?;
    let token_response = client
        .post(exchange_url)
        .json(&serde_json::json!({
            "authorizationCode": authorization_code,
            "codeVerifier": code_verifier,
            "redirectUri": redirect_uri,
        }))
        .send()
        .await
        .map_err(|_| {
            "Could not reach EXALT to complete Google sign-in. Check your network and try again."
                .to_string()
        })?;
    if !token_response.status().is_success() {
        let status = token_response.status();
        let body = token_response
            .text()
            .await
            .map_err(|_| "EXALT returned an unreadable sign-in error.".to_string())?;

        return Err(format!(
            "EXALT Google sign-in exchange failed (HTTP {}): {}",
            status, body
        ));
    }
    let google_tokens: GoogleTokenResponse = token_response
        .json()
        .await
        .map_err(|_| "Google returned an invalid sign-in response.".to_string())?;

    let firebase_response = client
            .post(format!(
                "https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key={firebase_api_key}"
            ))
            .json(&serde_json::json!({
                "postBody": format!("id_token={}&providerId=google.com", url::form_urlencoded::byte_serialize(google_tokens.id_token.as_bytes()).collect::<String>()),
                "requestUri": redirect_uri,
                "returnIdpCredential": true,
                "returnSecureToken": true
            }))
            .send()
            .await
            .map_err(|_| "Could not reach Firebase to finish account sign-in. Check your network and try again.".to_string())?;
    if !firebase_response.status().is_success() {
        return Err("Firebase rejected Google sign-in. Verify that Google is enabled as a provider in Firebase Authentication.".into());
    }
    let firebase_user: FirebaseSignInResponse = firebase_response
        .json()
        .await
        .map_err(|_| "Firebase returned an invalid authentication response.".to_string())?;

    firebase_refresh_entry()?
        .set_password(&firebase_user.refresh_token)
        .map_err(|error| {
            format!("Could not securely save your session in Windows Credential Manager: {error}")
        })?;

    Ok(FirebaseLoginResult {
        id_token: firebase_user.id_token,
        uid: firebase_user.uid,
        email: firebase_user.email.unwrap_or_default(),
        display_name: firebase_user
            .display_name
            .unwrap_or_else(|| "EXALT Player".into()),
        photo_url: firebase_user.photo_url.unwrap_or_default(),
    })
}

#[tauri::command]
async fn refresh_firebase_id_token() -> Result<FirebaseLoginResult, String> {
    let api_key = env!("EXALT_FIREBASE_API_KEY").trim();
    if api_key.is_empty() {
        return Err("Firebase API key is missing. Configure the Firebase client settings and rebuild EXALT.".into());
    }
    let entry = firebase_refresh_entry()?;
    let refresh_token = entry.get_password().map_err(|error| match error {
        keyring::Error::NoEntry => "No saved Google session.".into(),
        _ => {
            format!("Could not read the saved session from Windows Credential Manager: {error}")
        }
    })?;
    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| format!("Could not initialize Firebase session refresh: {error}"))?
        .post(format!(
            "https://securetoken.googleapis.com/v1/token?key={api_key}"
        ))
        .form(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.as_str()),
        ])
        .send()
        .await
        .map_err(|_| {
            "Could not reach Firebase to refresh your session. Check your network.".to_string()
        })?;
    if !response.status().is_success() {
        return Err("Your saved Google session expired. Please sign in again.".into());
    }
    let refreshed: FirebaseRefreshResponse = response
        .json()
        .await
        .map_err(|_| "Firebase returned an invalid session refresh response.".to_string())?;
    entry
        .set_password(&refreshed.refresh_token)
        .map_err(|error| format!("Could not update your saved session securely: {error}"))?;
    Ok(FirebaseLoginResult {
        id_token: refreshed.id_token,
        uid: refreshed.uid,
        email: String::new(),
        display_name: String::new(),
        photo_url: String::new(),
    })
}

#[tauri::command]
fn clear_firebase_session() -> Result<(), String> {
    let entry = firebase_refresh_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Could not remove the saved session from Windows Credential Manager: {error}"
        )),
    }
}

fn open_external_url_platform(trimmed: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
fn update_discord_presence(
    registry: State<'_, LauncherRegistry>,
    client_id: Option<String>,
    details: String,
    state_text: String,
    start_timestamp: Option<u64>,
    large_image_text: Option<String>,
) -> DiscordRpcResult {
    let provided: String = client_id
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_digit())
        .take(32)
        .collect();
    let clean_id = if provided.len() >= 15 {
        provided
    } else {
        EXALT_DISCORD_APP_ID.to_string()
    };

    let Ok(mut guard) = registry.discord.lock() else {
        return DiscordRpcResult {
            connected: false,
            message: "Discord IPC lock unavailable.".into(),
        };
    };

    let needs_reconnect = match guard.as_ref() {
        Some(rpc) => rpc.client_id.as_deref() != Some(clean_id.as_str()) || rpc.stream.is_none(),
        None => true,
    };

    if needs_reconnect {
        let Some(mut stream) = open_discord_ipc_socket() else {
            *guard = None;
            return DiscordRpcResult {
                connected: false,
                message: "Discord desktop app is not running.".into(),
            };
        };
        let handshake = serde_json::json!({
            "v": 1,
            "client_id": clean_id,
        });
        if write_discord_packet(&mut stream, 0, &handshake).is_err() {
            *guard = None;
            return DiscordRpcResult {
                connected: false,
                message: "Failed to handshake with Discord.".into(),
            };
        }
        read_discord_packet_nonfatal(&mut stream);
        *guard = Some(DiscordRpcState {
            client_id: Some(clean_id.clone()),
            stream: Some(stream),
        });
    }

    let now_sec = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let ts_start = start_timestamp.unwrap_or(now_sec);
    let safe_details: String = details.chars().take(128).collect();
    let safe_state: String = state_text.chars().take(128).collect();
    let safe_large: String = large_image_text
        .unwrap_or_else(|| "EXALT Launcher".into())
        .chars()
        .take(128)
        .collect();
    let nonce = format!("gl_{}_{}", std::process::id(), now_sec);

    let activity_frame = serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": std::process::id(),
            "activity": {
                "type": 0,
                "details": safe_details,
                "state": safe_state,
                "timestamps": {
                    "start": ts_start
                },
                "assets": {
                    "large_text": safe_large
                }
            }
        },
        "nonce": nonce
    });

    if let Some(rpc) = guard.as_mut() {
        if let Some(stream) = rpc.stream.as_mut() {
            if write_discord_packet(stream, 1, &activity_frame).is_ok() {
                read_discord_packet_nonfatal(stream);
                return DiscordRpcResult {
                    connected: true,
                    message: format!("Rich Presence updated: {safe_details}"),
                };
            }
        }
    }

    *guard = None;
    DiscordRpcResult {
        connected: false,
        message: "Disconnected from Discord desktop client.".into(),
    }
}

#[tauri::command]
fn clear_discord_presence(registry: State<'_, LauncherRegistry>) -> DiscordRpcResult {
    let Ok(mut guard) = registry.discord.lock() else {
        return DiscordRpcResult {
            connected: false,
            message: "Discord IPC lock unavailable.".into(),
        };
    };
    if let Some(rpc) = guard.as_mut() {
        if let Some(stream) = rpc.stream.as_mut() {
            let now_sec = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();
            let clear_frame = serde_json::json!({
                "cmd": "SET_ACTIVITY",
                "args": {
                    "pid": std::process::id(),
                    "activity": serde_json::Value::Null
                },
                "nonce": format!("gl_clr_{now_sec}")
            });
            let _ = write_discord_packet(stream, 1, &clear_frame);
            read_discord_packet_nonfatal(stream);
        }
    }
    *guard = None;
    DiscordRpcResult {
        connected: false,
        message: "Discord Rich Presence cleared.".into(),
    }
}

fn main() {
    tauri::Builder::default()
        .manage(LauncherRegistry::default())
        .invoke_handler(tauri::generate_handler![
            get_available_disk_space,
            pick_executable_file,
            pick_game_folder,
            verify_executable_exists,
            inspect_game_folder,
            detect_installed_store_games,
            verify_file_sha256,
            install_game_package,
            pause_download,
            resume_download,
            cancel_download,
            launch_game,
            launch_game_with_options,
            poll_running_games,
            stop_game,
            create_desktop_shortcut,
            uninstall_game,
            open_external_url,
            google_oauth_login,
            refresh_firebase_id_token,
            store_firebase_refresh_token,
            clear_firebase_session,
            update_discord_presence,
            clear_discord_presence
        ])
        .run(tauri::generate_context!())
        .expect("error while running EXALT Launcher");
}

#[cfg(test)]
mod auth_tests {
    use super::{parse_oauth_callback, OAuthCallback};

    #[test]
    fn accepts_only_callback_with_matching_state() {
        assert!(matches!(
            parse_oauth_callback(
                "GET /?code=authorization-code&state=matching-state HTTP/1.1",
                "matching-state"
            ),
            OAuthCallback::Code(code) if code == "authorization-code"
        ));
        assert!(matches!(
            parse_oauth_callback(
                "GET /?code=authorization-code&state=other-state HTTP/1.1",
                "matching-state"
            ),
            OAuthCallback::Ignore
        ));
        assert!(matches!(
            parse_oauth_callback(
                "GET /unexpected?code=authorization-code&state=matching-state HTTP/1.1",
                "matching-state"
            ),
            OAuthCallback::Ignore
        ));
    }

    #[test]
    fn recognizes_user_cancellation() {
        assert!(matches!(
            parse_oauth_callback(
                "GET /?error=access_denied&state=matching-state HTTP/1.1",
                "matching-state"
            ),
            OAuthCallback::Cancelled
        ));
    }
}
