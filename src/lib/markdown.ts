import MarkdownIt from "markdown-it";
import footnote from "markdown-it-footnote";
import hljs from "highlight.js/lib/common";

import { convertFileSrc } from "@tauri-apps/api/core";

export interface MarkdownEnv {
  fileDir?: string;
}

export interface TaskLine {
  /** 0-based 行号，对应源文件内容 */
  line: number;
  checked: boolean;
}

const md = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: false,
  highlight: (str, lang) => {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return hljs.highlight(str, { language: lang, ignoreIllegals: true }).value;
      } catch {
        /* fall through */
      }
    }
    return "";
  },
}).use(footnote);

// 块级元素带源码行号（data-line）：预览模式右键「复制所在行地址」
// 由点击位置向上反查源码行用。map 为 [起始行, 结束行)（0-based）。
md.core.ruler.push("source_line", (state) => {
  for (const t of state.tokens) {
    if (t.map && t.nesting === 1) {
      t.attrSet("data-line", String(t.map[0] + 1));
    }
  }
});

const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]\s+/;

/** 扫描源文件里的任务列表行（- [ ] / - [x] / 1. [ ] 等），按文档顺序返回 */
export function scanTaskLines(content: string): TaskLine[] {
  const out: TaskLine[] = [];
  content.split("\n").forEach((line, i) => {
    const m = TASK_RE.exec(line);
    if (m) out.push({ line: i, checked: m[2] === "x" || m[2] === "X" });
  });
  return out;
}

// 自定义 fence：mermaid 代码块渲染成占位容器，由渲染后处理加载
const defaultFence = md.renderer.rules.fence!;
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const info = token.info ? token.info.trim() : "";
  const lang = info.split(/\s+/)[0].toLowerCase();
  // fence 走自定义 renderer，token 自身 attrs 不会被默认实现输出，这里手动补 data-line
  const line = token.map ? ` data-line="${token.map[0] + 1}"` : "";
  if (lang === "mermaid") {
    const encoded = encodeURIComponent(token.content);
    return `<div class="mermaid-block"${line} data-code="${encoded}"></div>`;
  }
  const rendered = defaultFence(tokens, idx, options, env, self);
  if (lang && hljs.getLanguage(lang)) {
    return rendered
      .replace("<code", `<code class="hljs"`)
      .replace("<pre", `<pre data-lang="${md.utils.escapeHtml(lang)}"${line}`);
  }
  if (info) {
    return rendered.replace("<pre", `<pre data-lang="${md.utils.escapeHtml(lang)}"${line}`);
  }
  return line ? rendered.replace("<pre", `<pre${line}`) : rendered;
};

// 本地图片路径 → Tauri asset URL（同步实现，兼容 POSIX 与 Windows 盘符路径）
function resolveImagePath(src: string, fileDir?: string): string | null {
  let abs: string;
  if (/^([a-zA-Z]:)?[\\/]/.test(src)) {
    abs = src; // 绝对路径：POSIX / 开头或 Windows 盘符
  } else if (fileDir) {
    abs = /[\\/]$/.test(fileDir) ? fileDir + src : fileDir + "/" + src;
  } else {
    return null;
  }
  // normalize: 处理 ./ ../ 与重复斜杠；统一为 / 分隔
  const posix = abs.replace(/\\/g, "/");
  const drive = posix.match(/^[a-zA-Z]:/)?.[0];
  const parts: string[] = [];
  for (const seg of posix.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  const joined = parts.filter((s) => s !== drive).join("/");
  return drive ? `${drive}/${joined}` : `/${joined}`;
}

const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, options, env: MarkdownEnv, self) => {
  const token = tokens[idx];
  const src = token.attrGet("src") || "";
  if (src) token.attrSet("data-orig", src);
  if (src && !/^(https?:|data:)/.test(src)) {
    // markdown-it 会把链接里的中文、空格等做 percent 编码，先解码还原真实路径；
    // 否则 convertFileSrc 会再编码一次，asset 协议按字面 %XX 找不到文件
    let rawSrc = src;
    try {
      rawSrc = decodeURIComponent(src);
    } catch {
      /* 非法编码保留原值 */
    }
    const abs = resolveImagePath(rawSrc, env.fileDir);
    if (abs) {
      token.attrSet("src", convertFileSrc(abs));
    }
  }
  token.attrSet("loading", "lazy");
  const imgHtml = defaultImage(tokens, idx, options, env, self);
  const caption = token.attrGet("title") || token.attrGet("alt");
  if (caption) {
    return `<figure>${imgHtml}<figcaption>${md.utils.escapeHtml(caption)}</figcaption></figure>`;
  }
  return imgHtml;
};

export function renderMarkdown(content: string, fileDir?: string): string {
  const env: MarkdownEnv = { fileDir };
  return md.render(content, env);
}

