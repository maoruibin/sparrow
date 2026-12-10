//! 流式 JSON 格式化与校验：单遍字节扫描、零依赖、不建值树（内存 O(嵌套深度)）。
//!
//! 设计要点：数字 / 字符串字面量**逐字节原样拷贝**——大整数（> 2^53，如微博的 16 位 id）、
//! `1.10` 尾零、重复键、键序全部保真，只重排结构性空白。这也是不走
//! `serde_json::Value` 往返的原因：Value 会把整数转入 u64/i64/f64，浮点字面量会被规范化。
//!
//! 校验为严格 JSON：字符串裸控制字符、尾逗号、键名后缺冒号、未闭合等都会给出带行列号的错误。

use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JsonError {
    pub line: usize,
    pub col: usize,
    pub message: String,
}

/// 由字节偏移计算行列（1 基；列为字符数）。只在出错路径调用，O(pos) 可接受。
fn err_at(b: &[u8], pos: usize, message: &str) -> JsonError {
    let pos = pos.min(b.len());
    // 输入是合法 UTF-8（Tauri 传来的 String），按字符数报列更符合编辑器习惯
    let consumed = std::str::from_utf8(&b[..pos]).unwrap_or("");
    let line = 1 + consumed.bytes().filter(|&c| c == b'\n').count();
    let line_start = consumed.rfind('\n').map(|p| p + 1).unwrap_or(0);
    let col = consumed[line_start..].chars().count() + 1;
    JsonError { line, col, message: message.to_string() }
}

#[inline]
fn skip_ws(b: &[u8], mut i: usize) -> usize {
    while i < b.len() && matches!(b[i], b' ' | b'\t' | b'\n' | b'\r') {
        i += 1;
    }
    i
}

#[inline]
fn put(out: &mut Option<String>, s: &str) {
    if let Some(o) = out {
        o.push_str(s);
    }
}

#[inline]
fn putc(out: &mut Option<String>, c: u8) {
    if let Some(o) = out {
        o.push(c as char);
    }
}

#[inline]
fn put_indent(out: &mut Option<String>, depth: usize, unit: &str) {
    if let Some(o) = out {
        o.push('\n');
        for _ in 0..depth {
            o.push_str(unit);
        }
    }
}

/// 拷贝一个完整字符串字面量（含两侧引号），返回结束下标（引号后一位）。
/// 转义对 `\\` 成对跳过；裸控制字符报错；多字节 UTF-8 逐字节原样通过。
fn scan_string(b: &[u8], mut i: usize) -> Result<usize, JsonError> {
    i += 1; // 跳过开引号
    while i < b.len() {
        match b[i] {
            b'\\' => i += 2,
            b'"' => return Ok(i + 1),
            0x00..=0x1f => return Err(err_at(b, i, "字符串中含未转义的控制字符")),
            _ => i += 1,
        }
    }
    Err(err_at(b, b.len(), "字符串未闭合"))
}

/// 数字字面量：拷贝 `[0-9.eE+-]` 连续段（宽松词法，至少一位数字），字面量原样保真。
fn scan_number(b: &[u8], start: usize) -> Result<usize, JsonError> {
    let mut i = start;
    if b[i] == b'-' {
        i += 1;
    }
    let digits_start = i;
    while i < b.len() && matches!(b[i], b'0'..=b'9' | b'.' | b'e' | b'E' | b'+' | b'-') {
        i += 1;
    }
    if i == digits_start {
        return Err(err_at(b, start, "非法数字"));
    }
    Ok(i)
}

fn scan_literal(b: &[u8], i: usize, word: &[u8]) -> Result<usize, JsonError> {
    if b.len() >= i + word.len() && &b[i..i + word.len()] == word {
        Ok(i + word.len())
    } else {
        Err(err_at(b, i, "无法识别的值（应为 true / false / null）"))
    }
}

/// 嵌套深度上限：输出空白随深度平方增长，封顶防止恶意深嵌套把内存打爆
/// （真实 API dump 深度极少超过几十层；serde_json 对 Value 的递归限深也是同一量级）。
const MAX_DEPTH: usize = 512;

