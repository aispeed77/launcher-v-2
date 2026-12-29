use serde_json::Value;
use std::fs;
use std::path::PathBuf;

fn main() {
    tauri_build::build();

    println!("cargo:rerun-if-env-changed=EXALT_GOOGLE_OAUTH_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=EXALT_FIREBASE_API_KEY");
    println!("cargo:rerun-if-env-changed=EXALT_FIREBASE_PROJECT_ID");

    let config_path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../firebase-applet-config.json");
    println!("cargo:rerun-if-changed={}", config_path.display());
    let config: Value = fs::read_to_string(config_path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or(Value::Null);

    let public_config = [
        ("EXALT_FIREBASE_API_KEY", "apiKey"),
        ("EXALT_FIREBASE_PROJECT_ID", "projectId"),
    ];
    let release_build = std::env::var("PROFILE")
        .map(|profile| profile == "release")
        .unwrap_or(false);
    let mut firebase_api_key = String::new();
    let mut firebase_project_id = String::new();
    for (env_key, config_key) in public_config {
        let value = std::env::var(env_key)
            .ok()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| {
                config
                    .get(config_key)
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            })
            .unwrap_or_default();
        if env_key == "EXALT_FIREBASE_API_KEY" {
            firebase_api_key = value.clone();
        } else {
            firebase_project_id = value.clone();
        }
        println!("cargo:rustc-env={env_key}={value}");
    }
    let oauth_client_id = std::env::var("EXALT_GOOGLE_OAUTH_CLIENT_ID")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_default();
    if release_build {
        if !oauth_client_id.ends_with(".apps.googleusercontent.com") {
            panic!("Set EXALT_GOOGLE_OAUTH_CLIENT_ID to the Google Desktop OAuth client ID before creating a release build.");
        }
        if firebase_api_key.is_empty() || firebase_project_id.is_empty() {
            panic!("Firebase API key and project ID are required for a release build.");
        }
    }
    println!("cargo:rustc-env=EXALT_GOOGLE_OAUTH_CLIENT_ID={oauth_client_id}");
}