export interface EnhanceOptions {
  taskLines?: TaskLine[];
  onTaskToggle?: (line: number, checked: boolean) => void;
  onToast?: (msg: string) => void;
}

// 渲染后处理：任务列表 checkbox + mermaid + 图片兜底
export async function enhanceRendered(root: HTMLElement, theme: "light" | "dark", opts?: EnhanceOptions) {
  enhanceTaskLists(root, opts);
  enhanceImages(root);
  enhanceCodeBlocks(root, opts);
  await renderMermaid(root, theme);
}

function enhanceTaskLists(root: HTMLElement, opts?: EnhanceOptions) {
  let taskIndex = 0;
  root.querySelectorAll("li").forEach((li) => {
    // 松散列表（项间有空行）会渲染成 <li><p>[ ] xxx</p></li>，需取直接子元素 p
    const container =
      (Array.from(li.children).find((el) => el.tagName === "P") as HTMLElement | null) ?? li;
    const textNode = Array.from(container.childNodes).find(
      (n) => n.nodeType === Node.TEXT_NODE
    ) as Text | undefined;
    if (!textNode) return;
    const m = /^\[([ xX])\]\s*/.exec(textNode.textContent || "");
    if (!m) return;
    textNode.textContent = textNode.textContent!.slice(m[0].length);
    li.classList.add("task-list-item");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "task-checkbox";
    input.checked = m[1] === "x" || m[1] === "X";
    if (opts?.onTaskToggle) {
      input.disabled = false;
      const target = opts.taskLines?.[taskIndex];
      if (target) {
        li.dataset.taskLine = String(target.line);
        input.addEventListener("change", () => {
          opts.onTaskToggle?.(target.line, input.checked);
        });
      }
    } else {
      input.disabled = true;
    }
    container.insertBefore(input, container.firstChild);
    // 已完成项：文本划线置灰
    if (input.checked) {
      const span = document.createElement("span");
      span.className = "task-done";
      textNode.replaceWith(span);
      span.appendChild(textNode);
    }
    taskIndex++;
  });
}

function enhanceImages(root: HTMLElement) {
  root.querySelectorAll("img").forEach((img) => {
    if (img.dataset.errHandled) return;
    img.dataset.errHandled = "1";
    img.addEventListener("error", () => {
      const label = img.alt || img.getAttribute("src") || "未知图片";
      const span = document.createElement("span");
      span.className = "img-error";
      span.textContent = `🖼 图片加载失败：${label}`;
      img.replaceWith(span);
    });
    img.addEventListener("click", () => {
      openLightbox(img.currentSrc || img.src, img.alt);
    });
  });
}

let lightboxEl: HTMLDivElement | null = null;
let lightboxEsc: ((e: KeyboardEvent) => void) | null = null;

function closeLightbox() {
  if (lightboxEl) {
    lightboxEl.remove();
    lightboxEl = null;
  }
  if (lightboxEsc) {
    document.removeEventListener("keydown", lightboxEsc);
    lightboxEsc = null;
  }
}

function openLightbox(src: string, alt?: string) {
  closeLightbox();
  const overlay = document.createElement("div");
  overlay.className = "md-lightbox";
  const img = document.createElement("img");
  img.src = src;
  img.alt = alt ?? "";
  overlay.appendChild(img);
  if (alt) {
    const cap = document.createElement("div");
    cap.className = "md-lightbox-cap";
    cap.textContent = alt;
    overlay.appendChild(cap);
  }
  overlay.addEventListener("click", closeLightbox);
  const onEsc = (e: KeyboardEvent) => {
    if (e.key === "Escape") closeLightbox();
  };
  document.addEventListener("keydown", onEsc);
  lightboxEsc = onEsc;
  document.body.appendChild(overlay);
  lightboxEl = overlay;
}

// 代码块：悬停显示一键复制
function enhanceCodeBlocks(root: HTMLElement, opts?: EnhanceOptions) {
  root.querySelectorAll("pre").forEach((pre) => {
    if (pre.classList.contains("mermaid-error")) return;
    if (pre.querySelector(".code-copy")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "code-copy";
    btn.textContent = "复制";
    btn.setAttribute("aria-label", "复制代码");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const code = (pre.querySelector("code") as HTMLElement | null)?.innerText ?? pre.innerText;
      navigator.clipboard.writeText(code);
      btn.textContent = "已复制";
      opts?.onToast?.("已复制代码");
      window.setTimeout(() => (btn.textContent = "复制"), 1200);
    });
    pre.appendChild(btn);
  });
}

let mermaidPromise: Promise<typeof import("mermaid")> | null = null;
const mermaidCache = new Map<string, string>();
let mermaidTheme: "light" | "dark" | null = null;

/** 缓存占位前缀：存缓存时把随机 id 前缀归一，插入 DOM 时再换回唯一前缀，避免重复 id */
const MERMAID_CACHE_PREFIX = "mermaid-cache";