/// 核心：`emit = true` 输出格式化文本；`emit = false` 仅校验（不分配输出缓冲）。
fn process(input: &str, indent_width: usize, emit: bool) -> Result<Option<String>, JsonError> {
    let b = input.as_bytes();
    if b.iter().all(|&c| matches!(c, b' ' | b'\t' | b'\n' | b'\r')) {
        return Err(JsonError { line: 1, col: 1, message: "空内容不是合法 JSON".into() });
    }
    let mut out = if emit {
        Some(String::with_capacity(input.len() + input.len() / 8 + 16))
    } else {
        None
    };
    let unit = " ".repeat(indent_width.clamp(1, 8));
    let mut stack: Vec<u8> = Vec::with_capacity(32); // b'{' 或 b'['
    let mut i = 0usize;

    // Key = 等对象键名；Value = 等任意值；Colon = 键名后的冒号；Next = 逗号或收尾符
    #[derive(PartialEq, Clone, Copy)]
    enum St {
        Key,
        Value,
        Colon,
        Next,
    }
    let mut st = St::Value;

    loop {
        i = skip_ws(b, i);
        if i >= b.len() {
            if let Some(&top) = stack.last() {
                let want = if top == b'{' { '}' } else { ']' };
                return Err(err_at(b, b.len(), &format!("JSON 不完整：缺少「{want}」")));
            }
            if st != St::Next {
                return Err(err_at(b, b.len(), "JSON 意外结束"));
            }
            break; // 顶层值完成
        }
        let c = b[i];
        match st {
            St::Key => {
                // 尾逗号会落在这里，给出专门提示
                if c == b'}' {
                    return Err(err_at(b, i, "对象中有多余的逗号（尾逗号）"));
                }
                if c != b'"' {
                    return Err(err_at(b, i, "对象键名应为字符串"));
                }
                let end = scan_string(b, i)?;
                put(&mut out, &input[i..end]);
                i = end;
                st = St::Colon;
            }
            St::Value => {
                match c {
                    b'{' | b'[' => {
                        let close = if c == b'{' { b'}' } else { b']' };
                        let j = skip_ws(b, i + 1);
                        if j < b.len() && b[j] == close {
                            // 空容器内联（VS Code 风格），整体是一个已完成的值
                            put(&mut out, &input[i..j + 1]);
                            i = j + 1;
                            st = St::Next;
                        } else {
                            if stack.len() >= MAX_DEPTH {
                                return Err(err_at(b, i, "JSON 嵌套过深（超过 512 层）"));
                            }
                            putc(&mut out, c);
                            stack.push(c);
                            put_indent(&mut out, stack.len(), &unit);
                            i += 1;
                            // 对象等键名，数组等元素
                            st = if c == b'{' { St::Key } else { St::Value };
                        }
                    }
                    b'"' => {
                        let end = scan_string(b, i)?;
                        put(&mut out, &input[i..end]);
                        i = end;
                        st = St::Next;
                    }
                    b'-' | b'0'..=b'9' => {
                        let end = scan_number(b, i)?;
                        put(&mut out, &input[i..end]);
                        i = end;
                        st = St::Next;
                    }
                    b't' => {
                        let end = scan_literal(b, i, b"true")?;
                        put(&mut out, "true");
                        i = end;
                        st = St::Next;
                    }
                    b'f' => {
                        let end = scan_literal(b, i, b"false")?;
                        put(&mut out, "false");
                        i = end;
                        st = St::Next;
                    }
                    b'n' => {
                        let end = scan_literal(b, i, b"null")?;
                        put(&mut out, "null");
                        i = end;
                        st = St::Next;
                    }
                    _ => {
                        return Err(err_at(b, i, "非法字符"));
                    }
                }
            }
            St::Colon => {
                if c == b':' {
                    put(&mut out, ": ");
                    i += 1;
                    st = St::Value;
                } else {
                    return Err(err_at(b, i, "键名后应为冒号"));
                }
            }
            St::Next => {
                if stack.is_empty() {
                    return Err(err_at(b, i, "JSON 结束后有多余内容"));
                }
                let &top = stack.last().unwrap();
                let close = if top == b'{' { b'}' } else { b']' };
                if c == b',' {
                    // 尾逗号：逗号后直接是收尾符
                    let j = skip_ws(b, i + 1);
                    if j < b.len() && b[j] == close {
                        return Err(err_at(
                            b,
                            i,
                            if top == b'{' {
                                "对象中有多余的逗号（尾逗号）"
                            } else {
                                "数组中有多余的逗号（尾逗号）"
                            },
                        ));
                    }
                    putc(&mut out, b',');
                    i += 1;
                    put_indent(&mut out, stack.len(), &unit);
                    // 对象下一项是键名，数组下一项是元素
                    st = if top == b'{' { St::Key } else { St::Value };
                } else if c == close {
                    stack.pop();
                    put_indent(&mut out, stack.len(), &unit);
                    putc(&mut out, c);
                    i += 1;
                    st = St::Next; // 容器整体是一个已完成的值
                } else {
                    return Err(err_at(b, i, "应为「,」或收尾符"));
                }
            }
        }
    }

    if emit {
        let mut o = out.take().unwrap();
        o.push('\n');
        Ok(Some(o))
    } else {
        Ok(None)
    }
}

/// 格式化（合法性与字面量保真见模块注释）。缩进宽度 1~8，超出会收敛。
pub fn format(input: &str, indent_width: usize) -> Result<String, JsonError> {
    let input = input.trim_start_matches('\u{feff}');
    match process(input, indent_width, true) {
        Ok(Some(s)) => Ok(s),
        // emit=true 时 Ok 分支必为 Some
        Ok(None) => unreachable!(),
        Err(e) => Err(e),
    }
}

