mod jsonfmt;
mod jsonsearch;
mod logger;

use base64::{engine::general_purpose, Engine as _};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use s3::bucket::Bucket;
use s3::creds::Credentials;
use s3::region::Region;
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuItem, Submenu};

pub(crate) const SETTINGS_DIR: &str = ".sparrow";
const SETTINGS_FILE: &str = "config.json";

/// 记录 Result 型 command（旁路，不影响业务）：自动计时 + 拆 Ok/Err，原值返回。
#[macro_export]
macro_rules! logged_result {
    ($op:expr, $project:expr, $input:expr, $body:expr) => {{
        let __start = std::time::Instant::now();
        let __op = $op;
        let __project = $project;
        let __input = $input;
        let __result = $body;
        crate::logger::log_result(__op, __project, __input, &__result, __start.elapsed().as_millis());
        __result
    }};
}

/// 记录直接返回值型 command（Vec / 简单值）
#[macro_export]
macro_rules! logged_value {
    ($op:expr, $project:expr, $input:expr, $body:expr) => {{
        let __start = std::time::Instant::now();
        let __op = $op;
        let __project = $project;
        let __input = $input;
        let __result = $body;
        crate::logger::log_value(__op, __project, __input, &__result, __start.elapsed().as_millis());
        __result
    }};
}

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
    open_docs: Vec<String>,
    active_path: Option<String>,
    #[serde(default)]
    workspace_dir: Option<String>,
    #[serde(default)]
    default_open_mode: Option<String>,
    #[serde(default)]
    split_ratio: Option<f64>,
    #[serde(default)]
    plain_text_wrap: Option<bool>,
    // 下面四项曾漏在结构体外，导致设置页改动存盘即丢（serde 静默忽略未知字段）
    #[serde(default)]
    line_numbers: Option<bool>,
    #[serde(default)]
    tab_size: Option<u32>,
    #[serde(default)]
    editor_wrap: Option<bool>,
    #[serde(default)]
    new_file_type: Option<String>,
    #[serde(default)]
    auto_save: Option<String>,
    #[serde(default)]
    auto_save_delay: Option<u32>,
    #[serde(default)]
    content_width: Option<String>,
    #[serde(default)]
    new_file_menu_enabled: Option<bool>,
    #[serde(default)]
    new_file_types: Vec<String>,
    #[serde(default)]
    image_host: ImageHostConfig,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    path: String,
    content: String,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImageHostConfig {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    provider: String,
    #[serde(default)]
    region: String,
    #[serde(default)]
    endpoint: String,
    #[serde(default)]
    access_key_id: String,
    #[serde(default)]
    secret_key: String,
    #[serde(default)]
    bucket: String,
    #[serde(default)]
    prefix: String,
    #[serde(default)]
    public_url_base: String,
    #[serde(default)]
    force_path_style: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImageRecord {
    id: String,
    file_name: String,
    url: String,
    uploaded_at: u64,
    source_path: Option<String>,
    size: u64,
}

/// 用户主目录：跨平台（macOS 读 HOME，Windows 读 USERPROFILE），dirs 统一处理。
pub(crate) fn home_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

fn settings_path() -> PathBuf {
    home_dir().join(SETTINGS_DIR).join(SETTINGS_FILE)
}

/// 旧版（MdLite 时代）数据迁移：~/.mdlite → ~/.sparrow（config.json / images.json）。
/// 仅当目标不存在且旧文件存在时拷贝，幂等；启动时调用一次。
/// 改名（MdLite → 麻雀 Sparrow）曾导致用户配置"丢失"（图床配置遗留在旧目录），这里补上迁移。
fn migrate_legacy_data() {
    let old_dir = home_dir().join(".mdlite");
    if !old_dir.is_dir() {
        return;
    }
    let new_dir = home_dir().join(SETTINGS_DIR);
    let mut migrated: Vec<&str> = Vec::new();
    for name in [SETTINGS_FILE, "images.json"] {
        let from = old_dir.join(name);
        let to = new_dir.join(name);
        if !from.is_file() || to.exists() {
            continue;
        }
        let copied = fs::create_dir_all(&new_dir)
            .map_err(|e| e.to_string())
            .and_then(|_| fs::copy(&from, &to).map(|_| ()).map_err(|e| e.to_string()));
        match copied {
            Ok(()) => migrated.push(name),
            Err(e) => eprintln!("[migrate] 迁移 {name} 失败: {e}"),
        }
    }
    if !migrated.is_empty() {
        logger::record(
            "app.migrate",
            None,
            serde_json::json!({ "from": ".mdlite", "items": migrated }),
            serde_json::Value::Null,
            None,
            0,
        );
    }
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

fn do_save_settings(settings: Settings) -> Result<(), String> {
    let dir = settings_path().parent().unwrap().to_path_buf();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(settings_path(), text).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(settings: Settings) -> Result<(), String> {
    // input 故意留空：settings 含图床 secretKey 等敏感字段，不落盘到日志
    logged_result!("settings.save", None, serde_json::json!({}), do_save_settings(settings))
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

fn do_open_directory(path: &str) -> Result<FileEntry, String> {
    let p = PathBuf::from(path);
    if !p.is_dir() {
        return Err(format!("不是目录: {path}"));
    }
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string());
    Ok(FileEntry {
        name,
        path: p.to_string_lossy().to_string(),
        is_dir: true,
        children: Some(scan_dir(&p)),
    })
}

#[tauri::command]
fn open_directory(path: String) -> Result<FileEntry, String> {
    logged_result!("dir.open", Some(path.as_str()), serde_json::json!({}), do_open_directory(&path))
}

fn read_text_file_impl(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let text = String::from_utf8(bytes)
        .map_err(|_| "文件不是 UTF-8 编码".to_string())?;
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let start = std::time::Instant::now();
    let result = read_text_file_impl(Path::new(&path));
    // 只记字节数不落正文：曾把整个文件内容写进日志（50MB 文件 = 50MB 日志行），必须拦住
    let ms = start.elapsed().as_millis();
    match &result {
        Ok(text) => logger::record(
            "file.read",
            Some(path.as_str()),
            serde_json::json!({}),
            serde_json::json!({ "bytes": text.len() }),
            None,
            ms,
        ),
        Err(e) => logger::record(
            "file.read",
            Some(path.as_str()),
            serde_json::json!({}),
            serde_json::Value::Null,
            Some(e.as_str()),
            ms,
        ),
    }
    result
}

// 批量读取多个文件（文件夹打开 / 启动恢复用），读不到的跳过
#[tauri::command]
fn read_text_files(paths: Vec<String>) -> Result<Vec<FileContent>, String> {
    let mut out = Vec::with_capacity(paths.len());
    for p in paths {
        if let Ok(content) = read_text_file_impl(Path::new(&p)) {
            out.push(FileContent { path: p, content });
        }
    }
    Ok(out)
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    logged_result!(
        "file.write",
        Some(path.as_str()),
        serde_json::json!({ "bytes": content.len() }),
        fs::write(Path::new(&path), content).map_err(|e| e.to_string())
    )
}

// ===== JSON 工具：流式格式化 / 内容嗅探校验 / 带路径搜索 =====
// 设计共识：全部走流式扫描（O(深度) 内存），不建 Value 树；字面量逐字节保真。

#[tauri::command]
fn format_json(content: String, indent: Option<usize>) -> Result<String, jsonfmt::JsonError> {
    let start = std::time::Instant::now();
    let result = jsonfmt::format(&content, indent.unwrap_or(4));
    let ms = start.elapsed().as_millis();
    // 用户触发的关键动作，成败都记；input 只放字节数，不落正文
    let input = serde_json::json!({ "bytes": content.len(), "indent": indent });
    match &result {
        Ok(out) => logger::record(
            "json.format",
            None,
            input,
            serde_json::json!({ "bytes": out.len() }),
            None,
            ms,
        ),
        Err(e) => logger::record(
            "json.format",
            None,
            input,
            serde_json::Value::Null,
            Some(&e.message),
            ms,
        ),
    }
    result
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JsonCheck {
    valid: bool,
    error: Option<jsonfmt::JsonError>,
    /// true = 文件超大未做完整校验，仅按首段字节粗判
    skipped: bool,
}

/// 内容嗅探确认：扩展名不是 json 但内容疑似 JSON 时调用，读盘校验。
/// 64MB 以上不整读（避免瞬时内存尖峰），退化为首段粗判。
#[tauri::command]
fn check_json_path(path: String) -> JsonCheck {
    const FULL_CHECK_LIMIT: u64 = 64 * 1024 * 1024;
    let coarse = |valid: bool| JsonCheck { valid, error: None, skipped: true };
    match fs::metadata(&path) {
        Ok(m) if m.len() > FULL_CHECK_LIMIT => {
            let mut f = match fs::File::open(&path) {
                Ok(f) => f,
                Err(_) => return coarse(false),
            };
            let mut buf = vec![0u8; 8192];
            let n = f.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n])
                .trim_start_matches('\u{feff}')
                .trim_start()
                .to_string();
            coarse(head.starts_with('{') || head.starts_with('['))
        }
        Ok(_) => match fs::read_to_string(&path) {
            Err(_) => coarse(false),
            Ok(text) => match jsonfmt::validate(&text) {
                Ok(()) => JsonCheck { valid: true, error: None, skipped: false },
                Err(e) => JsonCheck { valid: false, error: Some(e), skipped: false },
            },
        },
        Err(_) => coarse(false),
    }
}

/// 带路径搜索（内容版）：脏文档 / 未保存文档用。
#[tauri::command]
fn search_json(
    content: String,
    query: String,
    case_sensitive: bool,
    is_regex: bool,
) -> Result<jsonsearch::SearchResult, String> {
    let re = jsonsearch::build_regex(&query, case_sensitive, is_regex)?;
    Ok(jsonsearch::search(&content, &re))
}

/// 带路径搜索（读盘版）：干净且已保存的文档用，免大内容过 IPC。
#[tauri::command]
fn search_json_path(
    path: String,
    query: String,
    case_sensitive: bool,
    is_regex: bool,
) -> Result<jsonsearch::SearchResult, String> {
    let text = read_text_file_impl(Path::new(&path))?;
    let re = jsonsearch::build_regex(&query, case_sensitive, is_regex)?;
    Ok(jsonsearch::search(&text, &re))
}

fn do_create_text_file(parent: &str, name: &str, ext: Option<String>) -> Result<String, String> {
    let mut path = PathBuf::from(parent).join(name);
    // 指定扩展名时强制使用；未指定且无扩展名时默认 .md
    if let Some(e) = ext {
        path.set_extension(e);
    } else if path.extension().is_none() {
        path.set_extension("md");
    }
    if path.exists() {
        return Err(format!("文件已存在: {}", path.display()));
    }
    fs::write(&path, "").map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn create_text_file(parent: String, name: String, ext: Option<String>) -> Result<String, String> {
    logged_result!(
        "file.create",
        Some(parent.as_str()),
        serde_json::json!({ "name": name }),
        do_create_text_file(&parent, &name, ext)
    )
}

#[tauri::command]
fn create_directory(parent: String, name: String) -> Result<String, String> {
    let path = PathBuf::from(&parent).join(&name);
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

fn do_rename_path(path: &str, new_name: &str) -> Result<String, String> {
    let old = PathBuf::from(path);
    let parent = old.parent().ok_or("无法获取父目录")?;
    let new_path = parent.join(new_name);
    fs::rename(&old, &new_path).map_err(|e| e.to_string())?;
    Ok(new_path.to_string_lossy().to_string())
}

#[tauri::command]
fn rename_path(path: String, new_name: String) -> Result<String, String> {
    logged_result!(
        "file.rename",
        Some(path.as_str()),
        serde_json::json!({ "new_name": new_name }),
        do_rename_path(&path, &new_name)
    )
}

fn do_delete_path(path: &str) -> Result<(), String> {
    let p = PathBuf::from(path);
    if p.is_dir() {
        fs::remove_dir_all(&p).map_err(|e| e.to_string())
    } else {
        fs::remove_file(&p).map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn delete_path(path: String) -> Result<(), String> {
    logged_result!("file.delete", Some(path.as_str()), serde_json::json!({}), do_delete_path(&path))
}

#[tauri::command]
fn get_home_dir() -> String {
    home_dir().to_string_lossy().to_string()
}

/// 判断截断的字节串是否是一个合法 UTF-8 字符的前缀。
/// is_likely_binary 只读前 8KB，可能正好把最后一个多字节字符截断，不能据此判为二进制。
fn is_utf8_sequence_prefix(bytes: &[u8]) -> bool {
    let Some(&first) = bytes.first() else {
        return true;
    };
    let expected = match first {
        0x00..=0x7f => 1,
        0xc2..=0xdf => 2,
        0xe0..=0xef => 3,
        0xf0..=0xf4 => 4,
        _ => return false,
    };
    bytes.len() < expected
        && bytes[1..]
            .iter()
            .all(|byte| (0x80..=0xbf).contains(byte))
}

/// 轻量判断文件是否为二进制（含 NUL 字节，或前 8KB 无法 UTF-8 解码）。
/// 读取出错时返回 false，交给后续 read_text_file 报错。
#[tauri::command]
fn is_likely_binary(path: String) -> bool {
    let mut buf = [0u8; 8192];
    let n = match fs::File::open(Path::new(&path)).and_then(|mut f| f.read(&mut buf)) {
        Ok(n) => n,
        Err(_) => return false,
    };
    let data = &buf[..n];
    if data.contains(&0u8) {
        return true;
    }
    match std::str::from_utf8(data) {
        Ok(_) => false,
        Err(err) => {
            let suffix = &data[err.valid_up_to()..];
            !is_utf8_sequence_prefix(suffix)
        }
    }
}

fn sparrow_temp_dir() -> PathBuf {
    std::env::temp_dir().join("sparrow")
}

#[tauri::command]
fn get_temp_dir() -> String {
    sparrow_temp_dir().to_string_lossy().to_string()
}

/// 写入二进制文件（图片等），数据以标准 base64 传输，自动创建父目录。
#[tauri::command]
fn write_binary_file(path: String, data_base64: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let bytes = general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|e| e.to_string())?;
    fs::write(&p, bytes).map_err(|e| e.to_string())
}

/// 读取二进制文件（拖入图片上传等），返回标准 base64。
#[tauri::command]
fn read_binary_file(path: String) -> Result<String, String> {
    let bytes = fs::read(&path).map_err(|e| format!("读取文件失败: {e}"))?;
    Ok(general_purpose::STANDARD.encode(bytes))
}

/// 复制文件到目标位置（另存为时迁移临时图片用），自动创建目标父目录。
#[tauri::command]
fn copy_file(src: String, dst: String) -> Result<(), String> {
    let from = PathBuf::from(&src);
    let to = PathBuf::from(&dst);
    if !from.exists() {
        return Err(format!("源文件不存在: {src}"));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&from, &to).map_err(|e| e.to_string())?;
    Ok(())
}

// ===== 图床：S3 兼容上传 + 图片注册表 =====

fn image_store_path() -> PathBuf {
    home_dir().join(SETTINGS_DIR).join("images.json")
}

fn read_images() -> Vec<ImageRecord> {
    let path = image_store_path();
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(images) = serde_json::from_str(&text) {
            return images;
        }
    }
    Vec::new()
}

fn save_images(images: &[ImageRecord]) -> Result<(), String> {
    let path = image_store_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(images).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_images() -> Vec<ImageRecord> {
    let mut images = read_images();
    images.sort_by(|a, b| b.uploaded_at.cmp(&a.uploaded_at));
    images
}

#[tauri::command]
fn delete_image(id: String) -> Result<(), String> {
    let images = read_images();
    let next: Vec<ImageRecord> = images.into_iter().filter(|r| r.id != id).collect();
    save_images(&next)
}

async fn do_upload_image_to_s3(
    data_base64: String,
    mime: String,
    file_name: String,
    source_path: Option<String>,
) -> Result<ImageRecord, String> {
    let cfg = get_settings().image_host;
    if !cfg.enabled {
        return Err("图床未启用".into());
    }
    if cfg.endpoint.is_empty() || cfg.bucket.is_empty() {
        return Err("图床配置不完整：缺少 endpoint 或 bucket".into());
    }

    let bytes = general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|e| e.to_string())?;

    let region = Region::Custom {
        region: cfg.region.clone(),
        endpoint: cfg.endpoint.clone(),
    };
    let credentials = Credentials::new(
        Some(cfg.access_key_id.as_str()),
        Some(cfg.secret_key.as_str()),
        None,
        None,
        None,
    )
    .map_err(|e| e.to_string())?;

    let mut bucket = Bucket::new(&cfg.bucket, region, credentials).map_err(|e| e.to_string())?;
    if cfg.force_path_style {
        bucket = bucket.with_path_style();
    }

    let prefix = if cfg.prefix.is_empty() {
        String::new()
    } else {
        format!("{}/", cfg.prefix.trim_end_matches('/'))
    };
    let key = format!("{prefix}{file_name}");

    bucket
        .put_object_with_content_type(&key, &bytes, &mime)
        .await
        .map_err(|e| e.to_string())?;

    // 公网 URL：优先用户填的 publicUrlBase；为空则从 endpoint/bucket 推导。
    // 旧逻辑在 base 为空时退化成裸文件名（![](xxx.png) 渲染必失败），且拼接漏掉 prefix。
    let base = cfg.public_url_base.trim().trim_end_matches('/');
    let endpoint = cfg.endpoint.trim().trim_end_matches('/');
    let host = endpoint
        .strip_prefix("https://")
        .or_else(|| endpoint.strip_prefix("http://"))
        .unwrap_or(endpoint);
    let url = if !base.is_empty() {
        format!("{base}/{prefix}{file_name}")
    } else if cfg.force_path_style {
        format!("https://{host}/{}/{prefix}{file_name}", cfg.bucket)
    } else {
        format!("https://{}.{host}/{prefix}{file_name}", cfg.bucket)
    };

    let uploaded_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let id = format!("{uploaded_at}-{file_name}");
    let record = ImageRecord {
        id,
        file_name,
        url,
        uploaded_at,
        source_path,
        size: bytes.len() as u64,
    };

    let mut images = read_images();
    images.push(record.clone());
    save_images(&images)?;

    Ok(record)
}

#[tauri::command]
async fn upload_image_to_s3(
    data_base64: String,
    mime: String,
    file_name: String,
    source_path: Option<String>,
) -> Result<ImageRecord, String> {
    // 先克隆给日志用：do_ 会 move 掉 source_path
    let log_project = source_path.clone();
    logged_result!(
        "image.upload",
        log_project.as_deref(),
        serde_json::json!({ "file": file_name, "mime": mime }),
        do_upload_image_to_s3(data_base64, mime, file_name, source_path).await
    )
}

#[tauri::command]
async fn test_image_host() -> Result<String, String> {
    let cfg = get_settings().image_host;
    if !cfg.enabled {
        return Err("图床未启用".into());
    }
    if cfg.endpoint.is_empty() || cfg.bucket.is_empty() {
        return Err("图床配置不完整：缺少 endpoint 或 bucket".into());
    }

    let region = Region::Custom {
        region: cfg.region.clone(),
        endpoint: cfg.endpoint.clone(),
    };
    let credentials = Credentials::new(
        Some(cfg.access_key_id.as_str()),
        Some(cfg.secret_key.as_str()),
        None,
        None,
        None,
    )
    .map_err(|e| e.to_string())?;
    let mut bucket = Bucket::new(&cfg.bucket, region, credentials).map_err(|e| e.to_string())?;
    if cfg.force_path_style {
        bucket = bucket.with_path_style();
    }

    bucket
        .list("".to_string(), Some("/".into()))
        .await
        .map_err(|e| e.to_string())?;
    Ok("连接成功，图床配置有效".into())
}

// ===== 行为日志：读取/清除/打开目录（设置页用）=====

/// 行为日志信息：目录、今天文件、保留策略（设置页展示用）
#[tauri::command]
fn get_log_info() -> serde_json::Value {
    let dir = logger::logs_dir();
    let today = logger::today_file_name();
    let out = serde_json::json!({
        "dir": dir.map(|d| d.to_string_lossy().to_string()),
        "today_file": today,
        "keep_days": logger::keep_days(),
        "max_entries": logger::max_entries(),
    });
    logged_value!("logs.info", None, serde_json::json!({}), out)
}

/// 在文件管理器中打开日志目录并选中今天文件（reveal）
#[tauri::command]
fn open_log_dir() -> Result<(), String> {
    logged_result!(
        "logs.open_dir",
        None,
        serde_json::json!({}),
        (|| -> Result<(), String> {
            let Some(path) = logger::log_path() else {
                return Err("无法定位日志目录".to_string());
            };
            tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| e.to_string())
        })()
    )
}

/// 读取今天日志文件末尾 N 条（默认 50），供设置页预览/复制发给作者
#[tauri::command]
fn read_recent_log(limit: Option<usize>) -> Result<String, String> {
    let limit = limit.unwrap_or(50);
    let start = std::time::Instant::now();
    let result = logger::read_recent(limit);
    let lines = result.as_ref().map(|s| s.lines().count()).unwrap_or(0);
    logger::record(
        "logs.read_recent",
        None,
        serde_json::json!({ "limit": limit }),
        serde_json::json!({ "lines": lines }),
        result.as_ref().err().map(|e| e.as_str()),
        start.elapsed().as_millis(),
    );
    result
}

/// 清除全部行为日志（保留目录，清完落一条留痕记录）
#[tauri::command]
fn clear_logs() -> Result<(), String> {
    logged_result!("logs.clear", None, serde_json::json!({}), logger::clear_logs())
}

/// 前端行为日志入口：把 UI 侧关键事件（图片粘贴链路等）写进同一个 JSONL 日志，
/// op 自动加 "ui." 前缀与后端 command 日志区分。fire-and-forget，不阻塞 UI。
#[tauri::command]
fn log_event(op: String, project: Option<String>, data: serde_json::Value) {
    logger::record(
        &format!("ui.{op}"),
        project.as_deref(),
        data,
        serde_json::Value::Null,
        None,
        0,
    );
}

// ===== 阶段 C：外部唤起（Finder 右键「新建」/ 单实例转发）=====

/// 在指定目录新建一个空文本文件（文件名冲突自动追加序号），返回完整路径。
#[tauri::command]
fn new_file_in_dir(dir: String, kind: String) -> Result<String, String> {
    let ext = if kind == "txt" { "txt" } else { "md" };
    let parent = PathBuf::from(&dir);
    if !parent.is_dir() {
        return Err(format!("不是目录: {dir}"));
    }
    let base = "未命名";
    let mut idx = 0i32;
    loop {
        let name = if idx == 0 {
            format!("{base}.{ext}")
        } else {
            format!("{base} {idx}.{ext}")
        };
        let path = parent.join(&name);
        if path.exists() {
            idx += 1;
            continue;
        }
        fs::write(&path, "").map_err(|e| e.to_string())?;
        return Ok(path.to_string_lossy().to_string());
    }
}

/// 创建一个新的独立窗口（多窗口各管各的文档；仅 main 窗口持久化设置）。
/// label 取现有 win-<n> 最大编号 + 1，窗口配置对齐 tauri.conf.json 里的 main。
fn spawn_window(app: &tauri::AppHandle) -> Result<String, String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

    let mut max = 0;
    for label in app.webview_windows().keys() {
        if let Some(n) = label.strip_prefix("win-").and_then(|s| s.parse::<u32>().ok()) {
            max = max.max(n);
        }
    }
    let label = format!("win-{}", max + 1);

    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Sparrow")
        .inner_size(1100.0, 760.0)
        .min_inner_size(720.0, 500.0);

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);

    builder.build().map_err(|e| e.to_string())?;
    Ok(label)
}

#[tauri::command]
fn new_window(app: tauri::AppHandle) -> Result<String, String> {
    logged_result!("window.new", None, serde_json::json!({}), spawn_window(&app))
}

/// 事件路由目标：焦点窗口 → main（若存在）→ 任意存活窗口。
/// 后台被唤起（Finder 双击文件）时没有任何窗口有焦点，兜底链保证事件不丢。
fn route_target(app: &tauri::AppHandle) -> String {
    use tauri::Manager;
    let windows = app.webview_windows();
    if let Some((label, _)) = windows.iter().find(|(_, w)| w.is_focused().unwrap_or(false)) {
        return label.clone();
    }
    if windows.contains_key("main") {
        return "main".to_string();
    }
    windows
        .keys()
        .next()
        .cloned()
        .unwrap_or_else(|| "main".to_string())
}

/// 单实例回调：解析外部唤起传入的 argv（右键新建 / 双击文件），定向转发给目标窗口。
#[cfg(desktop)]
fn handle_single_instance(app: &tauri::AppHandle, argv: Vec<String>) {
    use tauri::{Emitter, Manager};
    let target = route_target(app);
    let mut kind: Option<String> = None;
    let mut dir: Option<String> = None;
    let mut iter = argv.into_iter().skip(1);
    while let Some(arg) = iter.next() {
        if arg == "--new" {
            kind = iter.next();
        } else if arg == "--dir" {
            dir = iter.next();
        } else if !arg.starts_with('-') {
            // 裸文件路径 → 直接打开
            let _ = app.emit_to(&target, "open-file-request", arg);
        }
    }
    if let (Some(kind), Some(dir)) = (kind, dir) {
        let _ = app.emit_to(&target, "new-file-request", serde_json::json!({ "kind": kind, "dir": dir }));
    }
    if let Some(w) = app.get_webview_window(&target) {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// ---- macOS：Quick Action（.workflow）动态生成与安装 ----

#[cfg(target_os = "macos")]
fn services_dir() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "无法读取 HOME".to_string())?;
    Ok(PathBuf::from(home).join("Library").join("Services"))
}

/// Quick Action 内执行的 AppleScript：取当前 Finder 目录，唤起麻雀在该目录新建。
#[cfg(target_os = "macos")]
fn quick_action_script(kind: &str) -> String {
    format!(
        r#"on run {{input, parameters}}
    set theFolder to ""
    try
        tell application "Finder"
            if (count of windows) > 0 then
                set theFolder to POSIX path of ((target of front window) as alias)
            else
                set theFolder to POSIX path of (desktop as alias)
            end if
        end tell
    end try
    do shell script "open -n -b name.gudong.sparrow --args --new {kind} --dir " & quoted form of theFolder
    return input
end run"#
    )
}

/// 写出一个单步「运行 AppleScript」Quick Action 到 ~/Library/Services。
/// document.wflow 为标准 Automator 服务格式（输入=无，位于 Finder）。
#[cfg(target_os = "macos")]
fn write_workflow(label: &str, menu: &str, script: &str) -> Result<(), String> {
    let dir = services_dir()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let contents = dir.join(format!("Sparrow-{label}.workflow")).join("Contents");
    fs::create_dir_all(&contents).map_err(|e| e.to_string())?;

    let info_plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>NSServices</key>
    <array>
        <dict>
            <key>NSMenuItem</key>
            <dict><key>default</key><string>{menu}</string></dict>
            <key>NSMessage</key><string>runWorkflowAsService</string>
            <key>NSReturnTypes</key><array/>
            <key>NSSendTypes</key><array/>
        </dict>
    </array>
</dict>
</plist>"#
    );
    fs::write(contents.join("Info.plist"), info_plist).map_err(|e| e.to_string())?;

    let escaped = script.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let document_wflow = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>AMApplicationVersion</key><string>2.10</string>
    <key>AMDocumentVersion</key><string>2</string>
    <key>actions</key>
    <array>
        <dict><key>action</key>
            <dict>
                <key>AMAccepts</key><dict><key>Container</key><string>Static</string><key>Optional</key><true/><key>Types</key><array/></dict>
                <key>AMActionVersion</key><string>1.0.2</string>
                <key>AMApplication</key><array><string>Automator</string></array>
                <key>AMParameterProperties</key><dict><key>source</key><dict/></dict>
                <key>AMProvides</key><dict><key>Container</key><string>Dynamic</string><key>Types</key><array/></dict>
                <key>ActionBundlePath</key><string>/System/Library/Automator/Run AppleScript.action</string>
                <key>ActionName</key><string>Run AppleScript</string>
                <key>ActionParameters</key><dict><key>source</key><string>{escaped}</string></dict>
                <key>BundleIdentifier</key><string>com.apple.AppleScript.Run.Script</string>
                <key>CFBundleVersion</key><string>1.0.2</string>
                <key>CanShowSelectedItemsWhenRun</key><false/>
                <key>CanShowWhenRun</key><true/>
                <key>Category</key><array><string>AMCategoryUtilities</string></array>
                <key>Class Name</key><string>RunScriptAction</string>
                <key>InputUUID</key><string>00000000-0000-0000-0000-000000000001</string>
                <key>Keywords</key><array><string>Run</string></array>
                <key>OutputUUID</key><string>00000000-0000-0000-0000-000000000002</string>
                <key>UUID</key><string>00000000-0000-0000-0000-000000000003</string>
                <key>UnlocalizedApplications</key><array><string>Automator</string></array>
                <key>WindowWidth</key><integer>516</integer>
            </dict>
        </dict>
    </array>
    <key>connectors</key><dict/>
    <key>workflowMetaData</key>
    <dict>
        <key>applicationBundleIDsByPath</key><dict/>
        <key>applicationPaths</key><array/>
        <key>inputTypeIdentifier</key><string>com.apple.Automator.noInput</string>
        <key>outputTypeIdentifier</key><string>com.apple.Automator.noOutput</string>
        <key>presentationMode</key><integer>0</integer>
        <key>processesInput</key><integer>0</integer>
        <key>serviceApplicationPath</key><string>/System/Library/CoreServices/Finder.app</string>
        <key>serviceInputTypeIdentifier</key><string>com.apple.Automator.service.noInput</string>
        <key>serviceOutputTypeIdentifier</key><string>com.apple.Automator.service.noOutput</string>
        <key>workflowTypeIdentifier</key><string>com.apple.Automator.services.menu</string>
    </dict>
</dict>
</plist>"#
    );
    fs::write(contents.join("document.wflow"), document_wflow).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn refresh_services() {
    let _ = std::process::Command::new("/System/Library/CoreServices/pbs")
        .arg("-update")
        .status();
}

