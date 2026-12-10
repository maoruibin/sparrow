import type { Extension } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
// JSON 用 Lezer 正式语法（Object/Array 自带 foldNodeProp，支撑折叠 gutter），
// 其余语言继续走轻量 stream 模式
import { json as jsonLanguage } from "@codemirror/lang-json";
import { javascript, typescript } from "@codemirror/legacy-modes/mode/javascript";
import { c, cpp, java, csharp, kotlin, scala, dart, objectiveC } from "@codemirror/legacy-modes/mode/clike";
import { python } from "@codemirror/legacy-modes/mode/python";
import { go } from "@codemirror/legacy-modes/mode/go";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { standardSQL } from "@codemirror/legacy-modes/mode/sql";
import { xml, html } from "@codemirror/legacy-modes/mode/xml";
import { css, sCSS, less } from "@codemirror/legacy-modes/mode/css";
import { sass } from "@codemirror/legacy-modes/mode/sass";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { pascal } from "@codemirror/legacy-modes/mode/pascal";
import { groovy } from "@codemirror/legacy-modes/mode/groovy";
import { haskell } from "@codemirror/legacy-modes/mode/haskell";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { basename } from "./platform";

/** 扩展名 → 高亮语言名。未列出的扩展名保持纯文本。 */
const EXT_LANG: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  json: "json",
  json5: "json",
  jsonc: "json",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ini: "properties",
  conf: "properties",
  cfg: "properties",
  env: "properties",
  properties: "properties",
  xml: "xml",
  svg: "xml",
  html: "html",
  htm: "html",
  vue: "html",
  svelte: "html",
  astro: "html",
  css: "css",
  scss: "scss",
  sass: "sass",
  less: "less",
  py: "python",
  pyw: "python",
  go: "go",
  rs: "rust",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  dart: "dart",
  m: "objectiveC",
  mm: "objectiveC",
  rb: "ruby",
  gemspec: "ruby",
  rake: "ruby",
  pl: "perl",
  pm: "perl",
  pas: "pascal",
  pp: "pascal",
  groovy: "groovy",
  gradle: "groovy",
  hs: "haskell",
  lua: "lua",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  fish: "shell",
  ps1: "powershell",
  psd1: "powershell",
  psm1: "powershell",
  sql: "sql",
  diff: "diff",
  patch: "diff",
};

/** 语言名 → CodeMirror 扩展。markdown/json 用 Lezer，其余走轻量 stream 模式。 */
const LANG_EXT: Record<string, Extension> = {
  javascript: StreamLanguage.define(javascript),
  typescript: StreamLanguage.define(typescript),
  json: jsonLanguage(),
  yaml: StreamLanguage.define(yaml),
  toml: StreamLanguage.define(toml),
  properties: StreamLanguage.define(properties),
  xml: StreamLanguage.define(xml),
  html: StreamLanguage.define(html),
  css: StreamLanguage.define(css),
  scss: StreamLanguage.define(sCSS),
  sass: StreamLanguage.define(sass),
  less: StreamLanguage.define(less),
  python: StreamLanguage.define(python),
  go: StreamLanguage.define(go),
  rust: StreamLanguage.define(rust),
  swift: StreamLanguage.define(swift),
  c: StreamLanguage.define(c),
  cpp: StreamLanguage.define(cpp),
  csharp: StreamLanguage.define(csharp),
  java: StreamLanguage.define(java),
  kotlin: StreamLanguage.define(kotlin),
  scala: StreamLanguage.define(scala),
  dart: StreamLanguage.define(dart),
  objectiveC: StreamLanguage.define(objectiveC),
  ruby: StreamLanguage.define(ruby),
  perl: StreamLanguage.define(perl),
  pascal: StreamLanguage.define(pascal),
  groovy: StreamLanguage.define(groovy),
  haskell: StreamLanguage.define(haskell),
  lua: StreamLanguage.define(lua),
  shell: StreamLanguage.define(shell),
  powershell: StreamLanguage.define(powerShell),
  sql: StreamLanguage.define(standardSQL),
  diff: StreamLanguage.define(diff),
};

/** 根据文件路径返回编辑器语言名；Markdown 在调用方已单独判断。 */
export function languageNameForPath(path: string | null): string | null {
  if (!path) return null;
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  return EXT_LANG[name.slice(dot + 1).toLowerCase()] ?? null;
}

/** 把语言名解析为 CodeMirror 扩展；text/null 返回空扩展。 */
export function resolveLanguageExtension(name: string | null | undefined): Extension {
  if (!name || name === "text") return [];
  if (name === "md") return markdown({ base: markdownLanguage });
  return LANG_EXT[name] ?? [];
}
