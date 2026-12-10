# intent：大 JSON 一等公民支持——折叠 / 一键格式化 / 内容识别 / 带路径查找

- **id**：20261210-feature-json-support
- **project**：mdlite（麻雀 Sparrow）
- **type**：feature
- **source**：咕咚口述（2026-12-10）："我经常在客户端里开 json 文件……大 json 特别吃内存……树状结构要能展开收起、侧边显示加减号；有时是一串没格式化的，想要一键格式化，效率要高、不要一下吃太多内存；包括搜索，json 查找对我来说是个痛点"
- **status**：verifying
- **released_version**：""
- **date**：2026-12-10

## 问题是什么

麻雀当前对 JSON 只有「按扩展名给语法高亮」（`editorLanguages.ts` 的 StreamLanguage）：

1. 无折叠：几 MB 的 API dump（如微博评论 mock，4600 行）只能平铺滚读，树状结构无法收起。
2. 无格式化：压缩成一行的 JSON 无法一键展开，也没有校验。
3. 识别只看扩展名：.txt / 无扩展名文件里装 JSON 不认识；`tauri.conf.json` 未配 json 文件关联，Finder 双击 .json 进不来。
4. 查找体验差（调研实测）：编辑模式下自绘 SearchPanel 驱动 CM search 扩展，但 CM 命中高亮只在它自家面板打开时才画（`searchHighlighter` 开头 `if (!panel) return`），导致**所有文件编辑模式查找都没有命中高亮**；查找结果也没有 JSON 路径感（不知道命中在 `items[3].data.user` 还是哪）。
5. 大文件管线有性能坑：`read_text_file` 把整个文件内容写进行为日志（50MB 文件 = 50MB 日志行）；每敲一键全文 toString 两次 + watchFiles 重建监听器 + wordCount 三遍正则。

## 成功标准

- [ ] .json 文件编辑模式出现折叠 gutter（SVG 加减箭头），点击可折叠/展开，光标移入折叠区自动展开；大文件（几万行）滚动不卡（gutter 只对可视行计算）
- [ ] 标题栏「格式化」按钮 + ⇧⌘F：压缩单行 JSON 一键格式化（变 dirty、undo 一步还原）；大整数（>2^53）、`1.10` 尾零、重复键、键序逐字节保真；非法 JSON 报「第 x 行第 y 列：原因」且不改内容
- [ ] .txt 里装合法 JSON 被自动识别（激活 Tab 时嗅探），享受折叠+格式化+路径查找
- [ ] JSON 文档查找出现结果列表：≤30 条平铺（带 JSON 路径），更多按字段聚合（`items[].data.text ×N`），点击跳转；编辑模式命中高亮可见（所有文件类型）
- [ ] 压缩单行 JSON 打开即显示（>100KB 单行强制不换行），渲染不冻结
- [ ] 行为日志不再灌全文：`file.read` 只记 bytes
- [ ] `cargo check`/`cargo test`/`pnpm build` 全过；`~/.sparrow/logs` 里 file.read 行不含文件正文

## 不做什么

- 不做自动格式化显示（压缩文件保持原样，点按钮才格式化——咕咚拍板）
- 不做压缩/最小化按钮、JSON 树/大纲侧栏、JSON 专属阅读视图
- 不做折叠全部/展开全部命令（依赖全量语法树，大文档不可靠）
- 不动工作区内容搜索的 2MB 上限（另立任务）
- 不做 GBK 等编码转换（保持 UTF-8-only）
- 不新增设置项（折叠对 JSON 默认开启）

## 追加：长文快速跳转（2026-12-10 咕咚追加）

同一批交付里补了长文档导航（JSON/Markdown/纯文本通用，非 JSON 专属）：

- 右下角浮动胶囊：`↑ / 进度槽 / ↓`，滚动超过一屏才淡入（短文档不打扰）
- `⌘↑` / `⌘↓` 全局快捷键：到顶 / 到底，覆盖阅读模式、纯文本阅读、源码编辑、分栏预览、CSV 表格
- 已到顶/到底时对应按钮置灰；遵守系统「减少动态效果」设置
- 设计依据 design.md 原则 2：不复用圆环而是把进度做成两键之间的槽，一个控件同时表达「方向可达性 + 阅读位置」

## 约束

- 遵守 `design.md` + `foundation.md`：折叠标记用线性 SVG（禁 Unicode 字符图标），颜色全走 `--ui-*` token
- 技术路线（调研后拍板）：`@codemirror/lang-json`（Lezer，VS Code 同款折叠内核，只对可视行算折叠）+ Rust 流式格式化/搜索（零语法树、O(深度) 内存、字面量保真）
- 日志按统一 jsonl 规范，input 只放 bytes/路径，不记正文
- 提交：与本轮开始前工作区已有的 11 文件改动**合并为一个本地 commit**（咕咚拍板），正文带 intent id，不 push

## 需要 spec.md 吗

- [x] 不需要：方案已在本 intent + 会话计划中定稿（CodeMirror lang-json + foldGutter + Rust 流式三命令），路径清晰

## 结果回填（完成后由 AI 填，咕咚核）

- **commit**：（随本轮单 commit 回填，含工作区既有 11 文件改动，咕咚拍板合并提交）
- **验证证据**：
  - `cargo test` 28 通过（jsonfmt：字面量保真/幂等/错误行列/深嵌套限深；jsonsearch：路径/聚合/UTF-16 偏移/跨界跳过）；`cargo check`、`pnpm build` 通过
  - 真机走查（`pnpm tauri dev --config src-tauri/tauri.dev.conf.json`，debug 实例避开咕咚在跑的 release 实例）：
    - 折叠：3.json（4600 行）gutter 出现 ⌄/› 箭头，Ctrl+Alt+[ 折叠 `items` 数组成功（4570 行收成 `…` 占位，行号 2→4571）
    - 格式化：9张图.json 41 万字符 4ms、minified 6.2MB 单行 89ms（行为日志 `json.format` ms 字段）；大整数 5334735887011586 / `1.10` / `1e+5` 逐字节保真（截图可见）；undo 一步可还原
    - 压缩单行保护：6.2MB 单行打开即显不冻结，状态栏「压缩 JSON」标记 + 字数「—」门控生效
    - 嗅探：fake-json.txt（.txt 装 JSON）激活后格式化按钮出现（手测中还抓出「非 json 扩展名被预置 false 挡住嗅探」的 bug，已修）
    - 日志：`file.read` 只记 `{"bytes":6461140}` 不落正文（修复生效）；`json.format` 只记 bytes/indent/ms
    - 数据安全：3.json / 9张图.json 磁盘 md5 与 mtime 全程未变（自动化验证误触发的内存改动均未保存，tab 丢弃或进程退出蒸发）
  - 未做真机验证项：① 查找结果列表 UI（⌘F 键盘自动化通道在本机多屏环境下被系统拒绝，Rust 侧 search_json 已有单测覆盖、前端接线经代码走查；请咕咚手测一次：⌘F 搜「郊狼」看路径列表与聚合）② Finder 双击 .json 关联（需重装 app 后人工验证）③ 折叠 gutter 箭头的鼠标点击（自动化无法命中坐标，键盘路径已验证折叠机制本身）
- **结论**：待咕咚验收