#[cfg(target_os = "macos")]
fn uninstall_services_impl() -> Result<(), String> {
    let dir = services_dir()?;
    for label in ["Markdown", "Text"] {
        let p = dir.join(format!("Sparrow-{label}.workflow"));
        if p.exists() {
            fs::remove_dir_all(&p).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// 安装 Finder 右键「新建」Quick Action（按选定类型）。会先清理旧项。
#[cfg(target_os = "macos")]
#[tauri::command]
fn install_new_file_services(types: Vec<String>) -> Result<(), String> {
    uninstall_services_impl()?;
    let mut entries: Vec<(&str, &str, &str)> = Vec::new(); // (label, menu, kind)
    if types.iter().any(|t| t == "md") {
        entries.push(("Markdown", "Sparrow：新建 Markdown", "md"));
    }
    if types.iter().any(|t| t == "txt") {
        entries.push(("Text", "Sparrow：新建文本文件", "txt"));
    }
    for (label, menu, kind) in entries {
        write_workflow(label, menu, &quick_action_script(kind))?;
    }
    refresh_services();
    Ok(())
}

/// 卸载所有麻雀新建 Quick Action。
#[cfg(target_os = "macos")]
#[tauri::command]
fn uninstall_new_file_services() -> Result<(), String> {
    uninstall_services_impl()?;
    refresh_services();
    Ok(())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn install_new_file_services(_types: Vec<String>) -> Result<(), String> {
    Err("仅支持 macOS".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn uninstall_new_file_services() -> Result<(), String> {
    Err("仅支持 macOS".into())
}

// ===== macOS「打开方式」/ 双击文件：冷启动缓冲 =====
// macOS 经 Apple Event（RunEvent::Opened）传文件路径，不是 argv。
// 该事件可能在前端 listen() 注册完成前就触发，因此先暂存，前端启动后 drain。
#[derive(Default)]
struct PendingOpenFile(std::sync::Mutex<Option<String>>);

#[tauri::command]
fn drain_pending_open_file(state: tauri::State<PendingOpenFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut g| g.take())
}

/// Windows/Linux 冷启动双击关联文件：文件路径在进程启动参数 argv 里。
/// 单实例插件只在「已有实例在运行」时回调，冷启动不会触发，
/// 所以启动时先把 argv 里的裸文件路径暂存进 PendingOpenFile，等前端启动完成后 drain 打开。
#[cfg(desktop)]
fn buffer_initial_open_file(app: &tauri::App) {
    use tauri::Manager;
    let Some(state) = app.try_state::<PendingOpenFile>() else {
        return;
    };
    let Ok(mut pending) = state.0.lock() else {
        return;
    };
    for arg in std::env::args().skip(1) {
        if arg.starts_with('-') {
            continue;
        }
        if std::path::Path::new(&arg).is_file() {
            *pending = Some(arg);
            break;
        }
    }
}

// ===== 文件监听：已打开文件被外部修改时通知前端 =====
// 每次调用 watch_files 整体替换监听列表（前端在 Tab 集合变化时全量上报）。
// 监听事件只做通知，不做去重/防抖——前端重读后与现有内容比对，相同则忽略，
// 因此本应用自己的保存触发的通知是无害的空转。

/// 各窗口上报的监听表：窗口 label → (canonical 路径 → 前端打开时传入的原始路径)。
/// emit 时还原原始路径，便于前端按 path 匹配文档。watcher 全量并集重建。
struct WatchState {
    per_window: std::sync::Mutex<std::collections::HashMap<String, std::collections::HashMap<PathBuf, String>>>,
    watcher: std::sync::Mutex<Option<Box<dyn notify::Watcher + Send>>>,
}

impl Default for WatchState {
    fn default() -> Self {
        Self {
            per_window: std::sync::Mutex::new(std::collections::HashMap::new()),
            watcher: std::sync::Mutex::new(None),
        }
    }
}

#[tauri::command]
fn watch_files(
    app: tauri::AppHandle,
    window: tauri::Window,
    paths: Vec<String>,
) -> Result<(), String> {
    use notify::Watcher;
    use std::sync::mpsc;
    use tauri::Manager;

    let label = window.label().to_string();

    {
        let state = app.state::<WatchState>();
        let mut per = state.per_window.lock().map_err(|_| "watch map 已损坏")?;
        let entry = per.entry(label).or_default();
        entry.clear();
        for p in &paths {
            let pb = PathBuf::from(p);
            // canonicalize 统一 macOS 的 /var ↔ /private/var 等软链差异；文件已被删时退回原路径
            let key = fs::canonicalize(&pb).unwrap_or(pb);
            entry.insert(key, p.clone());
        }
    }

    let (tx, rx) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
    {
        let state = app.state::<WatchState>();
        let per = state.per_window.lock().map_err(|_| "watch map 已损坏")?;
        for entry in per.values() {
            for key in entry.keys() {
                // 直接监听单个文件路径；文件被删后该监听失效，下次 watch_files 全量重建
                if let Err(e) = watcher.watch(key.as_path(), notify::RecursiveMode::NonRecursive) {
                    // 打开瞬间文件可能尚不可监听（如刚新建），不致命
                    eprintln!("watch 失败 {key:?}: {e}");
                }
            }
        }
    }

    // 换上新 watcher（旧的随之 drop、自动反注册）；接收线程随 channel 关闭退出
    let old = {
        let state = app.state::<WatchState>();
        let mut guard = state.watcher.lock().map_err(|_| "watcher 已损坏")?;
        guard.replace(Box::new(watcher))
    };
    drop(old);

    std::thread::spawn(move || {
        while let Ok(res) = rx.recv() {
            let Ok(event) = res else { continue };
            let state = app.state::<WatchState>();
            let Ok(per) = state.per_window.lock() else { return };
            for path in event.paths {
                for entry in per.values() {
                    if let Some(orig) = entry.get(&path) {
                        let _ = tauri::Emitter::emit(&app, "file-changed", orig.clone());
                    }
                }
            }
        }
    });
    Ok(())
}

// ===== Cmd+P 万能打开：路径解析 + 文件搜索 =====

/// resolve_path 的返回：展开 ~ 后的绝对路径 + 存在性与类型（前端按此分发打开方式）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathResolution {
    path: String,
    exists: bool,
    is_dir: bool,
    ext: Option<String>,
}

fn resolve_path_impl(input: &str, base: Option<&str>) -> PathResolution {
    let expanded = if input == "~" {
        home_dir()
    } else if let Some(rest) = input.strip_prefix("~/") {
        home_dir().join(rest)
    } else if input.starts_with('/') {
        PathBuf::from(input)
    } else if let Some(b) = base {
        // 相对路径：以当前工作区为基准
        PathBuf::from(b).join(input)
    } else {
        PathBuf::from(input)
    };
    // 存在时规范化（消掉 ../、符号链接等），不存在则原样返回
    let p = expanded.canonicalize().unwrap_or(expanded);
    let meta = fs::metadata(&p);
    PathResolution {
        path: p.to_string_lossy().to_string(),
        exists: meta.is_ok(),
        is_dir: meta.map(|m| m.is_dir()).unwrap_or(false),
        ext: p.extension().map(|e| e.to_string_lossy().to_lowercase()),
    }
}

/// 解析用户输入（支持 ~ 与相对路径），前端按 is_dir/ext 分发：目录→工作区、
/// 图片→系统看图、文本→Tab、其余→Finder 定位。
#[tauri::command]
fn resolve_path(input: String, base: Option<String>) -> PathResolution {
    logged_value!("path.resolve", Some(input.as_str()), serde_json::json!({ "base": base }), resolve_path_impl(&input, base.as_deref()))
}

/// Spotlight 结果过滤系统/库目录噪声；不做扩展名白名单——
/// 非文本文件选中后由前端定位到所在文件夹，任何类型都有意义。
fn spotlight_noisy(path: &str) -> bool {
    const BLOCKLIST: &[&str] = &["/System", "/Library", "/private/var", "/private/tmp", "/Applications"];
    if BLOCKLIST.iter().any(|p| path.starts_with(p)) {
        return true;
    }
    let home_lib = home_dir().join("Library").to_string_lossy().to_string();
    path.starts_with(&home_lib)
}

/// macOS Spotlight 按名搜索（mdfind -name），毫秒级、零索引成本；仅 macOS。
#[cfg(target_os = "macos")]
#[tauri::command]
fn search_spotlight(query: String, limit: Option<usize>) -> Vec<String> {
    let limit = limit.unwrap_or(8);
    let q = query.trim();
    if q.is_empty() {
        return vec![];
    }
    let Ok(out) = std::process::Command::new("mdfind").arg("-name").arg(q).output() else {
        return vec![];
    };
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines()
        .filter(|l| !l.is_empty())
        .filter(|l| !spotlight_noisy(l))
        .take(limit)
        .map(|l| l.to_string())
        .collect()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn search_spotlight(_query: String, _limit: Option<usize>) -> Vec<String> {
    Vec::new()
}

/// macOS Spotlight 全文搜索（mdfind 不带 -name：内容 + 文件名命中）。
/// 目录对内容节无意义，过滤掉；与文件名节的重复由前端去重。
#[cfg(target_os = "macos")]
#[tauri::command]
fn search_spotlight_content(query: String, limit: Option<usize>) -> Vec<String> {
    let limit = limit.unwrap_or(5);
    let q = query.trim();
    if q.is_empty() {
        return vec![];
    }
    let Ok(out) = std::process::Command::new("mdfind").arg(q).output() else {
        return vec![];
    };
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines()
        .filter(|l| !l.is_empty())
        .filter(|l| !spotlight_noisy(l))
        .filter(|l| !Path::new(l).is_dir())
        .take(limit)
        .map(|l| l.to_string())
        .collect()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn search_spotlight_content(_query: String, _limit: Option<usize>) -> Vec<String> {
    Vec::new()
}

// ===== 工作区内容搜索（grep 式，不依赖 Spotlight 索引） =====

/// 内容命中：路径 + 行号 + 该行片段（已截断）
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ContentHit {
    path: String,
    line_no: u32,
    snippet: String,
}

/// 遍历工作区文本文件做大小写不敏感子串匹配，每个文件取首个命中行。
/// Spotlight 对开发者目录常建不出内容索引（mdls kMDItemTextContent = null），
/// 这里直接读文件：新保存/未索引的文件同样可搜。上限防大目录卡顿。
fn do_search_workspace_content(root: &str, query: &str, max_hits: usize) -> Vec<ContentHit> {
    let q = query.to_lowercase();
    let mut hits: Vec<ContentHit> = Vec::new();
    if q.is_empty() || !Path::new(root).is_dir() {
        return hits;
    }
    let mut stack = vec![PathBuf::from(root)];
    let mut scanned: usize = 0;
    while let Some(dir) = stack.pop() {
        let Ok(read) = fs::read_dir(&dir) else {
            continue;
        };
        for item in read.flatten() {
            if hits.len() >= max_hits {
                return hits;
            }
            let name = item.file_name().to_string_lossy().to_string();
            let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if should_ignore(&name, is_dir) {
                continue;
            }
            let path = item.path();
            if is_dir {
                stack.push(path);
                continue;
            }
            // 过大文件跳过（2MB）；元数据读不出来也跳过
            let too_big = item
                .metadata()
                .map(|m| m.len() > 2 * 1024 * 1024)
                .unwrap_or(true);
            if too_big {
                continue;
            }
            scanned += 1;
            if scanned > 2000 {
                return hits;
            }
            // 非 UTF-8（二进制）读取失败，自然跳过
            let Ok(text) = fs::read_to_string(&path) else {
                continue;
            };
            for (i, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&q) {
                    hits.push(ContentHit {
                        path: path.to_string_lossy().to_string(),
                        line_no: i as u32 + 1,
                        snippet: line.trim().chars().take(120).collect(),
                    });
                    break;
                }
            }
        }
    }
    hits
}

#[tauri::command]
fn search_workspace_content(root: String, query: String) -> Vec<ContentHit> {
    logged_value!("search.workspace_content", Some(root.as_str()), serde_json::json!({ "query": query }), do_search_workspace_content(&root, &query, 8))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            migrate_legacy_data();
            logger::log_app_start(cfg!(debug_assertions), 0);
            #[cfg(desktop)]
            buffer_initial_open_file(app);
            Ok(())
        });

    // 菜单栏仅 macOS：Windows/Linux 不挂原生菜单（极简定位，
    // 设置项由前端 CmdOrCtrl+, 快捷键 + 右键菜单覆盖）。
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .menu(|handle| {
                // 「新建窗口」不挂菜单加速器：快捷键由前端 keydown 独占，避免双触发开两个窗
                let markdown = Submenu::with_items(
                    handle,
                    "Markdown",
                    true,
                    &[
                        &MenuItem::with_id(handle, "new-window", "新建窗口", true, None::<&str>)?,
                        &MenuItem::with_id(
                            handle,
                            "open-settings",
                            "设置…",
                            true,
                            Some("CmdOrCtrl+,"),
                        )?,
                    ],
                )?;
                let menu = Menu::default(handle)?;
                menu.insert(&markdown, 1)?;
                Ok(menu)
            })
            .on_menu_event(|app, event| {
                use tauri::Emitter;
                if event.id() == "open-settings" {
                    let _ = app.emit_to(route_target(app), "open-settings", ());
                } else if event.id() == "new-window" {
                    if let Err(e) = spawn_window(app) {
                        eprintln!("新建窗口失败: {e}");
                    }
                }
            });
    }

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            handle_single_instance(app, argv);
        }));
    }

    builder
        .manage(PendingOpenFile::default())
        .manage(WatchState::default())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            new_window,
            open_directory,
            read_text_file,
            read_text_files,
            write_text_file,
            format_json,
            check_json_path,
            search_json,
            search_json_path,
            create_text_file,
            create_directory,
            rename_path,
            delete_path,
            get_home_dir,
            is_likely_binary,
            get_temp_dir,
            write_binary_file,
            read_binary_file,
            copy_file,
            list_images,
            delete_image,
            upload_image_to_s3,
            test_image_host,
            new_file_in_dir,
            resolve_path,
            search_spotlight,
            search_spotlight_content,
            search_workspace_content,
            install_new_file_services,
            uninstall_new_file_services,
            drain_pending_open_file,
            watch_files,
            get_log_info,
            open_log_dir,
            read_recent_log,
            clear_logs,
            log_event
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            // macOS「打开方式」/ 双击文件：经 Apple Event 传来文件 URL（非 argv）。
            // 取出文件路径 → 暂存（防冷启动丢事件）+ emit 给前端打开。
            // RunEvent::Opened 为 macOS 专属变体；Windows 文件经 argv/单实例转发，不走这里。
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                use tauri::{Emitter, Manager};
                // 定向到目标窗口（冷启动时只有 main，行为不变；多窗口下避免广播重复打开）
                let target = route_target(app_handle);
                for u in urls {
                    if let Ok(p) = u.to_file_path() {
                        let s = p.to_string_lossy().to_string();
                        if let Some(state) = app_handle.try_state::<PendingOpenFile>() {
                            if let Ok(mut g) = state.0.lock() {
                                *g = Some(s.clone());
                            }
                        }
                        let _ = app_handle.emit_to(&target, "open-file-request", s);
                    }
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
}
