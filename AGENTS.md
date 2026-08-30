# AGENTS.md（麻雀 Sparrow · 桌面版）

> macOS + Windows 桌面 Markdown 阅读器 & 编辑器：本地优先、秒开、免费开源、不到 10MB、不需要账号。是 Android 版「麻雀 MD」（`../dong-md-main/`）的桌面兄弟，GitHub 开源仓库名 maoruibin/sparrow。
> **最后核实：2026-08-30（对照 tauri.conf.json 1.0.7 与最近 commit 8eb4f5f）**

上级规范必读，本文只写麻雀 Sparrow 特化，不重复其内容：

- [`../AGENTS.md`](../AGENTS.md) —— 生态总纲：日志 / 提交纪律 / intent 规范 / 设计规范 / 发版
- [`../docs/ai-logging-verification.md`](../docs/ai-logging-verification.md) —— AI 日志与验证规范
- [`design.md`](./design.md) —— 本项目 UI 设计规范（token 以 `src/App.css`、`src/styles/markdown.css` 的 CSS 变量为准，改 UI 前必读）

## 0. 项目快照

| 维度 | 值 |
|---|---|
| 技术栈 | Tauri 2（Rust 后端）+ React 19 + TypeScript + Vite 7 + pnpm；编辑器 CodeMirror 6，预览 markdown-it + mermaid + highlight.js |
| 应用标识 | `name.gudong.sparrow`（产品名 Sparrow；本地目录沿用旧名 mdlite） |
| 版本 | 以 `src-tauri/tauri.conf.json` 为准（与 `package.json`、`src-tauri/Cargo.toml` 三处同步 bump） |
| 平台 | macOS（aarch64 + x86_64 DMG）+ Windows（NSIS 安装包，免管理员） |
| 分支模型 | main 单分支直接开发；只本地 commit，不自动 push |
| 数据 | 本地优先：设置 / 日志 / 图床注册表在 `~/.sparrow/`（从旧 `~/.mdlite` 自动迁移），笔记文件本体留在原目录不动 |
| 上下文工具 | graft 代码知识图谱（`graft/`，本地可再生、不入库）——查代码先 `graft ask`，见文末托管块 |

## 1. 目录地图（核心模块 ★）

```
src/                            前端（React）
├── App.tsx                     ★ 主窗口全部逻辑（约 1500 行：Tab/文档状态/菜单/对话框/搜索/自动保存）
├── main.tsx                    入口（多窗口：非 main 窗口走独立渲染分支）
├── components/
│   ├── MarkdownEditor.tsx      ★ CodeMirror 6 编辑器封装
│   ├── Sidebar.tsx             目录树 / 最近文件
│   ├── QuickSwitcher.tsx       Cmd+P 万能打开
│   ├── SearchPanel.tsx         工作区内容搜索（grep 式）
│   ├── SettingsView.tsx        设置页（图床 / 日志入口）
│   └── WindowControls / ContextMenu / GoToLine / ContentWidthPicker / Dialog / Segmented / Toggle / Icon
├── lib/
│   ├── tauri.ts                ★ invoke 封装：看这个文件就知道后端有哪些命令
│   ├── markdown.ts             markdown-it 渲染管线（脚注 / mermaid / highlight）
│   └── platform.ts / editorLanguages.ts / gotoSymbol.ts
└── styles/markdown.css         预览排版 token（配合 design.md）

src-tauri/                      Rust 后端
├── tauri.conf.json             ★ 应用配置（窗口 1100x760 / 文件关联 md+txt / asset 协议）
├── tauri.windows.conf.json     Windows 覆盖（无装饰自定义标题栏 + NSIS currentUser 安装）
└── src/
    ├── lib.rs                  ★ 全部约 38 个 tauri command（按 `// =====` 分节：文件 IO /
    │                               图床 S3 上传+images.json 注册表 / 行为日志 / 外部唤起与单实例
    │                               转发 / macOS「打开方式」冷启动缓冲 / Cmd+P 路径解析+Spotlight /
    │                               工作区内容搜索）
    ├── logger.rs               行为日志（~/.sparrow/logs/YYYY-MM-DD.jsonl，单文件 500 条裁 150，留 7 天，绝不 panic）
    └── main.rs                 进程入口

