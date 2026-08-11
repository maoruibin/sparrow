use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const SETTINGS_DIR: &str = ".mdlite";
const SETTINGS_FILE: &str = "config.json";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    name: String,
    path: String,
    is_dir: bool,
    children: Option<Vec<FileEntry>>,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    recent_files: Vec<String>,
    theme: Option<String>,
    sidebar_visible: Option<bool>,
}

fn settings_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(SETTINGS_DIR).join(SETTINGS_FILE)
}

#[tauri::command]
fn get_settings() -> Settings {
    let path = settings_path();
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(s) = serde_json::from_str(&text) {
            return s;
        }
    }
    Settings::default()
}

#[tauri::command]
fn save_settings(settings: Settings) -> Result<(), String> {
    let dir = settings_path().parent().unwrap().to_path_buf();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(settings_path(), text).map_err(|e| e.to_string())
}

fn should_ignore(name: &str, is_dir: bool) -> bool {
    if name.starts_with('.') {
        return true;
    }
    if !is_dir {
        return false;
    }
    matches!(name, "node_modules" | "target" | "dist" | "build" | ".git")
}

fn scan_dir(dir: &Path) -> Vec<FileEntry> {
    let mut entries = vec![];
    if let Ok(read) = fs::read_dir(dir) {
        for item in read.flatten() {
            let name = item.file_name().to_string_lossy().to_string();
            let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if should_ignore(&name, is_dir) {
                continue;
            }
            let path = item.path();
            let children = if is_dir {
                Some(scan_dir(&path))
            } else {
                None
            };
            entries.push(FileEntry {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir,
                children,
            });
        }
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries
}

#[tauri::command]
fn open_directory(path: String) -> Result<FileEntry, String> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err(format!("不是目录: {path}"));
    }
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    Ok(FileEntry {
        name,
        path: p.to_string_lossy().to_string(),
        is_dir: true,
        children: Some(scan_dir(&p)),
    })
}

fn read_text_file_impl(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let text = String::from_utf8(bytes)
        .map_err(|_| "文件不是 UTF-8 编码".to_string())?;
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    read_text_file_impl(Path::new(&path))
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(Path::new(&path), content).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_text_file(parent: String, name: String) -> Result<String, String> {
    let mut path = PathBuf::from(&parent).join(&name);
    if path.extension().is_none() {
        path.set_extension("md");
    }
    if path.exists() {
        return Err(format!("文件已存在: {}", path.display()));
    }
    fs::write(&path, "").map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn create_directory(parent: String, name: String) -> Result<String, String> {
    let path = PathBuf::from(&parent).join(&name);
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn rename_path(path: String, new_name: String) -> Result<String, String> {
    let old = PathBuf::from(&path);
    let parent = old.parent().ok_or("无法获取父目录")?;
    let new_path = parent.join(&new_name);
    fs::rename(&old, &new_path).map_err(|e| e.to_string())?;
    Ok(new_path.to_string_lossy().to_string())
}

#[tauri::command]
fn delete_path(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if p.is_dir() {
        fs::remove_dir_all(&p).map_err(|e| e.to_string())
    } else {
        fs::remove_file(&p).map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn get_home_dir() -> String {
    std::env::var("HOME").unwrap_or_default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            open_directory,
            read_text_file,
            write_text_file,
            create_text_file,
            create_directory,
            rename_path,
            delete_path,
            get_home_dir
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
