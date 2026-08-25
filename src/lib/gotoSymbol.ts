export interface SymbolDef {
  name: string;
  from: number;
  to: number;
}

function isIdentChar(ch: string): boolean {
  return /[\w$]/.test(ch);
}

/** 取坐标位置的单词（包含 JS 的 $，兼容 Java/Kotlin 标识符） */
export function wordAt(doc: string, pos: number): { word: string; from: number; to: number } | null {
  let start = pos;
  let end = pos;
  while (start > 0 && isIdentChar(doc[start - 1])) start--;
  while (end < doc.length && isIdentChar(doc[end])) end++;
  if (start >= end) return null;
  return { word: doc.slice(start, end), from: start, to: end };
}

/** 在一行源码里识别函数/方法/类声明名；只做同文件轻量定位，不追求完整语法。 */
function declarationNameOnLine(line: string, lang: string): { name: string; index: number } | null {
  if (lang === "kotlin") {
    const m = /^\s*(?:(?:private|public|protected|internal|override|open|final|abstract|suspend|inline|operator|infix|tailrec|external)\s+)*(?:fun|class|interface|object)\s+([A-Za-z_]\w*)/.exec(
      line
    );
    if (m) return { name: m[1], index: m.index + m[0].lastIndexOf(m[1]) };
    return null;
  }
  if (lang === "java") {
    // 排除以语句关键字开头的调用行，降低误判
    if (
      /^\s*(?:return|if|while|for|switch|catch|throw|new|assert|synchronized|case|else|super|this)\b/.test(
        line
      )
    ) {
      return null;
    }
    const m = /^\s*(?:(?:public|private|protected|static|final|synchronized|abstract|native|default)\s+)*(?:[\w$<>[\]?.]+\s+)+([A-Za-z_$][\w$]*)\s*\(/.exec(
      line
    );
    if (m) return { name: m[1], index: m.index + m[0].lastIndexOf(m[1]) };
    return null;
  }
  const keywordRes: Record<string, RegExp> = {
    javascript: /^\s*(?:(?:export|default|async)\s+)*(?:function|class|interface|enum)\s+([A-Za-z_$]\w*)/,
    typescript: /^\s*(?:(?:export|default|async)\s+)*(?:function|class|interface|enum)\s+([A-Za-z_$]\w*)/,
    python: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/,
    go: /^\s*func\s+([A-Za-z_]\w*)/,
    rust: /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
  };
  const re = keywordRes[lang];
  if (!re) return null;
  const m = re.exec(line);
  if (m) return { name: m[1], index: m.index + m[0].lastIndexOf(m[1]) };
  return null;
}

export function collectDeclarations(doc: string, lang: string): SymbolDef[] {
  const out: SymbolDef[] = [];
  const lines = doc.split("\n");
  let offset = 0;
  for (const line of lines) {
    const decl = declarationNameOnLine(line, lang);
    if (decl) {
      out.push({
        name: decl.name,
        from: offset + decl.index,
        to: offset + decl.index + decl.name.length,
      });
    }
    offset += line.length + 1;
  }
  return out;
}

/** 找同名声明：优先光标之前的最近一个，否则取全文第一个（排除点击处本身）。 */
export function findDeclaration(
  doc: string,
  lang: string,
  name: string,
  fromPos: number
): SymbolDef | null {
  const all = collectDeclarations(doc, lang).filter((d) => d.name === name);
  if (all.length === 0) return null;
  const candidates = all.filter((d) => !(fromPos >= d.from && fromPos <= d.to));
  const pool = candidates.length ? candidates : all;
  const before = pool.filter((d) => d.to <= fromPos);
  if (before.length) return before[before.length - 1];
  return pool[0];
}
