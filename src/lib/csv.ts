/** CSV/TSV 解析与 TSV 序列化（RFC 4180：引号包裹、引号内换行/分隔符、"" 转义、BOM） */

export const CSV_EXTS = ["csv", "tsv"];

export function isCsvPath(path: string | null): boolean {
  if (!path) return false;
  const m = path.match(/\.([^.]+)$/);
  return !!m && CSV_EXTS.includes(m[1].toLowerCase());
}

/** 首行里 , 与 ; 出现次数多者胜出；平局或都为 0 时默认 , */
function detectDelimiter(line: string, fallback: string): string {
  let comma = 0;
  let semi = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted) {
      if (c === ",") comma++;
      else if (c === ";") semi++;
    }
  }
  if (comma > semi) return ",";
  if (semi > comma) return ";";
  return fallback;
}

/**
 * 解析为二维数组（行列不齐时保留原样，渲染端补空单元格）。
 * tsv 用 Tab 分隔；csv 自动嗅探 , / ;。
 */
export function parseCsv(text: string, ext: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  // 嗅探只做一次：以首个换行前的内容为准
  const delim =
    ext === "tsv"
      ? "\t"
      : detectDelimiter(src.slice(0, src.indexOf("\n") > 0 ? src.indexOf("\n") : src.length), ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldWasQuoted = false;

  const pushField = () => {
    row.push(field);
    field = "";
    fieldWasQuoted = false;
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"' && !fieldWasQuoted && field === "") {
      inQuotes = true;
      fieldWasQuoted = true;
      continue;
    }
    if (c === delim) {
      pushField();
    } else if (c === "\n") {
      pushRow();
    } else if (c === "\r") {
      if (src[i + 1] === "\n") i++;
      pushRow();
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) pushRow();
  // 去掉末尾完全空的行为（文件以换行结尾）
  while (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") {
    rows.pop();
  }
  return rows;
}

/** 单元格转义：含 Tab/引号/换行时用引号包裹（粘贴到表格软件通常不需要，但保证不串列） */
function tsvEscape(v: string): string {
  if (/[\t\n\r"]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

/** 序列化为 Tab 分隔文本，Excel / WPS / 飞书表格粘贴时自动按单元格落位 */
export function toTsv(rows: string[][]): string {
  return rows.map((r) => r.map(tsvEscape).join("\t")).join("\n");
}
