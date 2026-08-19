<div align="center">

# 麻雀 Sparrow

### 写个 Markdown，不用请尊佛。

极简、极速、本地优先的 Markdown 阅读器 & 编辑器 · macOS + Windows。

不到 10 兆 · 秒开 · 不要账号 · 不联网 · 不偷瞄你

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![macOS](https://img.shields.io/badge/platform-macOS-lightgrey.svg)](https://github.com/maoruibin/sparrow/releases/latest)
[![Windows](https://img.shields.io/badge/platform-Windows-blue.svg)](https://github.com/maoruibin/sparrow/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/maoruibin/sparrow/total.svg)](https://github.com/maoruibin/sparrow/releases/latest)

[⬇ 下载](#下载安装) · [🌐 官网](https://maoruibin.github.io/sparrow/) · [✨ 功能](#功能) · [⭐ Star](https://github.com/maoruibin/sparrow)

[English](./README.en.md) · **简体中文**

</div>

---

记住一句话——**工具是伺候你的，不是你伺候工具。**

麻雀 Sparrow，一只不到 10 兆的小鸟，干翻一票臃肿的 Markdown 大家伙。打开文件，读得漂亮；随手记一笔，粘张图，齐活。**免费、开源、本地、极简。**

> It's just Markdown. Don't hire a deity.

## 凭什么是麻雀

说白了，你就想安安静静看篇 Markdown——凭什么还要：

- **花钱**买编辑器？Typora 早收费了。
- **开机等半天**就为看一眼笔记？VS Code 启动一次够你泡杯茶。
- **注册账号、联网同步**，把你的笔记往别人服务器上送？

麻雀就是来解恨的。落在你桌面上，干完活就走，不添堵。

| | 麻雀 Sparrow | Typora | VS Code |
| :--- | :---: | :---: | :---: |
| 安装体积 | **~10 兆** | ~80 兆 | ~100 兆+ |
| 价格 | **免费** | 收费 | 免费 |
| 开源 | **是** | 否 | 是 |
| 启动 | **秒开** | 快 | 慢 |
| 开箱即读 Markdown | ✅ | ✅ | 需装插件 |

## 截图

<!-- TODO: 把截图放进 docs/screenshots/ 再把链接接上 -->
<!-- ![hero](docs/screenshots/hero.png) -->

> 📸 截图稍后补上。

## 功能

- **📖 阅读优先** — markdown-it 渲染 + GFM（表格 / 任务列表 / 删除线 / 脚注）
- **🎨 代码高亮** — highlight.js 常用语言，亮暗主题自适应
- **📊 流程图** — Mermaid 懒加载，遇到才加载，不拖累启动
- **✏️ 源码编辑** — CodeMirror 6，`⌘/Ctrl+E` 阅读编辑一键切
- **🌲 文件树** — 拖文件夹进来就是目录树，右键新建 / 重命名 / 删除
- **📑 多标签** — 同时开多个文档，重启后接着上次的来
- **🖼️ 图床** — 粘贴 / 拖拽图片 → 上传 S3 兼容存储，或存本地 assets
- **🗂️ 纯文本也行** — `.txt`、`.json`、`.log`、各种代码文件，都能开能改
- **🌙 主题** — 亮 / 暗 / 跟随系统
- **🍎 原生体验** — Mac 红绿灯 / Windows 无边框自绘标题栏 + 内置 MiSans 字体
- **🪶 深度集成** — Finder 右键「新建文件」、`.md`/`.txt` 文件关联、单实例转发

## 下载安装

最新版：**[github.com/maoruibin/sparrow/releases/latest](https://github.com/maoruibin/sparrow/releases/latest)**

### macOS

按你的芯片选 dmg：

- **Apple Silicon（M1/M2/M3…）** → `*_aarch64.dmg`
- **Intel** → `*_x64.dmg`

#### 首次打开被 macOS 拦下？

麻雀免费开源，没买 Apple 开发者证书（$99/年）做公证，首次打开可能被 Gatekeeper 拦。分两种情况：

**提示「无法验证开发者 / 来自身份不明的开发者」**（v1.0.6 及以后常见）：

1. 在「应用程序」里**右键** Sparrow → **打开**，弹窗里再点一次**打开**；
2. 或到 **系统设置 → 隐私与安全性**，拉到底点「仍要打开」。

**提示「已损坏，应移到废纸篓」**（旧版本常见，右键打开无效）：

1. 打开「终端」（聚焦搜索输入 `终端` 或 `Terminal` 回车）；
2. 粘贴这行命令，回车：

   ```bash
   xattr -cr /Applications/Sparrow.app
   ```

3. 再正常打开 Sparrow。

> 应用本身没有问题——这是 macOS 对未公证应用的例行安检，命令只是摘掉下载带来的隔离标记。

### Windows

下载 `*_x64-setup.exe`（NSIS 安装包，按用户安装，**不用管理员权限**）。

## 快捷键

Mac 用 `⌘`，Windows 用 `Ctrl`：

| 按键 | 功能 |
| :--- | :--- |
| `⌘/Ctrl+O` | 打开文件 |
| `⌘/Ctrl+⇧+O` | 打开文件夹 |
| `⌘/Ctrl+N` | 新建文件 |
| `⌘/Ctrl+S` | 保存 |
| `⌘/Ctrl+⇧+S` | 另存为 |
| `⌘/Ctrl+E` | 切换阅读 / 编辑 |
| `⌘/Ctrl+P` | 快速切换（最近文件） |
| `⌘/Ctrl+F` | 页内查找 / 替换（`⌥⌘F` 直达替换） |
| `⌘/Ctrl+⇧+B` | 切换侧边栏 |
| `⌘/Ctrl+W` | 关闭文档 |
| `⌘/Ctrl+,` | 设置 |

## 本地开发

```bash
pnpm install
pnpm tauri dev
```

构建当前平台：

```bash
pnpm tauri build
```

发版走 CI：推一个 `v*` tag → [`.github/workflows/release.yml`](./.github/workflows/release.yml) 自动构建 macOS（aarch64 + x86_64）和 Windows（x64），挂到草稿 Release 上。

## 技术栈

Tauri 2 · React 19 · markdown-it · highlight.js · Mermaid · CodeMirror 6 · Rust

## 贡献

欢迎提 Issue 和 PR。改 UI 前先读 [`design.md`](./design.md)——布局、排版、色彩 token、图标、动效的唯一标准都在里面。

## 开源协议

[MIT](./LICENSE) © 2026 gudong

## 品牌故事

> 麻雀啄窗，咚咚作响。这是咚咚家飞出来的第一只鸟——仓咚咚、听咚咚、梦咚咚都在云端待着，就它偏要往桌面儿上落。别嫌它不起眼，小麻雀，飞得远。它就想陪你在电脑前多待会儿。
