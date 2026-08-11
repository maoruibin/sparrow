# MdLite

> 极简本地 Markdown 阅读器 · Mac 优先

清亮、轻量、快。打开即读，拖拽即开，排版优美。

## 特性

- **阅读优先**：markdown-it 渲染 + GFM（表格 / 任务列表 / 删除线 / 脚注）
- **代码高亮**：highlight.js 常用语言子集，亮暗主题自适应
- **流程图**：Mermaid 懒加载，只有遇到 mermaid 代码块才加载
- **本地图片**：相对路径自动解析，绝对路径 / http 直连
- **文件管理**：拖拽文件夹展示目录树，右键新建 / 重命名 / 删除
- **编辑模式**：CodeMirror 6 源码编辑，`⌘E` 一键切换
- **页面菜单**：右键复制 Markdown 源码 / 纯文本 / HTML（带样式）
- **主题**：亮 / 暗 / 跟随系统，一键切换
- **极简 UI**：无菜单栏堆积，快捷键操作

## 开发

```bash
pnpm install
pnpm tauri dev
```

## 构建

```bash
pnpm tauri build
```

## 快捷键

| 按键 | 功能 |
| --- | --- |
| `⌘O` | 打开文件 |
| `⌘⇧O` | 打开文件夹 |
| `⌘N` | 新建文件 |
| `⌘S` | 保存 |
| `⌘⇧S` | 另存为 |
| `⌘E` | 切换阅读 / 编辑 |
| `⌘,` | 设置 |

## 技术栈

Tauri 2 · React 19 · markdown-it · highlight.js · Mermaid · CodeMirror 6
