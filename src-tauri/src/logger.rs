//! 行为日志：旁路记录用户操作。
//!
//! 按天归档：`~/.sparrow/logs/YYYY-MM-DD.jsonl`，每天一个文件，
//! 单个文件最多 `MAX_ENTRIES` 条，超过裁掉最旧的；只保留最近 `KEEP_DAYS` 天，
//! 更早的文件在写入时顺带清理。任何错误只 eprintln，绝不 panic、绝不阻塞、
//! 绝不影响业务逻辑。

use serde::Serialize;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// 单文件最大条数，超过后裁掉最旧的 TRIM_ENTRIES 条
const MAX_ENTRIES: usize = 500;
const TRIM_ENTRIES: usize = 150;
/// 日志文件保留天数（按天归档，更早的删除）
const KEEP_DAYS: u64 = 7;

/// 写文件互斥，避免多线程 append 交错
static LOG_MUTEX: Mutex<()> = Mutex::new(());

/// 会话 ID（每次进程启动生成一次）
static SID: OnceLock<String> = OnceLock::new();

/// 数据目录：`~/.sparrow`（复用主程序的 home_dir 与 SETTINGS_DIR）
pub fn data_dir() -> Option<PathBuf> {
    Some(crate::home_dir().join(crate::SETTINGS_DIR))
}

/// 日志目录：`~/.sparrow/logs`
pub fn logs_dir() -> Option<PathBuf> {
    data_dir().map(|d| d.join("logs"))
}

/// 当天日志文件：`~/.sparrow/logs/YYYY-MM-DD.jsonl`
pub fn log_path() -> Option<PathBuf> {
    logs_dir().map(|d| d.join(today_file_name()))
}

pub fn today_file_name() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // 简单本地日期：用秒数换算 UTC+8（与配置写入同一逻辑）
    let local = now + 8 * 3600;
    let days = local / 86400;
    let (y, m, d) = civil_from_days(days as i64);
    format!("{y:04}-{m:02}-{d:02}.jsonl")
}