docs/                           官网静态页（maoruibin.github.io/sparrow/，含二维码引流 Android 版）
graft/                          代码知识图谱（gitignore，本地 `graft build` 再生）
```

## 2. 开发约定（项目特有）

- 后端加命令：`lib.rs` 写 `#[tauri::command]` + 注册进 `invoke_handler`，同步补 `src/lib/tauri.ts` 的 `api` 封装。
- 行为日志统一走 `logger.rs`（旁路、互斥写、按天 JSONL）；前端经 `log_event` 命令落同一条链。
- 外部唤起链路：Finder 右键「新建」/ 双击关联文件 / argv 经 tauri-plugin-single-instance 转发到已运行实例，前端 `drain_pending_open_file` 消费；改这条链要兼顾冷启动缓冲与热启动转发两条路径。
- 二进制判定 `is_likely_binary` 有 8KB 边界采样逻辑，改前先读注释；UTF-8 截断判断要兼容 `error_len` 为 None 的情况（踩过坑）。
- 版本号三处同步：`package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml`。
- 大改后跑 `graft build` 刷新图谱（确定性、$0）。

## 3. 常用命令

```bash
pnpm install                    # 首次
pnpm tauri dev                  # 本地开发（起 vite + Tauri 窗口）
pnpm build                      # 前端 tsc + vite 构建
cd src-tauri && cargo check     # 后端快速检查（历次 commit 以此自证）
pnpm tauri build                # 打安装包（macOS 出 DMG / Windows 出 NSIS）
```

## 4. 发版 / 分发

- **主渠道：GitHub Releases**（github.com/maoruibin/sparrow）。推 `v*` tag 触发 `.github/workflows/release.yml`，三目标并行构建（mac-arm64 原生 / mac-x64 交叉编译 / windows-x64 NSIS），汇聚成同一份 Release 草稿；macOS 包无证书时自动 ad-hoc 签名兜底。
- 推 tag 属外向操作，需咕咚明确要求后才 push；本地也可直接 `pnpm tauri build` 出 DMG 手工上传（1.0.7 即本机 aarch64 DMG）。
- 官网 maoruibin.github.io/sparrow/（源码在本仓库 `docs/`），README 中英双语，与 Android 版互相引流。

<!-- graft:start -->
## Graft — repo context graph

This repo is indexed in `graft/`: small linked markdown nodes that explain each
system and carry exact file:line spans, kept in sync with the code through git.

For ANY task here — understanding how something works, finding where code lives,
or scoping a change — get context from the graph before grepping or opening
source files. Re-ask freely (it's cheap) and reuse literal identifiers you
already have (symbol, error string, file name) as the query. New to this repo?
Run `graft map` first — a token-budgeted orientation (dir clusters, hubs,
hotspots), no LLM, no key.

- Run `graft ask "<your question>" --source` → ranked nodes with the relevant
  code spans inlined (each hit's ≤8-line crux by default; `--full` for whole
  definitions when the crux isn't enough). Match the tool to the task shape:
  for understanding or editing, the top node IS the answer — cite its
  `covers:` file:line spans and edit straight from `--source`. For
  exhaustive tasks ("every occurrence / every caller of this pattern"), ranked
  results are top-N, not complete — run `graft grep "<literal>"` instead
  (exhaustive over indexed files, grouped by enclosing symbol), falling back
  to raw `grep -rn` only for unindexed files.
- `graft skeleton <file>` → every definition's signature + span, ~10× cheaper
  than reading the file; use it to skim an API surface.
- `graft callers <symbol>` gives precomputed, exact edges — who calls this.
  Add `--direction out` for what it calls, or `--depth N` to walk
  transitively for the full blast radius. For structural questions, skip
  ranking and use this directly.
- Or browse: `graft/INDEX.md` lists every node; follow the links.
- Monorepos and folders of multiple repos rank fairly across sub-projects —
  hits carry `[scope/]` labels naming which one they're from. Narrow with
  `graft ask "<task>" --in <scope>/` once you know where you're working.

If a returned span is truncated ("+N more lines"), open the file at that exact
range before finalizing. Only open source files when a node genuinely lacks a
needed detail, and then at the exact file:line the node points to — never
re-read whole files.

After big code changes, refresh the graph with `graft build` (deterministic,
no API key, $0).
<!-- graft:end -->