/** mermaid 渲染结果缓存：同一段代码只渲染一次，SVG 内 id 前缀换掉避免冲突 */
function cachedMermaidSvg(code: string, theme: "light" | "dark"): string | null {
  return mermaidCache.get(`${theme}\n${code}`) ?? null;
}

function storeMermaidSvg(code: string, theme: "light" | "dark", svg: string, idPrefix: string) {
  if (mermaidCache.size > 100) {
    const oldest = mermaidCache.keys().next().value;
    if (oldest !== undefined) mermaidCache.delete(oldest);
  }
  // 归一化：把随机 id 前缀（含 url(#) 引用）换成固定占位，避免多实例重复 id
  const normalized = svg.replaceAll(idPrefix, MERMAID_CACHE_PREFIX);
  mermaidCache.set(`${theme}\n${code}`, normalized);
}

async function renderMermaid(root: HTMLElement, theme: "light" | "dark") {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(".mermaid-block"));
  if (blocks.length === 0) return;
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid");
  }
  const mermaid = await mermaidPromise;
  if (mermaidTheme !== theme) {
    mermaid.default.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: theme === "dark" ? "dark" : "default",
      fontFamily: "inherit",
    });
    mermaidTheme = theme;
  }
  for (const block of blocks) {
    const code = decodeURIComponent(block.dataset.code || "");
    const cached = cachedMermaidSvg(code, theme);
    if (cached) {
      const uid = Math.random().toString(36).slice(2, 10);
      block.innerHTML = cached.replace(new RegExp(MERMAID_CACHE_PREFIX, "g"), `mermaid-${uid}`);
      continue;
    }
    const uid = Math.random().toString(36).slice(2, 10);
    const id = `mermaid-${uid}`;
    try {
      const { svg } = await mermaid.default.render(id, code);
      storeMermaidSvg(code, theme, svg, id);
      block.innerHTML = svg;
    } catch (e) {
      block.innerHTML = `<pre class="mermaid-error">图表渲染失败：${md.utils.escapeHtml(String(e))}</pre>`;
    }
  }
}

// 提取纯文本（用于复制）
export function extractText(html: string): string {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.innerText;
}

interface LineAnchor {
  line: number;
  top: number;
}

function collectLineAnchors(scrollEl: HTMLElement, mdEl: HTMLElement): LineAnchor[] {
  const scrollRect = scrollEl.getBoundingClientRect();
  const base = scrollEl.scrollTop - scrollRect.top;
  const nodes = mdEl.querySelectorAll<HTMLElement>("[data-line]");
  const byLine = new Map<number, number>();
  for (const el of nodes) {
    const line = Number(el.dataset.line);
    if (!Number.isFinite(line) || line < 1) continue;
    const top = el.getBoundingClientRect().top + base;
    if (!byLine.has(line)) byLine.set(line, top);
  }
  return Array.from(byLine.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([line, top]) => ({ line, top }));
}

/** 读取预览区当前视口顶部对应的 1-based 源码行号（用于分栏滚动同步与切模式保位） */
export function getPreviewTopLine(scrollEl: HTMLElement, mdEl: HTMLElement): number {
  if (scrollEl.scrollTop <= 2) return 1;
  const anchors = collectLineAnchors(scrollEl, mdEl);
  if (!anchors.length) return 1;
  const probe = scrollEl.scrollTop + 24;
  let prevIdx = -1;
  for (let i = 0; i < anchors.length; i++) {
    if (anchors[i].top <= probe) prevIdx = i;
    else break;
  }
  if (prevIdx < 0) return anchors[0].line;
  const a = anchors[prevIdx];
  const b = anchors[prevIdx + 1];
  if (!b || b.top <= a.top) return a.line;
  const ratio = (probe - a.top) / (b.top - a.top);
  return Math.max(1, Math.round(a.line + ratio * (b.line - a.line)));
}

/** 将预览区滚动到指定 1-based 源码行号（按相邻 [data-line] 块线性插值） */
export function scrollPreviewToLine(scrollEl: HTMLElement, mdEl: HTMLElement, line: number): void {
  if (line <= 1) {
    scrollEl.scrollTop = 0;
    return;
  }
  const anchors = collectLineAnchors(scrollEl, mdEl);
  if (!anchors.length) return;
  let prevIdx = -1;
  for (let i = 0; i < anchors.length; i++) {
    if (anchors[i].line <= line) prevIdx = i;
    else break;
  }
  if (prevIdx < 0) {
    scrollEl.scrollTop = Math.max(0, anchors[0].top - 24);
    return;
  }
  const a = anchors[prevIdx];
  const b = anchors[prevIdx + 1];
  if (!b || b.line <= a.line) {
    scrollEl.scrollTop = Math.max(0, a.top - 24);
    return;
  }
  const ratio = (line - a.line) / (b.line - a.line);
  scrollEl.scrollTop = Math.max(0, a.top + ratio * (b.top - a.top) - 24);
}
