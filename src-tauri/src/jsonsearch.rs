//! JSON 内容搜索：单遍扫描 + key/index 栈，为每个命中计算 JSON 路径。
//!
//! 词法与 jsonfmt.rs 同源（字符串/数字/字面量逐字节扫描），匹配交给 `regex` crate
//! （SIMD 优化，避免整文件小写拷贝）。命中落在键名或值内部才有路径意义；
//! 跨越结构符的命中（如恰好匹配到 `", "`）跳过。
//!
//! 路径账目约定：
//! - 对象帧 `pending_key` = 当前待读值的键；值读完（标量结束 / 容器闭合）置 None
//! - 数组帧 `idx` = 下一个元素的下标；元素**开始**时用它当挂点，元素**结束**后 +1
//! - 命中的路径 = 沿途各帧挂点拼接 + 当前 token 的挂点，只在收割命中时才拼串（O(深度)/次）
//!
//! `pos` 一律返回 **UTF-16 码元偏移**：与前端 JS 字符串下标一致，可直接喂给
//! CodeMirror 的 selection / scrollIntoView（CM6 位置即 UTF-16 偏移）。

use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;

/// 命中明细上限（超过部分只计入 total 与聚合，不出现在列表里）
const HIT_CAP: usize = 500;
/// 聚合分组上限（按命中数降序截断）
const GROUP_CAP: usize = 100;
/// 分组模板硬上限：防止海量不同字段把 HashMap 撑爆
const GROUP_MAP_CAP: usize = 4096;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    /// UTF-16 码元偏移（前端可直接用于 CodeMirror 定位）
    pub pos: usize,
    pub line: usize,
    /// 1 基，按字符计
    pub col: usize,
    /// 命中所处值的 JSON 路径，如 `items[3].data.text`（数组下标为真实下标）
    pub path: String,
    pub before: String,
    pub matched: String,
    pub after: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchGroup {
    /// 聚合路径：数组下标塌缩为 `[]`，如 `items[].data.text`
    pub path: String,
    pub count: usize,
    pub first_pos: usize,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    /// 去掉跨界命中后的总命中数（可直接当查找计数用）
    pub total: usize,
    pub hits: Vec<SearchHit>,
    pub groups: Vec<SearchGroup>,
}

pub fn build_regex(query: &str, case_sensitive: bool, is_regex: bool) -> Result<Regex, String> {
    let src = if is_regex { query.to_string() } else { regex::escape(query) };
    let pattern = if case_sensitive { src } else { format!("(?i){src}") };
    Regex::new(&pattern).map_err(|e| e.to_string())
}

/// 命中是否「跨界」：跨过结构符/引号意味着它不属于任何单一键或值，算不出路径。
#[inline]
fn spans_structure(s: &str) -> bool {
    s.bytes().any(|c| matches!(c, b'{' | b'}' | b'[' | b']' | b':' | b',' | b'"'))
}

/// 路径栈中的一帧。键/下标只在产出命中时才拼路径，扫描期零分配。
struct Frame {
    is_obj: bool,
    /// 对象：当前待挂值的键（键内容在原文中的字节区间，不含引号）
    pending_key: Option<(usize, usize)>,
    /// 数组：下一个元素的下标
    idx: usize,
}

/// 当前 token 相对所在容器的挂点。
enum Accessor {
    Key(usize, usize),
    Idx(usize),
    /// 命中直接落在顶层标量/键名，没有容器前缀
    None,
}

/// 命中路径 = 沿途容器名 + 当前 token 挂点。
/// 各帧的挂点（对象 pending_key / 数组 idx）命名的正是**下一帧**的容器，
/// 所以除最顶层帧外的每帧各贡献一次；最顶帧的位置由 acc（token 自己的挂点）顶替。
/// 例：`{"list":[{"tags":["x","关键词"]}]}` 命中“关键词”时
/// 栈 = [Obj(pk:list), Arr(idx:0), Obj(pk:tags), Arr(idx:1)]，acc = Idx(1)
/// → "list" + "[0]" + ".tags" + "[1]" = list[0].tags[1]。
fn build_path(text: &str, stack: &[Frame], acc: &Accessor) -> String {
    let mut out = String::new();
    let inner = stack.len().saturating_sub(1);
    for f in &stack[..inner] {
        if f.is_obj {
            if let Some((s, e)) = f.pending_key {
                out.push('.');
                out.push_str(&text[s..e]);
            }
        } else {
            out.push_str(&format!("[{}]", f.idx));
        }
    }
    match acc {
        Accessor::Key(s, e) => {
            out.push('.');
            out.push_str(&text[*s..*e]);
        }
        Accessor::Idx(n) => {
            out.push_str(&format!("[{n}]"));
        }
        Accessor::None => {}
    }
    if out.starts_with('.') {
        out.remove(0);
    }
    if out.is_empty() {
        return "$".into(); // 顶层标量（如整个文件就是一个字符串/数字）
    }
    out
}