/// 仅校验。
pub fn validate(input: &str) -> Result<(), JsonError> {
    let input = input.trim_start_matches('\u{feff}');
    process(input, 2, false).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fmt(s: &str, indent: usize) -> String {
        format(s, indent).unwrap()
    }

    #[test]
    fn 基本重排() {
        let out = fmt(r#"{"a":1,"b":[1,2,{"c":null}]}"#, 2);
        assert_eq!(
            out,
            "{\n  \"a\": 1,\n  \"b\": [\n    1,\n    2,\n    {\n      \"c\": null\n    }\n  ]\n}\n"
        );
    }

    #[test]
    fn 空容器内联() {
        assert_eq!(fmt(r#"{"a":{},"b":[]}"#, 2), "{\n  \"a\": {},\n  \"b\": []\n}\n");
    }

    #[test]
    fn 大整数保真_超js精度() {
        // 5334735887011586 > 2^53，JSON.parse 会失真；这里必须逐字节不变
        let src = r#"{"id":5334735887011586,"mid":9007199254740993}"#;
        let out = fmt(src, 2);
        assert!(out.contains("5334735887011586"));
        assert!(out.contains("9007199254740993"));
    }

    #[test]
    fn 浮点尾零与原始写法保真() {
        let out = fmt(r#"{"a":1.10,"b":1e+5,"c":-0.0}"#, 2);
        assert!(out.contains("1.10"));
        assert!(out.contains("1e+5"));
        assert!(out.contains("-0.0"));
    }

    #[test]
    fn 重复键与键序保真() {
        let out = fmt(r#"{"k":1,"k":2,"a":3}"#, 2);
        let k1 = out.find("\"k\": 1").unwrap();
        let k2 = out.find("\"k\": 2").unwrap();
        assert!(k1 < k2);
        assert!(k1 < out.find("\"a\": 3").unwrap());
    }

    #[test]
    fn 字符串转义原样保留() {
        let out = fmt(r#"{"s":"a\nbé𝄞 \"q\" \\ end"}"#, 2);
        assert!(out.contains("a\\nbé𝄞 \\\"q\\\" \\\\ end"));
    }

    #[test]
    fn 幂等() {
        let src = r#"{"a":1,"b":[1,2,{"c":"x"}],"d":{"e":true}}"#;
        let once = fmt(src, 4);
        let twice = fmt(&once, 4);
        assert_eq!(once, twice);
    }

    #[test]
    fn 缩进宽度() {
        let out = fmt("[1]", 4);
        assert_eq!(out, "[\n    1\n]\n");
    }

    #[test]
    fn 错误_尾逗号() {
        let e = format(r#"{"a":1,}"#, 2).unwrap_err();
        assert!(e.message.contains("尾逗号"));
        assert_eq!(e.line, 1);
    }

    #[test]
    fn 错误_未闭合带行号() {
        let e = format("{\n  \"a\": 1", 2).unwrap_err();
        assert!(e.message.contains('}'));
        assert_eq!(e.line, 2);
    }

    #[test]
    fn 错误_键名缺冒号() {
        let e = format(r#"{"a" 1}"#, 2).unwrap_err();
        assert!(e.message.contains("冒号"));
    }

    #[test]
    fn 错误_键名非字符串() {
        let e = format("{1:2}", 2).unwrap_err();
        assert!(e.message.contains("键名"));
    }

    #[test]
    fn 错误_顶层多余内容() {
        let e = format("{}{}", 2).unwrap_err();
        assert!(e.message.contains("多余"));
    }

    #[test]
    fn 错误_裸控制字符() {
        let e = format("{\"a\":\"x\x01y\"}", 2).unwrap_err();
        assert!(e.message.contains("控制字符"));
    }

    #[test]
    fn 校验通过_中文与emoji() {
        validate(r#"{"名字":"值","emoji":"🦋","arr":["混合中文"]}"#).unwrap();
    }

    #[test]
    fn 深嵌套_合理深度通过() {
        let depth = 200;
        let mut src = String::new();
        for _ in 0..depth {
            src.push('[');
        }
        for _ in 0..depth {
            src.push(']');
        }
        let out = format(&src, 1).unwrap();
        assert_eq!(out.matches('[').count(), depth);
        assert_eq!(out.matches(']').count(), depth);
    }

    #[test]
    fn 深嵌套_超限报错不爆内存() {
        // 100k 层嵌套：迭代栈不溢出，但超过深度上限直接报错（输出空白是平方级）
        let depth = 100_000;
        let mut src = String::new();
        for _ in 0..depth {
            src.push('[');
        }
        for _ in 0..depth {
            src.push(']');
        }
        let e = format(&src, 1).unwrap_err();
        assert!(e.message.contains("嵌套过深"));
    }
}
