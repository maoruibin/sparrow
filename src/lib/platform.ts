/**
 * 平台工具层：所有「Mac / Windows 表现不同」的判断集中在这里，
 * 业务代码不散写 navigator.userAgent / 分隔符解析。
 */

/** 是否 macOS（Tauri WebView 的 UA 与系统浏览器一致） */
export const isMac =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);

/** 是否 Windows */
export const isWindows =
  typeof navigator !== "undefined" && /Win/i.test(navigator.platform || navigator.userAgent);

/** 快捷键修饰键显示：Mac ⌘ / 其他 Ctrl */
export const mod = (): string => (isMac ? "⌘" : "Ctrl+");

/** 快捷键 Shift 显示：Mac ⇧ / 其他 Shift+ */
export const modShift = (): string => (isMac ? "⌘⇧" : "Ctrl+Shift+");

/** 路径分隔符：Windows 兼容 \ */
const SEP_RE = /[\\/]/;

/** 取路径最后一段文件名（兼容 / 和 \） */
export function basename(p: string): string {
  if (!p) return p;
  const parts = p.split(SEP_RE).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : p;
}

/** 取路径目录部分（兼容 / 和 \），无分隔符返回 "" */
export function dirname(p: string): string {
  const idx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return idx >= 0 ? p.slice(0, idx) : "";
}

/** 路径是否包含目录部分（兼容 / 和 \） */
export function hasDir(p: string): boolean {
  return p.includes("/") || p.includes("\\");
}

/** 路径归一化为 / 分隔（供图片相对路径解析等场景） */
export function toPosix(p: string): string {
  return p.replace(/\\/g, "/");
}