/// 天数 → 公历日期（Howard Hinnant 算法）
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 删除超过 KEEP_DAYS 天的日志文件（写入时顺带调用，低频）
fn cleanup_old_logs() {
    let Some(dir) = logs_dir() else { return };
    let Ok(entries) = fs::read_dir(&dir) else { return };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !name.ends_with(".jsonl") {
            continue;
        }
        // 文件名 YYYY-MM-DD.jsonl → 取日期字符串比较
        let date = &name[..name.len() - ".jsonl".len()];
        if let Some(age_days) = days_since(date, now) {
            if age_days > KEEP_DAYS {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

/// 文件名日期距离今天的天数（解析失败返回 None）
fn days_since(date: &str, now_secs: u64) -> Option<u64> {
    let parts: Vec<&str> = date.split('-').collect();
    if parts.len() != 3 {
        return None;
    }
    let y: i64 = parts[0].parse().ok()?;
    let m: u32 = parts[1].parse().ok()?;
    let d: u32 = parts[2].parse().ok()?;
    let local = now_secs + 8 * 3600;
    let today_days = local / 86400;
    let file_days = days_from_civil(y, m, d);
    let today = civil_from_days(today_days as i64);
    let today_days_i = days_from_civil(today.0, today.1, today.2);
    Some((today_days_i - file_days).unsigned_abs())
}

/// 公历 → 天数（Howard Hinnant 算法）
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = (m as u64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as u64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe as i64 - 719468
}

pub fn session_id() -> &'static str {
    SID.get_or_init(|| {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let pid = std::process::id();
        format!("{secs:x}-{pid:x}")
    })
}

/// 核心写入。调用方保证 input 不含 token/密码（接入时已脱敏）。
/// project 在本项目中语义为「操作目标路径」（被打开/保存的文件或目录）。
pub fn record(op: &str, project: Option<&str>, input: Value, output: Value, err: Option<&str>, ms: u128) {
    let _guard = LOG_MUTEX.lock().unwrap_or_else(|p| p.into_inner());
    let Some(path) = log_path() else { return };
    if let Some(dir) = path.parent() {
        if let Err(e) = fs::create_dir_all(dir) {
            eprintln!("[behavior-log] 创建目录失败: {e}");
            return;
        }
    }
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let event = json!({
        "ts": ts,
        "sid": session_id(),
        "op": op,
        "v": env!("CARGO_PKG_VERSION"),
        "project": project,
        "input": input,
        "output": output,
        "err": err,
        "ms": ms,
    });
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        if let Err(e) = writeln!(f, "{event}") {
            eprintln!("[behavior-log] 写入失败: {e}");
        }
    }
    trim_if_needed(&path);
    // 顺带清理过期日志文件（每天最多执行一次由外部调用频率控制，这里保守每次尝试）
    cleanup_old_logs();
}

/// 超过上限时裁掉最旧条目（读取-裁剪-重写，出错只告警）
fn trim_if_needed(path: &std::path::Path) {
    let Ok(content) = fs::read_to_string(path) else { return };
    let lines: Vec<&str> = content.lines().collect();
    if lines.len() <= MAX_ENTRIES {
        return;
    }
    let keep = MAX_ENTRIES - TRIM_ENTRIES;
    let rest = lines[lines.len() - keep..].join("\n");
    if let Err(e) = fs::write(path, format!("{rest}\n")) {
        eprintln!("[behavior-log] 截断失败: {e}");
    }
}

/// 记录 Result 型命令（正常/异常自动拆开）
pub fn log_result<T: Serialize>(
    op: &str,
    project: Option<&str>,
    input: Value,
    result: &Result<T, String>,
    ms: u128,
) {
    match result {
        Ok(v) => record(
            op,
            project,
            input,
            serde_json::to_value(v).unwrap_or(Value::Null),
            None,
            ms,
        ),
        Err(e) => record(op, project, input, Value::Null, Some(e.as_str()), ms),
    }
}

/// 记录非 Result 返回值的命令
pub fn log_value<T: Serialize>(op: &str, project: Option<&str>, input: Value, value: &T, ms: u128) {
    record(
        op,
        project,
        input,
        serde_json::to_value(value).unwrap_or(Value::Null),
        None,
        ms,
    );
}

/// 应用启动事件（run() 的 setup 里调用）
pub fn log_app_start(dev: bool, restored: usize) {
    record(
        "app.start",
        None,
        json!({ "dev": dev }),
        json!({ "restored": restored }),
        None,
        0,
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;
    use std::fs;

    /// 临时 HOME，避免污染真实日志（每个测试独立目录，并行安全）
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    struct TempHome;
    impl Drop for TempHome {
        fn drop(&mut self) {
            let _ = env::remove_var("HOME");
        }
    }
    fn with_temp_home() -> TempHome {
        let n = COUNTER.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("sparrow-log-test-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        env::set_var("HOME", &dir);
        TempHome
    }

    /// 并行冲突点：HOME 是进程级共享变量，多个测试并行会互相覆盖。
    /// 因此核心行为合并进一个串行测试函数验证。
    #[test]
    fn logger_core_behaviors() {
        // 1. 正常写入
        let _h = with_temp_home();
        record(
            "file.read",
            Some("/tmp/note.md"),
            serde_json::json!({ "path": "/tmp/note.md" }),
            serde_json::json!({ "bytes": 42 }),
            None,
            8,
        );
        let path = log_path().unwrap();
        let mut content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("\"op\":\"file.read\""));
        assert!(content.contains("\"err\":null"));
        assert!(content.contains("\"ms\":8"));
        assert!(content.contains("\"project\":\"/tmp/note.md\""));

        // 2. 异常写入 err 字段
        record(
            "image.upload",
            None,
            serde_json::json!({}),
            serde_json::json!(null),
            Some("图床未启用"),
            3,
        );
        content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("\"err\":\"图床未启用\""));

        // 3. 会话 id 稳定
        assert_eq!(session_id(), session_id());
        assert!(!session_id().is_empty());

        // 4. 按天归档：文件名 YYYY-MM-DD.jsonl，且 log_path 落在 logs 目录
        assert!(today_file_name().ends_with(".jsonl"));
        assert_eq!(today_file_name().len(), "2026-08-11.jsonl".len());
        assert!(path.to_string_lossy().contains("/logs/"));

        // 5. read_recent 取末尾 N 条（此时文件里是 file.read + image.upload）
        let recent = read_recent(1).unwrap();
        assert!(recent.contains("\"op\":\"image.upload\""));
        assert!(recent.contains("\"err\":\"图床未启用\""));

        // 6. 截断只留最近
        let mut lines = Vec::new();
        for i in 0..2005 {
            lines.push(format!("{{\"seq\":{i}}}"));
        }
        fs::write(&path, format!("{}\n", lines.join("\n"))).unwrap();
        trim_if_needed(&path);
        content = fs::read_to_string(&path).unwrap();
        let count = content.lines().count();
        assert_eq!(count, MAX_ENTRIES - TRIM_ENTRIES);
        assert!(!content.contains("\"seq\":0"));
        assert!(content.contains("\"seq\":2004"));

        // read_recent 在截断后取末尾 1 条 = 最后一条 seq
        let recent = read_recent(1).unwrap();
        assert!(recent.contains("\"seq\":2004"));

        // 7. 清理过期文件：造一个 8 天前的文件名，cleanup 后应被删除
        let old_path = logs_dir().unwrap().join("2020-01-01.jsonl");
        fs::write(&old_path, "{}").unwrap();
        cleanup_old_logs();
        assert!(!old_path.exists());
        // 今天的文件不被误删
        assert!(path.exists());
    }
}

/// 设置页展示用：保留天数 / 单文件上限
pub fn keep_days() -> u64 {
    KEEP_DAYS
}
pub fn max_entries() -> usize {
    MAX_ENTRIES
}

/// 清除全部日志：删除 logs 目录下所有 .jsonl（保留目录本身）。
/// 调用方（clear_logs command）会在清除后落一条留痕记录。
pub fn clear_logs() -> Result<(), String> {
    let _guard = LOG_MUTEX.lock().unwrap_or_else(|p| p.into_inner());
    let Some(dir) = logs_dir() else {
        return Err("无法定位日志目录".to_string());
    };
    if !dir.exists() {
        return Ok(());
    }
    let entries = fs::read_dir(&dir).map_err(|e| format!("读取日志目录失败: {e}"))?;
    for entry in entries {
        let path = entry.map_err(|e| format!("读取日志目录失败: {e}"))?.path();
        if path.extension().map_or(false, |e| e == "jsonl") {
            fs::remove_file(&path).map_err(|e| format!("删除日志失败: {e}"))?;
        }
    }
    Ok(())
}

/// 读取今天日志文件末尾 N 条（按行取，保持 JSONL 完整行）
pub fn read_recent(limit: usize) -> Result<String, String> {
    let Some(path) = log_path() else {
        return Err("无法定位日志目录".to_string());
    };
    if !path.exists() {
        return Ok(String::new());
    }
    let content = std::fs::read_to_string(&path).map_err(|e| format!("读取日志失败: {e}"))?;
    let lines: Vec<&str> = content.lines().collect();
    let tail: Vec<&str> = lines.iter().rev().take(limit).rev().copied().collect();
    Ok(tail.join("\n"))
}
