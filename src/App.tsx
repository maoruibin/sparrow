import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type { FileEntry, Settings } from "./types";
import { api } from "./lib/tauri";
import { renderMarkdown, enhanceRendered, scanTaskLines } from "./lib/markdown";
import markdownCss from "./styles/markdown.css?raw";
import Sidebar from "./components/Sidebar";
import Icon from "./components/Icon";
import ContextMenu, { type MenuItem } from "./components/ContextMenu";
import MarkdownEditor from "./components/MarkdownEditor";
import "./App.css";

type Mode = "read" | "edit" | "split";
type Theme = "system" | "light" | "dark";

interface MenuState {
  x: number;
  y: number;
  extraItems?: MenuItem[];
}

function ext(path: string): string {
  const m = path.match(/\.([^.]+)$/);
  return m ? m[1].toLowerCase() : "";
}

export default function App() {
  const [settings, setSettings] = useState<Settings>({ recentFiles: [] });
  const [root, setRoot] = useState<FileEntry | null>(null);
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [mode, setMode] = useState<Mode>("read");
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [theme, setTheme] = useState<Theme>("system");
  const [systemDark, setSystemDark] = useState(false);
  const [html, setHtml] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [dirty, setDirty] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const contentScrollRef = useRef<HTMLDivElement>(null);
  const renderedPathRef = useRef<string | null>(null);
  const editorScrollerRef = useRef<HTMLDivElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const previewMdRef = useRef<HTMLDivElement>(null);
  const syncLockRef = useRef(false);

  const mdRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef(content);
  contentRef.current = content;
  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const resolvedTheme: "light" | "dark" = useMemo(() => {
    if (theme === "system") return systemDark ? "dark" : "light";
    return theme;
  }, [theme, systemDark]);

  // 初始化：读设置 + 系统主题监听
  useEffect(() => {
    api.getSettings().then((s) => {
      setSettings(s);
      setTheme(s.theme ?? "system");
      setSidebarVisible(s.sidebarVisible ?? true);
    });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  // 主题写 DOM
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  const saveSettings = useCallback(
    (next: Partial<Settings>) => {
      setSettings((prev) => {
        const merged = { ...prev, ...next };
        api.saveSettings(merged);
        return merged;
      });
    },
    []
  );

  const toggleSidebar = useCallback(() => {
    setSidebarVisible((prev) => {
      const next = !prev;
      saveSettings({ sidebarVisible: next });
      return next;
    });
  }, [saveSettings]);

  const cycleMode = useCallback(() => {
    setMode((m) => (m === "read" ? "edit" : m === "edit" ? "split" : "read"));
  }, []);

  const addRecent = useCallback(
    (path: string) => {
      saveSettings({
        recentFiles: [path, ...(settings.recentFiles.filter((p) => p !== path))].slice(0, 20),
      });
    },
    [settings.recentFiles, saveSettings]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  }, []);

  const openFile = useCallback(
    async (path: string) => {
      try {
        const text = await api.readTextFile(path);
        setCurrentPath(path);
        setContent(text);
        setDirty(false);
        setMode("read");
        setHtml("");
        addRecent(path);
        getCurrentWindow().setTitle(`${path.split("/").pop()} — MdLite`);
      } catch (e) {
        console.error("打开失败", e);
      }
    },
    [addRecent]
  );

  const refreshTree = useCallback(async () => {
    if (!root) return;
    try {
      const tree = await api.openDirectory(root.path);
      setRoot(tree);
    } catch (e) {
      console.error("刷新目录失败", e);
    }
  }, [root]);

  const openDirectory = useCallback(
    async (path?: string) => {
      let dir = path;
      if (!dir) {
        const picked = await openDialog({ directory: true, title: "打开文件夹" });
        if (!picked || Array.isArray(picked)) return;
        dir = picked;
      }
      try {
        const tree = await api.openDirectory(dir);
        setRoot(tree);
        addRecent(dir);
      } catch (e) {
        console.error("打开文件夹失败", e);
      }
    },
    [addRecent]
  );

  const pickFile = useCallback(async () => {
    const picked = await openDialog({
      multiple: false,
      title: "打开 Markdown",
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd", "txt"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    await openFile(picked);
  }, [openFile]);

  const saveFile = useCallback(async () => {
    const path = currentPathRef.current;
    if (!path) return;
    try {
      await api.writeTextFile(path, contentRef.current);
      setDirty(false);
    } catch (e) {
      console.error("保存失败", e);
    }
  }, []);

  const saveAs = useCallback(async () => {
    const picked = await saveDialog({
      title: "另存为",
      defaultPath: currentPathRef.current ?? "未命名.md",
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    if (!picked) return;
    try {
      await api.writeTextFile(picked, contentRef.current);
      setCurrentPath(picked);
      setDirty(false);
      addRecent(picked);
    } catch (e) {
      console.error("另存为失败", e);
    }
  }, [addRecent]);

  const newFile = useCallback(async () => {
    const base = currentPathRef.current
      ? currentPathRef.current.substring(0, currentPathRef.current.lastIndexOf("/"))
      : root?.path;
    if (!base) return;
    const name = prompt("新文件名：", "未命名");
    if (!name) return;
    try {
      const path = await api.createTextFile(base, name);
      setCurrentPath(path);
      setContent("");
      setDirty(false);
      setMode("read");
      addRecent(path);
      refreshTree();
    } catch (e) {
      console.error("新建失败", e);
    }
  }, [root, refreshTree, addRecent]);

  const taskLines = useMemo(() => scanTaskLines(content), [content]);

  // 任务列表勾选：改写源文件对应行并自动保存
  const toggleTask = useCallback((line: number, checked: boolean) => {
    setContent((prev) => {
      const lines = prev.split("\n");
      const target = lines[line];
      if (target === undefined) return prev;
      const nextLine = target.replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]/, `$1[${checked ? "x" : " "}]`);
      if (nextLine === target) return prev;
      lines[line] = nextLine;
      const next = lines.join("\n");
      const path = currentPathRef.current;
      if (path) {
        api.writeTextFile(path, next).then(() => setDirty(false)).catch(() => setDirty(true));
      } else {
        setDirty(true);
      }
      return next;
    });
  }, []);

  // 渲染阅读模式（同文档重渲染时保持滚动位置，如勾选任务列表后）
  useEffect(() => {
    if (mode !== "read") return;
    const path = currentPathRef.current;
    const fileDir = path ? path.substring(0, path.lastIndexOf("/")) : undefined;
    const scrollEl = contentScrollRef.current;
    const prevTop = scrollEl?.scrollTop ?? 0;
    const sameDoc = renderedPathRef.current === path;
    renderedPathRef.current = path;
    const rendered = renderMarkdown(content, fileDir);
    setHtml(rendered);
    if (sameDoc && scrollEl) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollEl.scrollTop = prevTop;
        });
      });
    }
  }, [content, mode]);

  // 分屏模式：内容变化后节流重渲染预览
  useEffect(() => {
    if (mode !== "split") return;
    const path = currentPathRef.current;
    const fileDir = path ? path.substring(0, path.lastIndexOf("/")) : undefined;
    const timer = window.setTimeout(() => {
      setPreviewHtml(renderMarkdown(content, fileDir));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [content, mode]);

  // 分屏预览渲染后处理
  useEffect(() => {
    if (mode !== "split" || !previewMdRef.current) return;
    enhanceRendered(previewMdRef.current, resolvedTheme, {
      taskLines,
      onTaskToggle: toggleTask,
      onToast: showToast,
    });
  }, [previewHtml, mode, resolvedTheme, taskLines, toggleTask]);

  // 分屏滚动联动（编辑器 ↔ 预览）
  useEffect(() => {
    if (mode !== "split") return;
    const editor = editorScrollerRef.current;
    const preview = previewScrollRef.current;
    if (!editor || !preview) return;
    const sync = (src: HTMLElement, dst: HTMLElement) => {
      if (syncLockRef.current) return;
      const max = src.scrollHeight - src.clientHeight;
      const ratio = max > 0 ? src.scrollTop / max : 0;
      syncLockRef.current = true;
      dst.scrollTop = ratio * (dst.scrollHeight - dst.clientHeight);
      requestAnimationFrame(() => (syncLockRef.current = false));
    };
    const onEditorScroll = () => sync(editor, preview);
    const onPreviewScroll = () => sync(preview, editor);
    editor.addEventListener("scroll", onEditorScroll, { passive: true });
    preview.addEventListener("scroll", onPreviewScroll, { passive: true });
    return () => {
      editor.removeEventListener("scroll", onEditorScroll);
      preview.removeEventListener("scroll", onPreviewScroll);
    };
  }, [mode]);

  // 渲染后处理：任务列表 + mermaid
  useEffect(() => {
    if (mode !== "read" || !mdRef.current) return;
    enhanceRendered(mdRef.current, resolvedTheme, {
      taskLines,
      onTaskToggle: toggleTask,
      onToast: showToast,
    });
  }, [html, mode, resolvedTheme, taskLines, toggleTask]);

  // 拖拽
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over") {
        setDragOver(true);
      } else if (event.payload.type === "drop") {
        setDragOver(false);
        const path = event.payload.paths[0];
        if (!path) return;
        openDirectory(path).catch(() => openFile(path));
      } else if (event.payload.type === "leave") {
        setDragOver(false);
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [openDirectory, openFile]);

  // 快捷键
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "o" && e.shiftKey) {
        e.preventDefault();
        openDirectory();
      } else if (key === "o") {
        e.preventDefault();
        pickFile();
      } else if (key === "n") {
        e.preventDefault();
        newFile();
      } else if (key === "s" && e.shiftKey) {
        e.preventDefault();
        saveAs();
      } else if (key === "s") {
        e.preventDefault();
        saveFile();
      } else if (key === "e") {
        e.preventDefault();
        cycleMode();
      } else if (key === "b" && e.shiftKey) {
        e.preventDefault();
        toggleSidebar();
      } else if (key === ",") {
        e.preventDefault();
        setShowSettings((s) => !s);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openDirectory, pickFile, newFile, saveFile, saveAs, cycleMode, toggleSidebar]);

  const fileName = currentPath ? currentPath.split("/").pop()! : "";
  const wordCount = useMemo(() => {
    const t = content.replace(/```[\s\S]*?```/g, " ").replace(/[#>*`~\-_\[\]()!|]/g, " ");
    const cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
    const words = t.split(/\s+/).filter(Boolean).length;
    return cjk + words;
  }, [content]);

  // 右键菜单（页面菜单）：按上下文增强（代码块 / 图片）
  const handleContextMenu = (e: React.MouseEvent) => {
    if (!currentPath || mode !== "read") return;
    e.preventDefault();
    const target = e.target as HTMLElement;
    const extra: MenuItem[] = [];
    const codeEl = target.closest("pre code") as HTMLElement | null;
    if (codeEl) {
      extra.push({
        label: "复制代码块内容",
        onClick: () => {
          navigator.clipboard.writeText(codeEl.innerText);
          showToast("已复制代码");
        },
      });
    }
    const imgEl = target.closest("img") as HTMLImageElement | null;
    if (imgEl) {
      extra.push({
        label: "复制图片地址",
        onClick: () => {
          const src = imgEl.dataset.orig || imgEl.currentSrc || imgEl.src;
          navigator.clipboard.writeText(src);
          showToast("已复制图片地址");
        },
      });
    }
    if (extra.length > 0) {
      extra.push({ label: "separator", separator: true, onClick: () => {} });
    }
    setMenu({ x: e.clientX, y: e.clientY, extraItems: extra });
  };

  const buildStyledHtml = (inner: string) =>
    `<div class="markdown-body${resolvedTheme === "dark" ? " dark" : ""}" style="max-width:760px;margin:0 auto;padding:24px 28px">${inner}<style>${markdownCss}</style></div>`;

  const copyHtml = async (inner: string, plain: string) => {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([buildStyledHtml(inner)], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
    } catch (e) {
      await navigator.clipboard.writeText(plain);
    }
  };

  const copySelectionHtml = async () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      showToast("请先选中内容");
      return;
    }
    const holder = document.createElement("div");
    holder.appendChild(sel.getRangeAt(0).cloneContents());
    await copyHtml(holder.innerHTML, sel.toString());
    showToast("已复制选中内容");
  };

  const extractPlainText = (h: string) => {
    const div = document.createElement("div");
    div.innerHTML = h;
    return div.innerText;
  };

  const copySelectionPlain = async () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      showToast("请先选中内容");
      return;
    }
    await navigator.clipboard.writeText(sel.toString());
    showToast("已复制选中文本");
  };

  const copySource = async () => {
    await navigator.clipboard.writeText(contentRef.current);
    showToast("已复制 Markdown 源码");
  };

  const copyPlain = async () => {
    const div = document.createElement("div");
    div.innerHTML = html;
    await navigator.clipboard.writeText(div.innerText);
    showToast("已复制纯文本");
  };

  const menuItems = [
    { label: "复制 Markdown 源码", onClick: copySource },
    { label: "复制纯文本", onClick: copyPlain },
    { label: "复制选中内容（带样式）", onClick: copySelectionHtml },
    { label: "复制选中内容（纯文本）", onClick: copySelectionPlain },
    { label: "复制全文 HTML（带样式）", onClick: () => copyHtml(html, extractPlainText(html)) },
    { label: "separator", separator: true, onClick: () => {} },
    { label: "切换模式（阅读 / 编辑 / 分屏）", kbd: "⌘E", onClick: cycleMode },
    { label: "在 Finder 中显示", onClick: () => revealInFinder(currentPath) },
  ];

  const revealInFinder = (path: string | null) => {
    if (!path) return;
    import("@tauri-apps/plugin-opener").then(({ revealItemInDir }) => revealItemInDir(path));
  };

  return (
    <div className={`app${dragOver ? " dragging" : ""}`}>
      <div className="app-body">
        {sidebarVisible && (
          <Sidebar
            root={root}
            currentPath={currentPath}
            onOpenFile={openFile}
            onOpenDir={() => openDirectory()}
            onRefresh={refreshTree}
            onTreeChanged={refreshTree}
            onReveal={revealInFinder}
          />
        )}
        <div className="content" onContextMenu={handleContextMenu}>
          <div className="content-toolbar">
            <button
              className={`toolbar-btn icon${sidebarVisible ? " active" : ""}`}
              title="侧边栏 (⌘⇧B)"
              onClick={toggleSidebar}
            >
              <Icon name="panel" size={14} />
            </button>
            <span className="file-name">{fileName || "MdLite"}</span>
            {currentPath && (
              <span className="file-meta">
                {mode === "read" ? "阅读" : mode === "edit" ? "编辑" : "分屏"}
                {dirty ? " · 未保存" : ""} · {wordCount} 字
              </span>
            )}
            <button className="toolbar-btn" title="新建文件 (⌘N)" onClick={newFile}>
              <Icon name="plus" size={13} />
              新建
            </button>
            {currentPath && (
              <div className="toolbar-seg">
                {(["read", "edit", "split"] as Mode[]).map((m) => (
                  <button
                    key={m}
                    className={`seg-btn${mode === m ? " active" : ""}`}
                    title={m === "read" ? "阅读模式" : m === "edit" ? "源码编辑" : "分屏实时预览"}
                    onClick={() => setMode(m)}
                  >
                    {m === "read" ? "阅读" : m === "edit" ? "编辑" : "分屏"}
                  </button>
                ))}
              </div>
            )}
            {dirty && (
              <button className="toolbar-btn active" title="保存 (⌘S)" onClick={saveFile}>
                保存
              </button>
            )}
            <button
              className="toolbar-btn"
              title="主题"
              onClick={() => {
                const order: Theme[] = ["system", "light", "dark"];
                const idx = order.indexOf(theme);
                const next = order[(idx + 1) % order.length];
                setTheme(next);
                saveSettings({ theme: next });
              }}
            >
              <Icon name={theme === "system" ? "monitor" : theme === "light" ? "sun" : "moon"} size={14} />
            </button>
          </div>

          {currentPath ? (
            mode === "read" ? (
              <div className="content-scroll" ref={contentScrollRef}>
                <div className={`md-container markdown-body${resolvedTheme === "dark" ? " dark" : ""}`} ref={mdRef} dangerouslySetInnerHTML={{ __html: html }} />
              </div>
            ) : mode === "split" ? (
              <div className="split-view">
                <div className="split-editor">
                  <MarkdownEditor
                    value={content}
                    theme={resolvedTheme}
                    onChange={(v) => {
                      setContent(v);
                      setDirty(true);
                    }}
                    onScroller={(el) => (editorScrollerRef.current = el)}
                  />
                </div>
                <div className="split-preview" ref={previewScrollRef}>
                  <div
                    className={`md-container markdown-body${resolvedTheme === "dark" ? " dark" : ""}`}
                    ref={previewMdRef}
                    dangerouslySetInnerHTML={{ __html: previewHtml }}
                  />
                </div>
              </div>
            ) : (
              <MarkdownEditor
                value={content}
                theme={resolvedTheme}
                onChange={(v) => {
                  setContent(v);
                  setDirty(true);
                }}
              />
            )
          ) : (
            <div className="empty-state">
              <div className="big-icon">
                <Icon name="book" size={32} />
              </div>
              <div className="tip">
                拖拽 <kbd>.md</kbd> 文件或文件夹到窗口<br />
                或按 <kbd>⌘O</kbd> 打开文件 · <kbd>⌘⇧O</kbd> 打开文件夹
              </div>
            </div>
          )}
        </div>
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={[...(menu.extraItems ?? []), ...menuItems]}
          onClose={() => setMenu(null)}
        />
      )}

      {toast && <div className="toast">{toast}</div>}

      {showSettings && (
        <SettingsPanel
          theme={theme}
          recentFiles={settings.recentFiles}
          onTheme={setTheme}
          onClose={() => setShowSettings(false)}
          onOpenRecent={async (path) => {
            const e = ext(path);
            if (e) await openFile(path);
            else await openDirectory(path);
          }}
        />
      )}
    </div>
  );
}

function SettingsPanel({
  theme,
  recentFiles,
  onTheme,
  onClose,
  onOpenRecent,
}: {
  theme: Theme;
  recentFiles: string[];
  onTheme: (t: Theme) => void;
  onClose: () => void;
  onOpenRecent: (path: string) => void;
}) {
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">设置</div>
        <div className="modal-section">主题</div>
        <div className="theme-options">
          {(["system", "light", "dark"] as Theme[]).map((t) => (
            <button
              key={t}
              className={`theme-option${theme === t ? " active" : ""}`}
              onClick={() => onTheme(t)}
            >
              {t === "system" ? "跟随系统" : t === "light" ? "亮色" : "暗色"}
            </button>
          ))}
        </div>
        <div className="modal-section">最近打开</div>
        <div className="recent-list">
          {recentFiles.length === 0 && <div className="recent-empty">暂无记录</div>}
          {recentFiles.map((p) => (
            <div key={p} className="recent-item" onClick={() => onOpenRecent(p)} title={p}>
              {p.split("/").pop()}
              <span className="recent-path">{p}</span>
            </div>
          ))}
        </div>
        <div className="modal-footer">
          <button className="toolbar-btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
