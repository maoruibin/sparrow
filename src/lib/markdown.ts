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
  if (lang === "mermaid") {
    const encoded = encodeURIComponent(token.content);
    return `<div class="mermaid-block" data-code="${encoded}"></div>`;
  }
  const rendered = defaultFence(tokens, idx, options, env, self);
  if (lang && hljs.getLanguage(lang)) {
    return rendered
      .replace("<code", `<code class="hljs"`)
      .replace("<pre", `<pre data-lang="${md.utils.escapeHtml(lang)}"`);
  }
  if (info) {
    return rendered.replace("<pre", `<pre data-lang="${md.utils.escapeHtml(lang)}"`);
  }
  return rendered;
};

// 本地图片路径 → Tauri asset URL（同步实现，路径规范化只处理 POSIX）
function resolveImagePath(src: string, fileDir?: string): string | null {
  let abs: string;
  if (src.startsWith("/")) {
    abs = src;
  } else if (fileDir) {
    abs = fileDir.endsWith("/") ? fileDir + src : fileDir + "/" + src;
  } else {
    return null;
  }
  // normalize: 处理 ./ ../ 与重复斜杠
  const parts: string[] = [];
  for (const seg of abs.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return "/" + parts.join("/");
}

const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, options, env: MarkdownEnv, self) => {
  const token = tokens[idx];
  const src = token.attrGet("src") || "";
  if (src && !/^(https?:|data:)/.test(src)) {
    const abs = resolveImagePath(src, env.fileDir);
    if (abs) {
      token.attrSet("src", convertFileSrc(abs));
    }
  }
  token.attrSet("loading", "lazy");
  const imgHtml = defaultImage(tokens, idx, options, env, self);
  const title = token.attrGet("title");
  if (title) {
    return `<figure>${imgHtml}<figcaption>${md.utils.escapeHtml(title)}</figcaption></figure>`;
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
}

// 渲染后处理：任务列表 checkbox + mermaid + 图片兜底
export async function enhanceRendered(root: HTMLElement, theme: "light" | "dark", opts?: EnhanceOptions) {
  enhanceTaskLists(root, opts);
  enhanceImages(root);
  await renderMermaid(root, theme);
}

function enhanceTaskLists(root: HTMLElement, opts?: EnhanceOptions) {
  let taskIndex = 0;
  root.querySelectorAll("li").forEach((li) => {
    const textNode = Array.from(li.childNodes).find(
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
    li.insertBefore(input, li.firstChild);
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
  });
}

let mermaidPromise: Promise<typeof import("mermaid")> | null = null;

async function renderMermaid(root: HTMLElement, theme: "light" | "dark") {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(".mermaid-block"));
  if (blocks.length === 0) return;
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid");
  }
  const mermaid = await mermaidPromise;
  mermaid.default.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: theme === "dark" ? "dark" : "default",
    fontFamily: "inherit",
  });
  for (const block of blocks) {
    const code = decodeURIComponent(block.dataset.code || "");
    const id = `mermaid-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const { svg } = await mermaid.default.render(id, code);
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