/// 把路径里的数组下标塌缩成 `[]`，得到聚合模板。
fn path_template(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    let b = path.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'[' {
            if let Some(close) = b[i..].iter().position(|&c| c == b']') {
                out.push_str("[]");
                i += close + 1;
                continue;
            }
        }
        let ch_len = path[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        out.push_str(&path[i..i + ch_len]);
        i += ch_len;
    }
    out
}

/// 预览片段：命中前后各取一段（同一行内），字节上限截断后修正到字符边界。
fn preview(text: &str, start: usize, end: usize) -> (String, String, String) {
    let line_start = text[..start].rfind('\n').map(|p| p + 1).unwrap_or(0);
    let line_end = text[end..].find('\n').map(|p| end + p).unwrap_or(text.len());
    let mut lo = start.saturating_sub(120).max(line_start);
    while lo < start && !text.is_char_boundary(lo) {
        lo += 1;
    }
    let mut hi = (end + 160).min(line_end);
    while hi > end && !text.is_char_boundary(hi) {
        hi -= 1;
    }
    (
        text[lo..start].trim_start().to_string(),
        text[start..end].to_string(),
        text[end..hi].trim_end().to_string(),
    )
}

/// 行列 + UTF-16 偏移的增量游标：命中按位置升序处理，全程 O(n)。
struct Cursor<'a> {
    text: &'a str,
    byte: usize,
    line: usize,
    col: usize,
    utf16: usize,
}

impl<'a> Cursor<'a> {
    fn new(text: &'a str) -> Self {
        Cursor { text, byte: 0, line: 1, col: 1, utf16: 0 }
    }

    fn advance_to(&mut self, target: usize) {
        let target = target.min(self.text.len());
        while self.byte < target {
            let ch = match self.text[self.byte..].chars().next() {
                Some(c) => c,
                None => break,
            };
            if ch == '\n' {
                self.line += 1;
                self.col = 1;
            } else {
                self.col += 1;
            }
            self.utf16 += ch.len_utf16();
            self.byte += ch.len_utf8();
        }
    }
}

/// 值位置 token 的挂点：对象里用待挂键，数组里用当前下标。
fn value_accessor(stack: &[Frame]) -> Accessor {
    match stack.last() {
        Some(f) if f.is_obj => match f.pending_key {
            Some((s, e)) => Accessor::Key(s, e),
            None => Accessor::None,
        },
        Some(f) => Accessor::Idx(f.idx),
        None => Accessor::None,
    }
}

/// 一个值完成后：对象清 pending_key，数组推进下标。
fn after_value(stack: &mut [Frame]) {
    if let Some(f) = stack.last_mut() {
        if f.is_obj {
            f.pending_key = None;
        } else {
            f.idx += 1;
        }
    }
}

/// 与 jsonfmt 同词法的字符串扫描：返回结束下标（闭引号后一位）。
fn scan_string_shared(b: &[u8], start: usize) -> usize {
    let mut i = start + 1;
    while i < b.len() {
        match b[i] {
            b'\\' => i += 2,
            b'"' => return i + 1,
            _ => i += 1,
        }
    }
    b.len()
}

/// 数字 / true / false / null 的结束位置（宽松边界，保证前进）。
fn scan_atom_shared(b: &[u8], start: usize) -> usize {
    match b[start] {
        b't' if b.len() >= start + 4 && &b[start..start + 4] == b"true" => return start + 4,
        b'f' if b.len() >= start + 5 && &b[start..start + 5] == b"false" => return start + 5,
        b'n' if b.len() >= start + 4 && &b[start..start + 4] == b"null" => return start + 4,
        _ => {}
    }
    let mut i = start;
    if b[i] == b'-' {
        i += 1;
    }
    while i < b.len() && matches!(b[i], b'0'..=b'9' | b'.' | b'e' | b'E' | b'+' | b'-') {
        i += 1;
    }
    i.max(start + 1)
}

