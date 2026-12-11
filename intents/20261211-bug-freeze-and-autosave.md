# intent：修复大单行 JSON 卡死 + 自动保存（默认开启）

- **id**：20261211-bug-freeze-and-autosave
- **project**：mdlite（麻雀 Sparrow）
- **type**：bug
- **source**：咕咚口述（2026-12-11）："我修改了很多内容，但本地的文件还在本地，现在页面卡住了……可能刚开始我点了一个 JSON 文件，然后页面就卡住了……上面的导航栏 Tab 也点不了"；追加需求："加自动保存，设置选项里面默认就开启，当然可以关闭……tab 上面那个小点还是要展示，但是如果保存了就不展示"
- **status**：verifying
- **released_version**：""
- **date**：2026-12-11

## 问题是什么

**卡死**：打开 `mock/comment_base.json`（233KB、**0 个换行**的压缩 JSON）后，页面完全无响应，Tab 与正文都点不动。

诊断证据（`sample` 抓栈 + 进程指标）：
- Rust 主线程 0% CPU 空闲（不是 Rust 死锁），WebContent 进程 100% CPU 持续、内存膨胀、AppleScript 探测超时
- 卡在 `dispatchMouseEvent → EventDispatcher::dispatchEvent`：点击触发的 JS 处理器出不来
- 根因：`ScrollToTop` 的 `ResizeObserver` + `setState` 在超长单行文档上自激——CodeMirror 的 line-gap 虚拟化会让 `scrollHeight` 随测量反复微调，每次回调都 `setState` → 重排 → 再触发 ResizeObserver，形成不死循环

**数据丢失风险**：无自动保存，卡死时 article.md 的编辑全在内存里，靠事后从 WebContent 堆内存提取才救回。

## 成功标准

- [ ] 打开 233KB 单行 JSON 后 CPU 稳定（不再 100% 累积）、窗口可响应、Tab 可切换
- [ ] 设置页有「自动保存」开关，默认开启；停手约 1 秒自动落盘
- [ ] 自动保存开启时 tab 上的点不随着每个键闪烁；关闭后恢复「有改动就显示点」
- [ ] 自动保存失败时有可见提示（不静默吞掉）
- [ ] 顺带修复：lineNumbers / tabSize / editorWrap / newFileType 四个设置项此前存不进 config.json

## 不做什么

- 不做版本历史/快照（本地文件系统自有 Time Machine 等机制）
- 不做"关闭窗口时逐字询问保存"（自动保存已覆盖主场景）
- 不做云同步

## 约束

- 遵守 design.md：保存中状态用空心圆 + 呼吸动画，颜色走 `--ui-*`；尊重 prefers-reduced-motion
- 自动保存默认值对齐 VS Code `files.autoSave=afterDelay` 语义，但默认开启（VS Code 默认关闭）

## 需要 spec.md 吗

- [x] 不需要：根因已定位（自激循环），修复路径明确

## 结果回填（完成后由 AI 填，咕咚核）

- **commit**：（随本次提交回填）
- **验证证据**：
  - 修复前：233KB 单行 JSON 卡死，CPU 100% 持续，AppleScript 超时
  - 修复后：同文件打开，CPU 峰值 22% → 回落稳定 0.1~3.5%，内存 89MB → 71MB，AppleScript 正常返回窗口名；连续 40 秒观察无累积
  - `pnpm build` + `cargo check` 通过
  - 自动保存链路：设置项接通、Rust 结构体补全、去重闸门；写入日志（file.write）有记录
  - **未验**：打字→自动落盘的端到端（本机系统权限拒绝自动化键盘输入，需咕咚手验：改一个字等 1 秒看磁盘 mtime、tab 点是否闪烁）
  - 数据抢救记录：从 WebContent 堆内存提取出咕咚 article.md 全部修改（6 处差异），已交付 `article.RECOVERED.md`，咕咚已自行合入正文
- **结论**：待咕咚验收