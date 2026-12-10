# docs/code-map.md（麻雀 Sparrow / mdlite）

> 从 AGENTS.md 下沉的目录地图（2026-11-19 精简迁移，内容为原文搬运）。
> 注意：本目录 `docs/` 同时是官网静态页源码（maoruibin.github.io/sparrow/）。

## 目录地图（核心模块 ★）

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
│   ├── ScrollToTop.tsx         长文快速跳转胶囊（到顶/到底 + 阅读进度槽，滚过一屏才淡入）
│   └── WindowControls / ContextMenu / GoToLine / ContentWidthPicker / Dialog / Segmented / Toggle / Icon
├── lib/
│   ├── tauri.ts                ★ invoke 封装：看这个文件就知道后端有哪些命令
│   ├── markdown.ts             markdown-it 渲染管线（脚注 / mermaid / highlight）
│   └── platform.ts / editorLanguages.ts / gotoSymbol.ts
└── styles/markdown.css         预览排版 token（配合 design.md）

src-tauri/                      Rust 后端
├── tauri.conf.json             ★ 应用配置（窗口 1100x760 / 文件关联 md+txt+json / asset 协议）
├── tauri.windows.conf.json     Windows 覆盖（无装饰自定义标题栏 + NSIS currentUser 安装）
└── src/
    ├── lib.rs                  ★ 全部约 42 个 tauri command（按 `// =====` 分节：文件 IO /
    │                               JSON 工具（格式化/嗅探/带路径搜索）/
    │                               图床 S3 上传+images.json 注册表 / 行为日志 / 外部唤起与单实例
    │                               转发 / macOS「打开方式」冷启动缓冲 / Cmd+P 路径解析+Spotlight /
    │                               工作区内容搜索）
    ├── jsonfmt.rs              流式 JSON 格式化 + 校验（零依赖单遍扫描，字面量逐字节保真，O(深度) 内存）
    ├── jsonsearch.rs           JSON 带路径搜索（regex 单遍扫描 + key/index 栈，命中算出 items[3].data 路径并按字段聚合）
    ├── logger.rs               行为日志（~/.sparrow/logs/YYYY-MM-DD.jsonl，单文件 500 条裁 150，留 7 天，绝不 panic）
    └── main.rs                 进程入口

docs/                           官网静态页（maoruibin.github.io/sparrow/，含二维码引流 Android 版）
graft/                          代码知识图谱（gitignore，本地 `graft build` 再生）
```