/// 主入口。
pub fn search(text: &str, re: &Regex) -> SearchResult {
    let b = text.as_bytes();
    let n = b.len();
    let mut hits: Vec<SearchHit> = Vec::new();
    let mut total = 0usize;
    let mut groups: HashMap<String, (usize, usize)> = HashMap::new(); // template -> (count, first_pos)
    let mut cur = Cursor::new(text);
    let mut stack: Vec<Frame> = Vec::with_capacity(16);
    let mut it = re.find_iter(text);
    let mut next = it.next();
    let mut i = 0usize;

    // 收割所有起点落在 [tok_start, tok_end) 内、且不跨结构符的命中（挂点 = acc）。
    // fn 内联成闭包会与可变借用打架，用局部 fn + 显式传参。
    fn harvest(
        text: &str,
        stack: &[Frame],
        acc: &Accessor,
        ms: usize,
        me: usize,
        cur: &mut Cursor,
        hits: &mut Vec<SearchHit>,
        total: &mut usize,
        groups: &mut HashMap<String, (usize, usize)>,
    ) {
        let path = build_path(text, stack, acc);
        let template = path_template(&path);
        *total += 1;
        match groups.get_mut(&template) {
            Some(e) => e.0 += 1,
            None => {
                if groups.len() < GROUP_MAP_CAP {
                    cur.advance_to(ms);
                    let u = cur.utf16;
                    groups.insert(template, (1, u));
                }
                // 超分组上限：只计 total，不再聚合
            }
        }
        if hits.len() < HIT_CAP {
            cur.advance_to(ms);
            let line = cur.line;
            let col = cur.col;
            let pos = cur.utf16;
            cur.advance_to(me);
            let (before, matched, after) = preview(text, ms, me);
            hits.push(SearchHit { pos, line, col, path, before, matched, after });
        }
    }

    loop {
        while i < n && matches!(b[i], b' ' | b'\t' | b'\n' | b'\r') {
            i += 1;
        }
        if i >= n {
            break;
        }
        // 丢弃落在当前 token 之前（结构符/空白区）的命中
        while let Some(m) = next {
            if m.start() >= i {
                break;
            }
            next = it.next();
        }
        let c = b[i];
        if c == b'"' {
            let is_key = stack.last().map(|f| f.is_obj && f.pending_key.is_none()).unwrap_or(false);
            let end = scan_string_shared(b, i);
            // 收割落在本字符串内的命中
            while let Some(m) = next {
                if m.start() >= end {
                    break;
                }
                if m.start() >= i && !spans_structure(m.as_str()) {
                    let acc = if is_key {
                        Accessor::Key(i + 1, end - 1)
                    } else {
                        value_accessor(&stack)
                    };
                    harvest(text, &stack, &acc, m.start(), m.end(), &mut cur, &mut hits, &mut total, &mut groups);
                }
                next = it.next();
            }
            if is_key {
                if let Some(f) = stack.last_mut() {
                    f.pending_key = Some((i + 1, end - 1));
                }
            } else {
                after_value(&mut stack);
            }
            i = end;
        } else if c == b'{' || c == b'[' {
            // 容器入栈：挂点账目不动（外层 pending_key 保持 / 数组 idx 保持），
            // build_path 沿栈拼接时自然带上父级挂点
            stack.push(Frame { is_obj: c == b'{', pending_key: None, idx: 0 });
            i += 1;
        } else if c == b'}' || c == b']' {
            stack.pop();
            after_value(&mut stack);
            i += 1;
        } else if c == b':' || c == b',' {
            i += 1;
        } else if c == b'-' || c.is_ascii_digit() || c == b't' || c == b'f' || c == b'n' {
            let end = scan_atom_shared(b, i);
            while let Some(m) = next {
                if m.start() >= end {
                    break;
                }
                if m.start() >= i && !spans_structure(m.as_str()) {
                    let acc = value_accessor(&stack);
                    harvest(text, &stack, &acc, m.start(), m.end(), &mut cur, &mut hits, &mut total, &mut groups);
                }
                next = it.next();
            }
            after_value(&mut stack);
            i = end;
        } else {
            // 非法字符：搜索侧容错跳过（严格报错是格式化器的职责）
            let ch_len = text[i..].chars().next().map(|ch| ch.len_utf8()).unwrap_or(1);
            i += ch_len;
        }
    }

    let mut group_list: Vec<SearchGroup> = groups
        .into_iter()
        .map(|(path, (count, first_pos))| SearchGroup { path, count, first_pos })
        .collect();
    group_list.sort_by(|a, b| b.count.cmp(&a.count).then(a.path.cmp(&b.path)));
    group_list.truncate(GROUP_CAP);
    SearchResult { total, hits, groups: group_list }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn do_search(text: &str, query: &str, case_sensitive: bool, is_regex: bool) -> SearchResult {
        let re = build_regex(query, case_sensitive, is_regex).unwrap();
        search(text, &re)
    }

    #[test]
    fn 值命中带路径与数组下标() {
        let src = r#"{"items":[{"data":{"text":"狼"}},{"data":{"text":"郊狼"}}]}"#;
        let r = do_search(src, "郊狼", true, false);
        assert_eq!(r.total, 1);
        assert_eq!(r.hits[0].path, "items[1].data.text");
    }

    #[test]
    fn 键名命中() {
        let src = r#"{"user":{"screen_name":"咕咚","other":1},"screen_name_x":2}"#;
        let r = do_search(src, "screen_name", true, false);
        assert_eq!(r.total, 2);
        assert_eq!(r.hits[0].path, "user.screen_name");
        assert_eq!(r.hits[1].path, "screen_name_x");
    }

    #[test]
    fn 数字命中带路径() {
        let src = r#"{"a":{"b":12345}}"#;
        let r = do_search(src, "1234", true, false);
        assert_eq!(r.total, 1);
        assert_eq!(r.hits[0].path, "a.b");
    }

    #[test]
    fn 跨结构符命中被跳过() {
        let src = r#"{"a":1,"b":2}"#;
        let r = do_search(src, r#"\d,\w"#, true, true); // 跨过逗号
        assert_eq!(r.total, 0);
    }

    #[test]
    fn 聚合模板塌缩下标() {
        let mut src = String::from(r#"{"items":["#);
        for i in 0..600 {
            if i > 0 {
                src.push(',');
            }
            src.push_str(&format!(r#"{{"text":"关键词{i}"}}"#));
        }
        src.push_str("]}");
        let r = do_search(&src, "关键词", true, false);
        assert_eq!(r.total, 600);
        assert_eq!(r.hits.len(), 500); // 明细封顶
        assert_eq!(r.groups.len(), 1);
        assert_eq!(r.groups[0].path, "items[].text");
        assert_eq!(r.groups[0].count, 600);
    }

    #[test]
    fn 大小写不敏感() {
        let src = r#"{"a":"Hello","b":"hello"}"#;
        let r = do_search(src, "hello", false, false);
        assert_eq!(r.total, 2);
        let r2 = do_search(src, "hello", true, false);
        assert_eq!(r2.total, 1);
    }

    #[test]
    fn 正则模式() {
        let src = r#"{"phones":["13800001111","13911112222"]}"#;
        let r = do_search(src, r"139\d{8}", true, true);
        assert_eq!(r.total, 1);
        assert_eq!(r.hits[0].path, "phones[1]");
    }

    #[test]
    fn 中文与emoji的utf16偏移正确() {
        // 𝄞 占 4 个 UTF-8 字节但只占 2 个 UTF-16 码元：字节偏移与 JS 下标从此分叉
        let src = r#"{"s":"a𝄞b目标c"}"#;
        let r = do_search(src, "目标", true, false);
        assert_eq!(r.total, 1);
        // UTF-16 坐标：{(1)"(1)s(1)"(1):(1)"(1)a(1)𝄞(2)b(1) → “目”在下标 10
        assert_eq!(r.hits[0].pos, 10);
        // 字节坐标则是 12（𝄞 多占 2 字节），两者必须不相等
        assert_eq!(src.find("目标").unwrap(), 12);
    }

    #[test]
    fn 顶层标量命中() {
        let r = do_search(r#""hello world""#, "world", true, false);
        assert_eq!(r.total, 1);
        assert_eq!(r.hits[0].path, "$");
    }

    #[test]
    fn 嵌套数组对象混合路径() {
        let src = r#"{"list":[{"tags":["x","关键词"]}]}"#;
        let r = do_search(src, "关键词", true, false);
        assert_eq!(r.hits[0].path, "list[0].tags[1]");
    }
}
