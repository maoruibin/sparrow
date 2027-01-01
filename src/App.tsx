import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type { DocKind, DocMode, FileEntry, JsonSearchResult, OpenDoc, Settings } from "./types";
import { api } from "./lib/tauri";
import {
  renderMarkdown,
  enhanceRendered,
  scanTaskLines,
  getPreviewTopLine,
  scrollPreviewToLine,
} from "./lib/markdown";
import Sidebar from "./components/Sidebar";
import Icon from "./components/Icon";
import ContextMenu, { type MenuItem } from "./components/ContextMenu";
import MarkdownEditor from "./components/MarkdownEditor";
import CsvTable from "./components/CsvTable";
import ImageView from "./components/ImageView";
import UnsupportedView from "./components/UnsupportedView";
import { isCsvPath, parseCsv, toTsv } from "./lib/csv";
import { IMAGE_EXTS, isImagePath } from "./lib/fileTypes";
import SettingsView from "./components/SettingsView";
import WindowControls from "./components/WindowControls";
import { ConfirmDialog, PromptDialog } from "./components/Dialog";
import QuickSwitcher from "./components/QuickSwitcher";
import SearchPanel from "./components/SearchPanel";
import GoToLine from "./components/GoToLine";
import ContentWidthPicker from "./components/ContentWidthPicker";
import ScrollToTop from "./components/ScrollToTop";
import { isMac, isWindows, mod, modShift, basename, dirname } from "./lib/platform";
import { languageNameForPath } from "./lib/editorLanguages";
import "./App.css";

type Mode = DocMode;
type Theme = "system" | "light" | "dark";

interface MenuState {
  x: number;
  y: number;
  items?: MenuItem[];
  header?: "contentWidth";
}

type DialogState =
  | {
      kind: "confirm";
      message: string;
      confirmText?: string;
      danger?: boolean;
      resolve: (v: boolean) => void;
    }
  | {
      kind: "prompt";
      message: string;
      defaultValue?: string;
      placeholder?: string;
      resolve: (v: string | null) => void;
    }
  | null;

const MD_EXTS = ["md", "markdown", "mdown", "mkd"];

// 窗口身份：main 负责设置持久化与文档恢复；⌘N 新开的 win-N 窗口纯内存、关了即失
const isMain = getCurrentWindow().label === "main";

/** 纯文本类扩展名（打开/另存对话框过滤用）；未列出的扩展名只要能 UTF-8 解码也允许打开 */
const TEXT_EXTS = [
  "txt", "text", "log", "xml", "json", "json5", "jsonc", "yml", "yaml", "toml",
  "ini", "conf", "cfg", "csv", "tsv", "js", "mjs", "cjs", "ts", "jsx", "tsx",
  "css", "scss", "sass", "less", "html", "htm", "vue", "svelte", "astro",
  "py", "go", "rs", "c", "h", "cpp", "cs", "java", "rb", "php", "swift",
  "sh", "bash", "zsh", "sql", "graphql", "env", "properties", "diff", "patch",
];

function ext(path: string): string {
  const m = path.match(/\.([^.]+)$/);
  return m ? m[1].toLowerCase() : "";
}

const JSON_EXTS = ["json", "jsonc", "json5"];

/** 扩展名判定 JSON（内容嗅探确认见下方 isJson 嗅探 effect） */
function isJsonExt(path: string | null): boolean {
  return !!path && JSON_EXTS.includes(ext(path));
}

/** 压缩单行大文档（单行 >100KB）：换行测量是病态路径，强制不换行渲染 */
function isHugeSingleLine(s: string): boolean {
  return s.length > 100_000 && !s.includes("\n");
}

/** 按扩展名判定文档类型：md 走渲染，image 只读展示，其余按纯文本 */
function kindFromPath(path: string): DocKind {
  if (isImagePath(path)) return "image";
  return MD_EXTS.includes(ext(path)) ? "md" : "text";
}

/** 打开时的默认模式：md 按设置（阅读/分栏/源码），csv/tsv 默认表格或源码，image/binary 恒为 read，其余纯文本进编辑 */
function defaultModeFor(path: string, k: DocKind, setting: Settings["defaultOpenMode"]): Mode {
  if (k === "image" || k === "binary") return "read";
  if (k === "md") return setting ?? "read";
  if (k === "text" && isCsvPath(path)) return setting === "edit" ? "edit" : "read";
  return "edit";
}

/** 数行数：跳转到行面板仅在打开时调用，避免长文件常驻扫描。 */
function countLines(s: string): number {
  let n = 1;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) n++;
  }
  return n;
}

function suggestFileName(content: string): string {
  const m = content.match(/^#\s+(.+)/m) || content.match(/^(.+)/m);
  if (!m) return "未命名";
  return m[1].trim().replace(/[/\\:*?"<>|]/g, "").slice(0, 60) || "未命名";
}

const IMAGE_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
};

function imageExtForMime(type: string): string {
  return IMAGE_EXT[type.toLowerCase()] ?? "png";
}

const EXT_IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  tiff: "image/tiff",
  tif: "image/tiff",
};

function imageMimeForPath(path: string): string {
  return EXT_IMAGE_MIME[ext(path)] ?? "image/png";
}

function makeImageName(mime: string): string {
  const ts = Date.now();
  const rand = Math.random().toString(36).slice(2, 8);
  return `${ts}-${rand}.${imageExtForMime(mime)}`;
}

function blobToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? "");
      const comma = raw.indexOf(",");
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** 把另存为文档里的麻雀临时图片迁移到目标目录，并把路径改成相对路径 */
async function relocateTempImages(content: string, targetDir: string): Promise<string> {
  const tempDir = await api.getTempDir();
  const prefix = tempDir.endsWith("/") ? tempDir : `${tempDir}/`;
  if (!content.includes(prefix)) return content;

  const imageRe = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
  const copied = new Map<string, string>();
  const replacements: Array<{ from: string; to: string }> = [];
  let match: RegExpExecArray | null;

  while ((match = imageRe.exec(content))) {
    const src = match[2];
    if (!src.startsWith(prefix)) continue;
    const fileName = src.slice(prefix.length).split("/")[0];
    if (!fileName) continue;
    const assetsDir = `${targetDir}/assets`;
    const dest = `${assetsDir}/${fileName}`;
    const rel = `assets/${fileName}`;
    if (!copied.has(src)) {
      try {
        await api.copyFile(src, dest);
        copied.set(src, rel);
      } catch {
        continue;
      }
    }
    replacements.push({ from: match[0], to: `![${match[1]}](${rel})` });
  }

  let result = content;
  for (const r of replacements) {
    result = result.split(r.from).join(r.to);
  }
  return result;
}

export default function App() {
  const [settings, setSettings] = useState<Settings>({ recentFiles: [] });
  const [docs, setDocs] = useState<OpenDoc[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [root, setRoot] = useState<FileEntry | null>(null);
  const [sidebarVisible, setSidebarVisible] = useState(false);
  const [theme, setTheme] = useState<Theme>("system");
  const [systemDark, setSystemDark] = useState(false);
  const [html, setHtml] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showQuickSwitcher, setShowQuickSwitcher] = useState(false);
  // Cmd+P 面板的路径模式（菜单「按路径打开」进入；Cmd+P 输入路径同样触发）
  const [quickSwitcherPathOnly, setQuickSwitcherPathOnly] = useState(false);
  // Cmd+L 跳转到行
  const [showGoToLine, setShowGoToLine] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [splitDragging, setSplitDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const toastTimer = useRef<number | null>(null);

  const contentScrollRef = useRef<HTMLDivElement>(null);
  // 内容区根节点（长文回顶部按钮的定位锚点 / CSV 滚动区查询范围）
  const contentMainRef = useRef<HTMLDivElement>(null);
  const splitPaneRef = useRef<HTMLDivElement>(null);
  const editorScrollerRef = useRef<HTMLDivElement | null>(null);
  const [editorScroller, setEditorScroller] = useState<HTMLDivElement | null>(null);
  const scrollSyncLockRef = useRef<"editor" | "preview" | null>(null);
  const scrollSyncTimerRef = useRef<number | null>(null);
  const pendingSyncLineRef = useRef<number | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const renderedPathRef = useRef<string | null>(null);
  const renderedModeRef = useRef<Mode | null>(null);
  const mdRef = useRef<HTMLDivElement>(null);
  // 纯文本预览的 <pre>(页内查找在预览模式的高亮容器)
  const plainViewRef = useRef<HTMLPreElement>(null);
  // 页内查找替换面板:seq 变化时重挂(重新预填/聚焦)
  const [searchPanel, setSearchPanel] = useState<{
    open: boolean;
    replace: boolean;
    query: string;
    seq: number;
  }>({ open: false, replace: false, query: "", seq: 0 });
  const editorViewRef = useRef<EditorView | null>(null);

  const docsRef = useRef<OpenDoc[]>([]);
  docsRef.current = docs;
  const activeIdRef = useRef<string | null>(activeId);
  activeIdRef.current = activeId;
  const settingsRef = useRef<Settings>(settings);
  settingsRef.current = settings;

  const active = useMemo(() => docs.find((d) => d.id === activeId) ?? null, [docs, activeId]);
  const content = active?.content ?? "";
  const currentPath = active?.path ?? null;
  const mode: Mode = active?.mode ?? "read";
  const kind: DocKind = active?.kind ?? "md";
  const contentRef = useRef(content);
  contentRef.current = content;
  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;
  const modeRef = useRef<Mode>(mode);
  modeRef.current = mode;
  const kindRef = useRef<DocKind>(kind);
  kindRef.current = kind;

  const resolvedTheme: "light" | "dark" = useMemo(
    () => (theme === "system" ? (systemDark ? "dark" : "light") : theme),
    [theme, systemDark]
  );
  const lineNumbersOn = settings.lineNumbers ?? true;
  const tabSize = settings.tabSize ?? 4;
  const editorWrap = settings.editorWrap ?? true;
  const contentWidth = settings.contentWidth ?? "normal";
  // JSON 文档强制 json 语言（.txt 装 JSON 嗅探命中时也走 json：折叠 gutter + 语法高亮）
  const editorLanguage =
    kind === "md"
      ? "md"
      : kind === "text" && active?.isJson
      ? "json"
      : (languageNameForPath(currentPath) ?? "text");
  const isJsonDoc = kind === "text" && !!active?.isJson;
  // 压缩单行大文档强制关换行（换行模式下的超长行是病态路径）
  const editorWrapEffective = editorWrap && !active?.hugeSingleLine;

  /** csv/tsv 在阅读模式下渲染成表格；解析只在表格视图激活时做，避免编辑大文件每键重解析 */
  const csvToggle = kind === "text" && isCsvPath(currentPath);
  const csvView = mode === "read" && csvToggle;
  const csvRows = useMemo(
    () => (csvView && currentPath ? parseCsv(content, ext(currentPath)) : null),
    [csvView, currentPath, content]
  );

  const setTitle = useCallback((name: string | null) => {
    getCurrentWindow().setTitle(name ? `${name} — Sparrow` : "Sparrow");
  }, []);

  // 初始化：设置 + 主题 + 恢复上次打开的文档（Tab）
  useEffect(() => {
    let cancelled = false;
    api.getSettings().then(async (s) => {
      // 无论 cancelled 都先落 settings 并标记就绪（放行冷启动 drain 门控）
      setSettings(s);
      setSettingsLoaded(true);
      if (cancelled) return;
      setTheme(s.theme ?? "system");
      if (typeof s.splitRatio === "number" && s.splitRatio >= 0.25 && s.splitRatio <= 0.75) {
        setSplitRatio(s.splitRatio);
      }
      // 侧边栏可见性仅主窗口恢复；新窗口（⌘N）完全从零开始，像 VS Code 新窗口
      setSidebarVisible(isMain ? s.sidebarVisible ?? false : false);
      // 文档 Tab 仅主窗口恢复；新窗口（win-N）从空文档区开始
      const paths = isMain ? (s.openDocs ?? []).filter(Boolean) : [];
      if (paths.length) {
        try {
          // 图片/二进制不读文本：能恢复打开的只有 md/text；其余按扩展名重建占位/图片 Tab
          const textPaths = paths.filter((p) => {
            const k = kindFromPath(p);
            return k === "md" || k === "text";
          });
          const otherDocs: OpenDoc[] = paths
            .filter((p) => !textPaths.includes(p))
            .map((p) => {
              const k = kindFromPath(p);
              return {
                id: p,
                path: p,
                name: basename(p),
                content: "",
                dirty: false,
                mode: "read" as const,
                kind: k === "image" ? ("image" as const) : ("binary" as const),
              };
            });
          const files = textPaths.length ? await api.readTextFiles(textPaths) : [];
          if (cancelled) return;
          const restored: OpenDoc[] = [
            ...files.map((f) => {
              const k = kindFromPath(f.path);
              return {
                id: f.path,
                path: f.path,
                name: basename(f.path),
                content: f.content,
                dirty: false,
                mode: defaultModeFor(f.path, k, s.defaultOpenMode),
                kind: k,
                // json 系扩展名直接判定；其他扩展名留给嗅探 effect 确认
                isJson: k === "text" && isJsonExt(f.path) ? true : undefined,
                hugeSingleLine: k === "text" ? isHugeSingleLine(f.content) : undefined,
              };
            }),
            ...otherDocs,
          ];
          // 函数式合并而非整体覆盖：冷启动「打开方式」传来的文件可能在恢复
          // 读取期间已 openPath 加入 docs，快照覆盖会把它冲掉（表现为双击
          // 文件启动后没打开）。恢复的同路径以重读内容为准，冷启动新开的保留。
          const restoredPaths = new Set(restored.map((d) => d.path));
          setDocs((prev) => [
            ...restored,
            ...prev.filter((d) => d.path && !restoredPaths.has(d.path)),
          ]);
          const ap =
            s.activePath && restored.some((d) => d.path === s.activePath)
              ? s.activePath
              : restored[0]?.id ?? null;
          // 若冷启动文件已抢先激活，保留它，不强制跳回恢复会话的 tab
          setActiveId((prev) => prev ?? ap);
        } catch {
          /* 忽略 */
        }
      }
      // 工作区文件树仅主窗口恢复；新窗口不继承旧目录（⌘N 语义 = 从零开始）
      if (isMain && s.workspaceDir) {
        try {
          const tree = await api.openDirectory(s.workspaceDir);
          if (!cancelled) setRoot(tree);
        } catch {
          /* 目录可能已删除/移动，忽略 */
        }
      }
    });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", listener);
    return () => {
      cancelled = true;
      mq.removeEventListener("change", listener);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    if (!activeId) return;
    const tab = tabsRef.current?.querySelector<HTMLElement>(
      `[data-tab-id="${CSS.escape(activeId)}"]`
    );
    tab?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [activeId, docs.length]);

  const saveSettings = useCallback((next: Partial<Settings>) => {
    setSettings((prev) => {
      const merged = { ...prev, ...next };
      // 仅主窗口落盘：多窗口并发全量写同一 config.json 会互相覆盖
      if (isMain) api.saveSettings(merged);
      return merged;
    });
  }, []);

  const setContentWidth = useCallback(
    (value: Settings["contentWidth"]) => {
      if (!value) return;
      saveSettings({ contentWidth: value });
    },
    [saveSettings]
  );

  const persistDocs = useCallback(
    (nextDocs: OpenDoc[], nextActiveId: string | null) => {
      saveSettings({
        openDocs: nextDocs
          .map((d) => d.path)
          .filter((p): p is string => Boolean(p)),
        activePath: nextDocs.find((d) => d.id === nextActiveId)?.path ?? null,
      });
    },
    [saveSettings]
  );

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

  /** CSV 表格复制：序列化为 TSV，Excel / WPS / 飞书表格粘贴时自动按单元格落位 */
  const copyCsvRows = useCallback(
    async (rows: string[][], selectedCount: number | null) => {
      const where = "可粘贴到 Excel / WPS / 飞书表格";
      try {
        await navigator.clipboard.writeText(toTsv(rows));
        showToast(selectedCount ? `已复制选中 ${selectedCount} 行，${where}` : `已复制全部 ${rows.length} 行，${where}`);
      } catch {
        showToast("复制失败");
      }
    },
    [showToast]
  );

  const uploadOrSaveImageBase64 = useCallback(
    async (base64: string, mime: string, name: string, sourceLabel: "paste" | "drop"): Promise<string | null> => {
      const currentPath = currentPathRef.current;
      const imageHost = settingsRef.current.imageHost;
      try {
        if (imageHost?.enabled) {
          void api.logEvent(
            "image.upload.start",
            { file: name, source: sourceLabel, endpoint: imageHost.endpoint, bucket: imageHost.bucket, prefix: imageHost.prefix },
            currentPath
          );
          const record = await api.uploadImageToS3(base64, mime, name, currentPath);
          void api.logEvent("image.upload.ok", { file: name, url: record.url }, currentPath);
          return `![](${record.url})`;
        }

        void api.logEvent("image.saveLocal", { file: name, source: sourceLabel, reason: "图床未启用" }, currentPath);
        let savedPath: string;
        let markdownSrc: string;
        if (currentPath) {
          const sep = Math.max(currentPath.lastIndexOf("/"), currentPath.lastIndexOf("\\"));
          const dir = sep < 0 ? "" : sep === 0 ? "/" : currentPath.slice(0, sep);
          const assetsDir = dir === "/" ? "/assets" : dir ? `${dir}/assets` : "assets";
          savedPath = `${assetsDir}/${name}`;
          markdownSrc = `assets/${name}`;
        } else {
          const tempDir = await api.getTempDir();
          savedPath = `${tempDir}/${name}`;
          markdownSrc = savedPath;
        }

        await api.writeBinaryFile(savedPath, base64);
        void api.logEvent("image.saveLocal.ok", { file: name, src: markdownSrc }, currentPath);
        return `![](${markdownSrc})`;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        void api.logEvent(`image.${sourceLabel}.error`, { file: name, err: msg }, currentPath);
        console.error("插入图片失败", e);
        showToast(`插入图片失败：${msg.slice(0, 60)}`);
        return null;
      }
    },
    [showToast]
  );

  /** 先在光标处插入上传占位符，完成后原地替换（支持上传期间继续输入或切换 Tab） */
  const insertImageWithPlaceholder = useCallback(
    async (task: () => Promise<string | null>, suffix = ""): Promise<void> => {
      const view = editorViewRef.current;
      const targetDocId = activeIdRef.current;
      if (!view || !targetDocId) return;

      const label = settingsRef.current.imageHost?.enabled ? "上传中..." : "保存图片中...";
      const token = `uploading-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const placeholder = `![${label}](${token})`;
      const { from, to } = view.state.selection.main;
      const insertText = `${placeholder}${suffix}`;
      view.dispatch({
        changes: { from, to, insert: insertText },
        selection: { anchor: from + insertText.length },
      });

      const result = await task();
      const replacement = result ?? "";

      const curView = editorViewRef.current;
      if (curView && activeIdRef.current === targetDocId) {
        const docText = curView.state.doc.toString();
        const idx = docText.indexOf(placeholder);
        if (idx >= 0) {
          curView.dispatch({
            changes: { from: idx, to: idx + placeholder.length, insert: replacement },
          });
          return;
        }
      }
      setDocs((prev) =>
        prev.map((d) =>
          d.id === targetDocId && d.content.includes(placeholder)
            ? { ...d, content: d.content.replace(placeholder, replacement), dirty: true }
            : d
        )
      );
    },
    []
  );

  const pasteImage = useCallback(
    async (file: File): Promise<void> => {
      const currentPath = currentPathRef.current;
      const mime = file.type || "image/png";
      const name = makeImageName(mime);
      void api.logEvent("image.paste", { file: name, mime, size: file.size }, currentPath);
      await insertImageWithPlaceholder(async () => {
        try {
          const base64 = await blobToBase64(file);
          return await uploadOrSaveImageBase64(base64, mime, name, "paste");
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          showToast(`读取剪贴板图片失败：${msg.slice(0, 60)}`);
          return null;
        }
      });
    },
    [insertImageWithPlaceholder, uploadOrSaveImageBase64, showToast]
  );

  const dropImagePaths = useCallback(
    async (paths: string[]): Promise<void> => {
      const currentPath = currentPathRef.current;
      for (let i = 0; i < paths.length; i++) {
        const filePath = paths[i];
        const mime = imageMimeForPath(filePath);
        const name = makeImageName(mime);
        const suffix = i < paths.length - 1 ? "\n" : "";
        void api.logEvent("image.drop", { file: name, mime, src: filePath }, currentPath);
        await insertImageWithPlaceholder(async () => {
          try {
            const base64 = await api.readBinaryFile(filePath);
            return await uploadOrSaveImageBase64(base64, mime, name, "drop");
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            showToast(`读取拖入图片失败：${msg.slice(0, 60)}`);
            return null;
          }
        }, suffix);
      }
    },
    [insertImageWithPlaceholder, uploadOrSaveImageBase64, showToast]
  );

  // Finder 右键「新建」Quick Action 安装/卸载（仅 macOS 真正生效）
  const applyNewFileMenu = useCallback(
    async (patch: Partial<Settings>) => {
      const merged = { ...settingsRef.current, ...patch };
      const on = merged.newFileMenuEnabled ?? false;
      const types = (merged.newFileTypes ?? ["md", "txt"]).filter(
        (t) => t === "md" || t === "txt"
      );
      if (!isMac) return; // Quick Action 仅 macOS，其余平台设置项已隐藏
      try {
        if (on && types.length) await api.installNewFileServices(types);
        else await api.uninstallNewFileServices();
      } catch (e) {
        console.error("右键菜单安装失败", e);
        showToast("Finder 右键菜单更新失败");
      }
    },
    [showToast]
  );

  // 设置页变更：持久化 + 同步派生 state（主题需同步 resolvedTheme）
  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      saveSettings(patch);
      if (patch.theme) setTheme(patch.theme);
      if (patch.newFileMenuEnabled !== undefined || patch.newFileTypes !== undefined) {
        void applyNewFileMenu(patch);
      }
    },
    [saveSettings, applyNewFileMenu]
  );

  const askConfirm = useCallback(
    (message: string, opts?: { danger?: boolean; confirmText?: string }) =>
      new Promise<boolean>((resolve) => {
        setDialog({
          kind: "confirm",
          message,
          danger: opts?.danger,
          confirmText: opts?.confirmText,
          resolve,
        });
      }),
    []
  );

  const askPrompt = useCallback(
    (message: string, opts?: { defaultValue?: string; placeholder?: string }) =>
      new Promise<string | null>((resolve) => {
        setDialog({
          kind: "prompt",
          message,
          defaultValue: opts?.defaultValue,
          placeholder: opts?.placeholder,
          resolve,
        });
      }),
    []
  );

  const updateActive = useCallback((patch: Partial<OpenDoc>) => {
    const id = activeIdRef.current;
    setDocs((ds) => ds.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }, []);

  const switchDoc = useCallback(
    (id: string) => {
      setActiveId(id);
      const d = docsRef.current.find((x) => x.id === id);
      setTitle(d?.name ?? null);
      persistDocs(docsRef.current, id);
    },
    [persistDocs, setTitle]
  );

  // 打开单个文件 → 开 Tab（已开则切换）
  const openPath = useCallback(
    async (path: string, activate = true) => {
      const existing = docsRef.current.find((d) => d.path === path);
      if (existing) {
        if (activate) switchDoc(existing.id);
        return;
      }
      try {
        const k = kindFromPath(path);
        // 图片按扩展名直接展示（本身是二进制，不走文本链路）；其余二进制开占位页
        const isBinary = k !== "image" && (await api.isLikelyBinary(path));
        const text = isBinary ? "" : k === "image" ? "" : await api.readTextFile(path);
        const doc: OpenDoc = {
          id: path,
          path,
          name: basename(path),
          content: text,
          dirty: false,
          mode: defaultModeFor(path, isBinary ? "binary" : k, settingsRef.current.defaultOpenMode),
          kind: isBinary ? "binary" : k,
          // json 系扩展名直接判定；其他扩展名留给嗅探 effect 确认（undefined = 待判定）
          isJson: !isBinary && k === "text" && isJsonExt(path) ? true : undefined,
          hugeSingleLine: !isBinary && k === "text" ? isHugeSingleLine(text) : undefined,
        };
        // 函数式更新：启动期冷启动打开可能与「会话恢复 setDocs(restored)」并发，
        // 快照式覆盖会互相冲掉对方刚加的文档；基于 prev 合并才安全。
        // persist 放在 updater 内基于同一份 next，保证落盘与展示一致
        // （updater 仅启动竞态窗口内可能重复执行，persist 幂等无害）。
        setDocs((prev) => {
          const next = [...prev.filter((d) => d.path !== path), doc];
          persistDocs(next, activate ? doc.id : activeIdRef.current);
          return next;
        });
        if (activate) {
          setActiveId(doc.id);
          setTitle(doc.name);
        }
        addRecent(path);
      } catch (e) {
        console.error("打开失败", e);
        showToast("打开失败：无法读取该文件");
      }
    },
    [switchDoc, persistDocs, setTitle, addRecent, showToast]
  );

  // 打开文件夹 → 侧边栏显示树（不自动开 Tab）
  const openFolder = useCallback(
    async (dirPath?: string): Promise<boolean> => {
      let dir = dirPath;
      if (!dir) {
        const picked = await openDialog({ directory: true, title: "打开文件夹" });
        if (!picked || Array.isArray(picked)) return false;
        dir = picked;
      }
      try {
        const tree = await api.openDirectory(dir);
        setRoot(tree);
        setSidebarVisible(true);
        saveSettings({ sidebarVisible: true, workspaceDir: dir });
        addRecent(dir);
        return true;
      } catch {
        return false; // 不是目录（拖入的是单文件）
      }
    },
    [saveSettings, addRecent]
  );

  const refreshTree = useCallback(async () => {
    if (!root) return;
    try {
      setRoot(await api.openDirectory(root.path));
    } catch (e) {
      console.error("刷新目录失败", e);
    }
  }, [root]);

  // 批量关闭：统一走这里而不是循环 closeDoc——docsRef 在渲染时才同步，
  // 同一轮事件里连关多个会读到旧列表。dirty 只弹一次确认；anchorId 是用户
  // 操作的那个 tab（可幸存），关闭波及当前激活 tab 时优先落在它上。
  const closeDocs = useCallback(
    async (ids: string[], anchorId: string) => {
      if (ids.length === 0) return;
      const targets = docsRef.current.filter((d) => ids.includes(d.id));
      const dirty = targets.filter((d) => d.dirty && d.content.trim().length > 0);
      if (dirty.length > 0) {
        const msg =
          dirty.length === 1
            ? `「${dirty[0].name}」有未保存的修改，关闭将丢失。是否继续？`
            : `${dirty.length} 个标签页有未保存的修改（${dirty.map((d) => d.name).join("、")}），关闭将丢失。是否继续？`;
        if (!(await askConfirm(msg, { danger: true, confirmText: "关闭" }))) return;
      }
      const anchorIdx = docsRef.current.findIndex((d) => d.id === anchorId);
      const nextDocs = docsRef.current.filter((d) => !ids.includes(d.id));
      setDocs(nextDocs);
      let nextActive = activeIdRef.current;
      if (nextActive && ids.includes(nextActive)) {
        const anchor = nextDocs.find((d) => d.id === anchorId);
        const neighbor = anchor ?? nextDocs[Math.min(anchorIdx, nextDocs.length - 1)];
        nextActive = neighbor?.id ?? null;
        setActiveId(nextActive);
        setTitle(neighbor?.name ?? null);
      }
      persistDocs(nextDocs, nextActive);
      // 新窗口关掉最后一个文档后不留空壳窗口（VS Code 行为）；main 保留空状态引导页
      if (nextDocs.length === 0 && !isMain) {
        void getCurrentWindow().close();
      }
    },
    [askConfirm, persistDocs, setTitle]
  );

  const closeDoc = useCallback((id: string) => closeDocs([id], id), [closeDocs]);

  const pickFile = useCallback(async () => {
    const picked = await openDialog({
      multiple: false,
      title: "打开文件",
      filters: [
        { name: "Markdown", extensions: [...MD_EXTS] },
        { name: "纯文本", extensions: TEXT_EXTS },
        { name: "图片", extensions: [...IMAGE_EXTS] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (!picked || Array.isArray(picked)) return;
    await openPath(picked);
  }, [openPath]);

  const openRecent = useCallback(
    async (path: string) => {
      const openedAsDir = await openFolder(path);
      if (!openedAsDir) await openPath(path);
    },
    [openPath, openFolder]
  );

  // Cmd+P 万能打开：按类型分发。目录→设为工作区；文本→应用内开 Tab；
  // 其余（图片/二进制/未知类型）→ Finder 中定位所在文件夹。
  const openAny = useCallback(
    async (rawPath: string) => {
      const res = await api.resolvePath(rawPath, root?.path ?? undefined);
      if (!res.exists) {
        showToast("路径不存在");
        return;
      }
      if (res.isDir) {
        await openFolder(res.path);
        return;
      }
      if (await api.isLikelyBinary(res.path)) {
        import("@tauri-apps/plugin-opener")
          .then(({ revealItemInDir }) => revealItemInDir(res.path))
          .catch(() => showToast("无法在文件管理器中显示"));
        return;
      }
      await openPath(res.path);
    },
    [root, openFolder, openPath, showToast]
  );

  const newDoc = useCallback(() => {
    const id = `untitled-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const kind: DocKind = (settingsRef.current.newFileType ?? "md") === "txt" ? "text" : "md";
    const doc: OpenDoc = {
      id,
      path: null,
      name: kind === "md" ? "未命名.md" : "未命名.txt",
      content: "",
      dirty: false,
      mode: "edit",
      kind,
    };
    const nextDocs = [...docsRef.current, doc];
    setDocs(nextDocs);
    setActiveId(id);
    setTitle(doc.name);
    persistDocs(nextDocs, id);
  }, [persistDocs, setTitle]);

  const saveAs = useCallback(
    async (title = "另存为") => {
      const oldId = activeIdRef.current;
      const activeKind = docsRef.current.find((d) => d.id === oldId)?.kind ?? "md";
      const fallbackExt = activeKind === "text" ? "txt" : "md";
      const picked = await saveDialog({
        title,
        defaultPath:
          currentPathRef.current ?? `${suggestFileName(contentRef.current)}.${fallbackExt}`,
        filters: [
          { name: "Markdown", extensions: [...MD_EXTS] },
          { name: "纯文本", extensions: TEXT_EXTS },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      if (!picked) return;
      try {
        const targetDir = dirname(picked);
        const contentToWrite = await relocateTempImages(contentRef.current, targetDir);
        await api.writeTextFile(picked, contentToWrite);
        setDocs((ds) => {
          const next = ds.map((d) =>
            d.id === oldId
              ? {
                  ...d,
                  id: picked,
                  path: picked,
                  name: basename(picked),
                  content: contentToWrite,
                  dirty: false,
                }
              : d
          );
          persistDocs(next, picked);
          return next;
        });
        setActiveId(picked);
        setTitle(basename(picked));
        showToast("已保存");
      } catch (e) {
        console.error("另存为失败", e);
      }
    },
    [persistDocs, setTitle, showToast]
  );

  const saveFile = useCallback(async () => {
    const path = currentPathRef.current;
    if (!path) {
      await saveAs("保存");
      return;
    }
    try {
      await api.writeTextFile(path, contentRef.current);
      updateActive({ dirty: false });
      showToast("已保存");
    } catch (e) {
      console.error("保存失败", e);
    }
  }, [saveAs, updateActive, showToast]);

  // ===== 自动保存（默认开启，停手 autoSaveDelay 毫秒后落盘）=====
  // 语义对齐 VS Code files.autoSave=afterDelay，但默认是开的（if it can be saved, save it）。
  // 只自动保存"已有落盘路径 + 有未保存改动"的文档；未命名新文档仍需手动另存（避免静默新建文件）。
  const autoSaveTimerRef = useRef<number | null>(null);
  const autoSaveSavingRef = useRef(false);
  // 自动保存进行中的文档 id（tab 上显示"保存中"点）；失败集合用于显示告警色点
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const saveFailedRef = useRef(false);

  useEffect(() => {
    if ((settings.autoSave ?? "afterDelay") === "off") return;
    const delay = Math.max(200, settings.autoSaveDelay ?? 1000);
    // 待保存集合：有路径且 dirty
    const dirty = docs.filter((d) => d.path && d.dirty);
    if (!dirty.length) return;

    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (autoSaveSavingRef.current) return;
      autoSaveSavingRef.current = true;
      // 快照当前待保存内容，保存期间继续编辑不会用旧内容覆盖新结果
      const snapshot = docsRef.current.filter((d) => d.path && d.dirty);
      setSavingIds(new Set(snapshot.map((d) => d.id)));
      void (async () => {
        for (const d of snapshot) {
          const path = d.path as string;
          try {
            await api.writeTextFile(path, d.content);
            // 仅当内容未被后续编辑改写时才清 dirty（对比引用，避免吞掉新改动）
            setDocs((ds) =>
              ds.map((x) => (x.id === d.id && x.content === d.content ? { ...x, dirty: false } : x))
            );
          } catch (e) {
            // 自动保存失败：不弹 toast 刷屏，但要让用户有感知——
            // 保留 dirty（tab 上的点继续显示），并在控制台留痕
            console.error("自动保存失败", path, e);
            saveFailedRef.current = true;
          }
        }
        setSavingIds(new Set());
        autoSaveSavingRef.current = false;
        if (saveFailedRef.current) {
          saveFailedRef.current = false;
          showToast("自动保存失败，请手动 ⌘S");
        }
      })();
    }, delay);
    return () => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [docs, settings.autoSave, settings.autoSaveDelay]);

  // 退出前尽力把未保存内容落盘（关窗口/Cmd+Q 也走这里）
  useEffect(() => {
    if ((settings.autoSave ?? "afterDelay") === "off") return;
    const onBeforeUnload = () => {
      for (const d of docsRef.current) {
        if (d.path && d.dirty) {
          void api.writeTextFile(d.path, d.content).catch(() => {});
        }
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [settings.autoSave]);

  /** 一键格式化 JSON：Rust 流式实现（字面量保真），单事务全文替换（undo 一步还原） */
  const formatJsonDoc = useCallback(async () => {
    const view = editorViewRef.current;
    const indent = settingsRef.current.tabSize ?? 4;
    try {
      const formatted = await api.formatJson(contentRef.current, indent);
      // 格式化会改变行结构：hugeSingleLine（压缩单行）标记随之重算
      const nextHuge = isHugeSingleLine(formatted);
      if (view) {
        // 编辑模式：对 CodeMirror 派发单次全文替换；onChange 链自动置 dirty
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: formatted },
          effects: EditorView.scrollIntoView(0, { y: "start" }),
        });
        view.focus();
        updateActive({ hugeSingleLine: nextHuge });
      } else {
        // 阅读模式（编辑器未挂载）：直接改文档状态
        updateActive({ content: formatted, dirty: true, hugeSingleLine: nextHuge });
      }
      showToast("已格式化");
    } catch (e) {
      const err = e as { line?: number; col?: number; message?: string };
      if (typeof err?.line === "number") {
        showToast(`第 ${err.line} 行第 ${err.col} 列：${err.message}`);
      } else {
        const msg = err instanceof Error ? err.message : String(e);
        showToast(`格式化失败：${msg.slice(0, 60)}`);
      }
    }
  }, [updateActive, showToast]);

  /** JSON 带路径查找：干净且已保存的文档走读盘版（免大内容过 IPC），脏/未保存走内容版 */
  const jsonSearch = useCallback(
    (query: string, caseSensitive: boolean, isRegex: boolean): Promise<JsonSearchResult> => {
      const path = currentPathRef.current;
      const doc = docsRef.current.find((d) => d.id === activeIdRef.current);
      if (path && doc && !doc.dirty) {
        return api.searchJsonPath(path, query, caseSensitive, isRegex);
      }
      return api.searchJson(contentRef.current, query, caseSensitive, isRegex);
    },
    []
  );

  const handleEditorScroller = useCallback((el: HTMLDivElement | null) => {
    editorScrollerRef.current = el;
    setEditorScroller(el);
  }, []);

  /**
   * 「回到顶部」当前应滚动哪个容器：
   * - 编辑器各模式（纯文本编辑 / md 源码 / md 分栏左侧）→ CodeMirror 的 scrollDOM
   * - md 阅读 / 纯文本阅读 / 分栏预览 → content-scroll
   * - CSV 表格 → CsvTable 内部的滚动区（由 wrapper 查询）
   * - 图片 / 占位页 → 无可滚动内容
   */
  const getActiveScroller = useCallback((): HTMLElement | null => {
    if (!activeIdRef.current) return null;
    const k = kindRef.current;
    const m = modeRef.current;
    if (k === "image" || k === "binary") return null;
    // 编辑器可见的模式：纯文本始终编辑器；md 的 edit/split
    const editorVisible = k === "text" ? m !== "read" : m === "edit" || m === "split";
    if (editorVisible) {
      return (editorScrollerRef.current ??
        editorViewRef.current?.scrollDOM ??
        null) as HTMLElement | null;
    }
    if (k === "text" && m === "read") {
      // CSV 表格视图的滚动区在组件内部；限定在内容区内查找，避免多 Tab 时抓错
      return contentMainRef.current?.querySelector<HTMLElement>(".csv-view .csv-scroll") ?? null;
    }
    return contentScrollRef.current;
  }, []);

  /** 切换模式并记录当前阅读/编辑源码行号，便于切后保位 */
  const setDocMode = useCallback(
    (nextMode: Mode) => {
      if (nextMode === modeRef.current) return;
      if (kindRef.current === "md") {
        if (modeRef.current === "read") {
          const scrollEl = contentScrollRef.current;
          const mdEl = mdRef.current;
          if (scrollEl && mdEl) {
            pendingSyncLineRef.current = getPreviewTopLine(scrollEl, mdEl);
          }
        } else {
          const view = editorViewRef.current;
          const scroller = editorScrollerRef.current;
          if (view && scroller) {
            const block = view.lineBlockAtHeight(scroller.scrollTop);
            pendingSyncLineRef.current = view.state.doc.lineAt(block.from).number;
          }
        }
      }
      updateActive({ mode: nextMode });
    },
    [updateActive]
  );

  const toggleSource = useCallback(() => {
    if (kindRef.current === "md") {
      setDocMode(modeRef.current === "read" ? "edit" : "read");
    } else {
      updateActive({ mode: modeRef.current === "read" ? "edit" : "read" });
    }
  }, [setDocMode, updateActive]);

  const toggleSplit = useCallback(() => {
    if (kindRef.current !== "md") return;
    setDocMode(modeRef.current === "split" ? "read" : "split");
  }, [setDocMode]);

  /** 分栏分割线拖拽调整比例 */
  const startSplitResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const pane = splitPaneRef.current;
      if (!pane) return;
      setSplitDragging(true);
      let latest = splitRatio;
      const onMove = (ev: MouseEvent) => {
        const rect = pane.getBoundingClientRect();
        if (rect.width <= 0) return;
        const next = Math.max(0.25, Math.min(0.75, (ev.clientX - rect.left) / rect.width));
        latest = next;
        setSplitRatio(next);
      };
      const onUp = () => {
        setSplitDragging(false);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        saveSettings({ splitRatio: Number(latest.toFixed(3)) });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [splitRatio, saveSettings]
  );

  const resetSplitRatio = useCallback(() => {
    setSplitRatio(0.5);
    saveSettings({ splitRatio: 0.5 });
  }, [saveSettings]);

  const toggleSidebar = useCallback(() => {
    setSidebarVisible((prev) => {
      const next = !prev;
      saveSettings({ sidebarVisible: next });
      return next;
    });
  }, [saveSettings]);

  // JSON 内容识别：激活的 text 文档未判定过、扩展名非 json 系、首字符疑似 JSON（{ 或 [）时读盘校验确认。
  // 覆盖打开与重启恢复两条路；后台 Tab 等激活时才补判定，恢复时不多花 IPC。
  useEffect(() => {
    if (!active || active.kind !== "text" || active.isJson !== undefined) return;
    const docPath = active.path;
    if (!docPath || isJsonExt(docPath)) {
      // 未保存文档按首字符宽松判定（格式化时会严格校验兜底）；json 系扩展名直接认
      const first = content[0];
      updateActive({ isJson: isJsonExt(docPath) || first === "{" || first === "[" });
      return;
    }
    const first = content[0];
    if (first !== "{" && first !== "[") {
      updateActive({ isJson: false });
      return;
    }
    let cancelled = false;
    api
      .checkJsonPath(docPath)
      .then((res) => {
        if (!cancelled) updateActive({ isJson: res.valid });
      })
      .catch(() => {
        if (!cancelled) updateActive({ isJson: false });
      });
    return () => {
      cancelled = true;
    };
  }, [active?.id, active?.kind, active?.isJson, content, updateActive]);

  // 任务列表行只对 md 有意义；大文件跳过（全文 split 的 O(n) 每键重算）
  const taskLines = useMemo(
    () => (kind === "md" && content.length <= 1_000_000 ? scanTaskLines(content) : []),
    [content, kind]
  );

  const toggleTask = useCallback(
    (line: number, checked: boolean) => {
      const path = currentPathRef.current;
      const cur = contentRef.current;
      if (!path) return;
      const lines = cur.split("\n");
      const target = lines[line];
      if (target === undefined) return;
      const nextLine = target.replace(
        /^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]/,
        `$1[${checked ? "x" : " "}]`
      );
      if (nextLine === target) return;
      lines[line] = nextLine;
      const next = lines.join("\n");
      updateActive({ content: next });
      api.writeTextFile(path, next).catch(() => updateActive({ dirty: true }));
    },
    [updateActive]
  );

  // 渲染预览（阅读模式立即渲染；分栏模式打字时 120ms 防抖，切文档/切模式立即渲染）
  useEffect(() => {
    const showPreview = kind === "md" && (mode === "read" || mode === "split");
    if (!showPreview) {
      setHtml("");
      renderedModeRef.current = mode;
      return;
    }
    const path = currentPathRef.current;
    const fileDir = path ? dirname(path) : undefined;
    const sameDoc = renderedPathRef.current === path;
    const sameMode = renderedModeRef.current === mode;
    renderedPathRef.current = path;
    renderedModeRef.current = mode;

    const runRender = () => {
      const scrollEl = contentScrollRef.current;
      const prevTop = scrollEl?.scrollTop ?? 0;
      setHtml(renderMarkdown(content, fileDir));
      // 阅读模式同文档重渲染（如勾选任务列表）保持原滚动位置；分栏模式由行号同步接管
      if (mode === "read" && sameDoc && sameMode && scrollEl && pendingSyncLineRef.current === null) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            scrollEl.scrollTop = prevTop;
          });
        });
      }
    };

    if (mode === "split" && sameDoc && sameMode) {
      const timer = window.setTimeout(runRender, 120);
      return () => window.clearTimeout(timer);
    }
    runRender();
  }, [content, mode, kind]);

  useEffect(() => {
    const showPreview = kind === "md" && (mode === "read" || mode === "split");
    if (!showPreview || !mdRef.current) return;
    void enhanceRendered(mdRef.current, resolvedTheme, {
      taskLines,
      onTaskToggle: toggleTask,
      onToast: showToast,
    }).then(() => {
      // 切入阅读/分栏模式后恢复切前记录的源码行号
      const targetLine = pendingSyncLineRef.current;
      if (targetLine !== null && contentScrollRef.current && mdRef.current) {
        scrollPreviewToLine(contentScrollRef.current, mdRef.current, targetLine);
        if (mode === "read") {
          pendingSyncLineRef.current = null;
        }
      }
    });
  }, [html, mode, kind, resolvedTheme, taskLines, toggleTask, showToast]);

  // 切入编辑/分栏模式后恢复切前记录的源码行号到编辑器
  useEffect(() => {
    if (kind !== "md" || (mode !== "edit" && mode !== "split")) return;
    const targetLine = pendingSyncLineRef.current;
    if (targetLine === null) return;
    const view = editorViewRef.current;
    const scroller = editorScroller;
    if (!view || !scroller) return;
    requestAnimationFrame(() => {
      const clamped = Math.max(1, Math.min(targetLine, view.state.doc.lines));
      const pos = view.state.doc.line(clamped).from;
      const block = view.lineBlockAt(pos);
      scroller.scrollTop = Math.max(0, block.top - 16);
      pendingSyncLineRef.current = null;
    });
  }, [mode, kind, editorScroller]);

  // 分栏模式：编辑器 ↔ 预览区基于 [data-line] 双向滚动同步（带防回弹锁）
  useEffect(() => {
    if (kind !== "md" || mode !== "split") return;
    const preview = contentScrollRef.current;
    const scroller = editorScroller;
    if (!preview || !scroller) return;

    const armLock = (who: "editor" | "preview") => {
      scrollSyncLockRef.current = who;
      if (scrollSyncTimerRef.current) window.clearTimeout(scrollSyncTimerRef.current);
      scrollSyncTimerRef.current = window.setTimeout(() => {
        scrollSyncLockRef.current = null;
      }, 90);
    };

    const onEditorScroll = () => {
      if (scrollSyncLockRef.current === "preview") return;
      const view = editorViewRef.current;
      const mdEl = mdRef.current;
      if (!view || !mdEl) return;
      armLock("editor");
      if (scroller.scrollTop <= 2) {
        preview.scrollTop = 0;
        return;
      }
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) {
        preview.scrollTop = preview.scrollHeight;
        return;
      }
      const block = view.lineBlockAtHeight(scroller.scrollTop);
      const topLine = view.state.doc.lineAt(block.from).number;
      scrollPreviewToLine(preview, mdEl, topLine);
    };

    const onPreviewScroll = () => {
      if (scrollSyncLockRef.current === "editor") return;
      const view = editorViewRef.current;
      const mdEl = mdRef.current;
      if (!view || !mdEl) return;
      armLock("preview");
      if (preview.scrollTop <= 2) {
        scroller.scrollTop = 0;
        return;
      }
      if (preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 4) {
        scroller.scrollTop = scroller.scrollHeight;
        return;
      }
      const topLine = getPreviewTopLine(preview, mdEl);
      const clamped = Math.max(1, Math.min(topLine, view.state.doc.lines));
      const pos = view.state.doc.line(clamped).from;
      const block = view.lineBlockAt(pos);
      scroller.scrollTop = Math.max(0, block.top);
    };

    scroller.addEventListener("scroll", onEditorScroll, { passive: true });
    preview.addEventListener("scroll", onPreviewScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onEditorScroll);
      preview.removeEventListener("scroll", onPreviewScroll);
    };
  }, [kind, mode, editorScroller]);

  // 拖拽：编辑/分栏态拖入图片→直接上传/保存并插入光标处；其余文件夹→侧边栏树，单文件→开 Tab
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over") {
        setDragOver(true);
      } else if (event.payload.type === "drop") {
        setDragOver(false);
        const paths = event.payload.paths;
        if (!paths.length) return;
        const canInsertImage =
          activeIdRef.current !== null &&
          kindRef.current === "md" &&
          (modeRef.current === "edit" || modeRef.current === "split") &&
          paths.every(isImagePath);
        if (canInsertImage) {
          void dropImagePaths(paths);
          return;
        }
        const path = paths[0];
        openFolder(path).then((ok) => {
          if (!ok) void openPath(path);
        });
      } else if (event.payload.type === "leave") {
        setDragOver(false);
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [openFolder, openPath, dropImagePaths]);

  // 系统菜单「Markdown → 设置…」事件
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      unlisten = await listen("open-settings", () => {
        if (!cancelled) setShowSettings(true);
      });
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // 外部唤起：Finder 右键「新建」(new-file-request) / 双击文件 (open-file-request)
  // 本 effect 依赖必须保持稳定，否则启动期 openPath 身份变化（settings 载入后
  // addRecent 重建）触发重跑：旧实例无条件 drain 吃掉冷启动暂存文件却被
  // cancelled 丢弃，新实例再 drain 已是空 → 双击文件启动后静默丢失。
  // 因此用 ref 转发回调 + drainedRef 保证 drain 全局只执行一次。
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;
  const drainedRef = useRef(false);
  // drain 前等 settings 就绪：openPath 的 persistDocs 会全量写 config.json，
  // 若在 getSettings 返回前执行会把未加载的默认设置覆盖落盘。
  // 用「settingsLoaded → 渲染提交后放行」的方式，保证放行时 openPathRef
  // 已指向携带最新设置（addRecent 的 recentFiles）的实例。
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const settingsReadyResolveRef = useRef<(() => void) | null>(null);
  // useState 惰性初始化：Promise 及其 resolve 只创建一次。
  // 不能用 useRef(new Promise(...))——初始化器每次渲染都会求值，
  // resolve 引用会被后续渲染创建的一次性 Promise 覆盖，真正的 promise 永远挂起。
  const [settingsReady] = useState<Promise<void>>(() => {
    let resolve!: () => void;
    const p = new Promise<void>((r) => {
      resolve = r;
    });
    settingsReadyResolveRef.current = resolve;
    return p;
  });
  useEffect(() => {
    if (settingsLoaded) settingsReadyResolveRef.current?.();
  }, [settingsLoaded]);
  useEffect(() => {
    let un1: (() => void) | undefined;
    let un2: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      un1 = await listen<{ kind: string; dir: string }>("new-file-request", async (e) => {
        const { kind, dir } = e.payload;
        try {
          const p = await api.newFileInDir(dir, kind);
          await openPathRef.current(p);
        } catch (err) {
          console.error("新建失败", err);
          showToast("新建文件失败");
        }
      });
      un2 = await listen<string>("open-file-request", (e) => {
        void openPathRef.current(e.payload);
      });
      // 冷启动缓冲：监听注册后 drain 一次，取出启动期间暂存的待打开文件
      // （macOS「打开方式」/ 双击唤起）。待开文件只属于 main——新窗口不 drain。
      if (isMain && !drainedRef.current) {
        drainedRef.current = true;
        await settingsReady;
        const pending = await api.drainPendingOpenFile();
        for (const p of pending) void openPathRef.current(p);
      }
      if (cancelled) {
        un1?.();
        un2?.();
      }
    })();
    return () => {
      cancelled = true;
      un1?.();
      un2?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showToast]);

  // Tab 路径集合变化 → 全量上报监听列表（只监听可编辑的 md/text）。
  // 依赖路径串而非 docs 数组：否则每敲一键都会全量重建 Rust 侧文件监听器。
  const watchPathsKey = useMemo(
    () =>
      docs
        .filter((d) => d.path && (d.kind === "md" || d.kind === "text"))
        .map((d) => d.path as string)
        .join("\n"),
    [docs]
  );
  useEffect(() => {
    const paths = watchPathsKey ? watchPathsKey.split("\n") : [];
    api.watchFiles(paths).catch(() => {});
  }, [watchPathsKey]);

  // 外部修改到达：无未保存修改则静默重读；有冲突则让用户选（绝不静默覆盖本地编辑）。
  // 本应用自己的保存也会触发通知，重读后内容一致即忽略，等于空转。
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      unlisten = await listen<string>("file-changed", async (e) => {
        const path = e.payload;
        const doc = docsRef.current.find((d) => d.path === path);
        if (!doc) return;
        let disk: string;
        try {
          disk = await api.readTextFile(path);
        } catch {
          showToast(`「${doc.name}」已被外部删除或无法读取`);
          return;
        }
        if (disk === doc.content) return;
        if (doc.dirty) {
          const reload = await askConfirm(
            `「${doc.name}」已在磁盘上被其他程序修改，且本窗口有未保存的修改。\n重新加载将丢弃本地修改；保留修改则保存时会覆盖磁盘内容。`,
            { danger: true, confirmText: "重新加载" }
          );
          if (!reload) return;
        }
        setDocs((ds) =>
          ds.map((d) =>
            d.id === doc.id
              ? { ...d, content: disk, dirty: false, hugeSingleLine: isHugeSingleLine(disk) }
              : d
          )
        );
      });
    })();
    return () => {
      unlisten?.();
    };
  }, [askConfirm, showToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "n") {
        e.preventDefault();
        void api.newWindow();
      } else if (key === "t") {
        e.preventDefault();
        newDoc();
      } else if (key === "o" && e.shiftKey) {
        e.preventDefault();
        void openFolder();
      } else if (key === "o") {
        e.preventDefault();
        void pickFile();
      } else if (key === "w") {
        e.preventDefault();
        if (activeIdRef.current) void closeDoc(activeIdRef.current);
      } else if (key === "s" && e.shiftKey) {
        e.preventDefault();
        void saveAs();
      } else if (key === "s") {
        e.preventDefault();
        void saveFile();
      } else if (key === "p") {
        e.preventDefault();
        // 已在搜索模式 → 关闭；在路径模式 → 切回搜索模式；未开 → 打开
        if (showQuickSwitcher && !quickSwitcherPathOnly) setShowQuickSwitcher(false);
        else {
          setQuickSwitcherPathOnly(false);
          setShowQuickSwitcher(true);
        }
      } else if (key === "l") {
        e.preventDefault();
        setShowGoToLine(true);
      } else if (key === "e") {
        e.preventDefault();
        toggleSource();
      } else if (key === "\\") {
        e.preventDefault();
        toggleSplit();
      } else if (key === "b" && e.shiftKey) {
        e.preventDefault();
        toggleSidebar();
      } else if (key === ",") {
        e.preventDefault();
        setShowSettings((s) => !s);
      } else if (key === "arrowup" || key === "arrowdown") {
        // ⌘↑ / ⌘↓：长文快速到顶/到底（覆盖阅读模式与纯文本阅读；编辑器内由本逻辑统一接管，
        // 因为 CodeMirror 的 Mod-↑ 只跳到首行而不滚动整页，行为不一致）
        const scroller = getActiveScroller();
        if (!scroller) return;
        e.preventDefault();
        // 瞬时到位：长文平滑滚动会一段一段跑、耗时数秒，不符合"到顶/到底"的预期
        scroller.scrollTop = key === "arrowup" ? 0 : scroller.scrollHeight;
      } else if (key === "f" && e.shiftKey) {
        // ⇧⌘F 格式化 JSON（仅 JSON 文档生效）
        e.preventDefault();
        if (kindRef.current === "text" && docsRef.current.find((d) => d.id === activeIdRef.current)?.isJson) {
          void formatJsonDoc();
        }
      } else if (key === "f") {
        // 页内查找/替换:Option 同时按 = 直接展开替换行聚焦。面板已开时由面板自己的
        // capture 监听接管(Cmd+F 只聚焦查找框),不会走到这里。
        e.preventDefault();
        e.stopPropagation();
        const view = editorViewRef.current;
        let q = "";
        if (view) {
          const { from, to } = view.state.selection.main;
          if (to > from && to - from < 200) q = view.state.sliceDoc(from, to).replace(/\n+/g, " ");
        } else {
          const s = (window.getSelection()?.toString() ?? "").split("\n")[0];
          if (s && s.length < 200) q = s;
        }
        setSearchPanel((p) => ({ open: true, replace: e.altKey, query: q || "", seq: p.seq + 1 }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openFolder, pickFile, closeDoc, saveFile, saveAs, toggleSource, toggleSplit, toggleSidebar, newDoc, showQuickSwitcher, quickSwitcherPathOnly, getActiveScroller]);

  const copyFromEditor = useCallback(async () => {
    const view = editorViewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const text = view.state.sliceDoc(from, to);
    if (!text) {
      showToast("未选中内容");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制");
    } catch {
      showToast("复制失败");
    }
  }, [showToast]);

  const cutFromEditor = useCallback(async () => {
    const view = editorViewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const text = view.state.sliceDoc(from, to);
    if (!text) {
      showToast("未选中内容");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      view.dispatch({ changes: { from, to, insert: "" } });
      showToast("已剪切");
    } catch {
      showToast("剪切失败");
    }
  }, [showToast]);

  const pasteIntoEditor = useCallback(async () => {
    const view = editorViewRef.current;
    if (!view) return;
    try {
      const text = await navigator.clipboard.readText();
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
      view.focus();
      showToast("已粘贴");
    } catch {
      showToast("无法读取剪贴板");
    }
  }, [showToast]);

  const copyLineAddress = useCallback(async () => {
    const path = currentPathRef.current;
    if (!path) {
      showToast("请先保存文件");
      return;
    }
    const view = editorViewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const startLine = view.state.doc.lineAt(from).number;
    const endLine = view.state.doc.lineAt(to).number;
    const address =
      startLine === endLine ? `${path}:${startLine}` : `${path}:${startLine}-${endLine}`;
    try {
      await navigator.clipboard.writeText(address);
      showToast("已复制行地址");
    } catch {
      showToast("复制失败");
    }
  }, [showToast]);

  const copyPath = useCallback(async () => {
    const path = currentPathRef.current;
    if (!path) {
      showToast("文件尚未保存，暂无路径");
      return;
    }
    try {
      await navigator.clipboard.writeText(path);
      showToast("已复制文件路径");
    } catch {
      showToast("复制失败");
    }
  }, [showToast]);

  // 预览模式复制行地址：行号来自渲染时标记的 data-line（markdown.ts source_line 规则）
  const copyReadLineAddress = useCallback(
    async (line: number | null, endLine: number | null = null) => {
      const path = currentPathRef.current;
      if (!path) {
        showToast("请先保存文件");
        return;
      }
      const range = line && endLine && endLine !== line ? `:${line}-${endLine}` : line ? `:${line}` : "";
      try {
        await navigator.clipboard.writeText(path + range);
        showToast(range ? "已复制行地址" : "已复制文件路径");
      } catch {
        showToast("复制失败");
      }
    },
    [showToast]
  );

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!active) return;
    e.preventDefault();

    if (mode === "edit") {
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: "剪切", onClick: cutFromEditor },
          { label: "复制", onClick: copyFromEditor },
          { label: "粘贴", onClick: pasteIntoEditor },
          { label: "separator", separator: true, onClick: () => {} },
          { label: "复制所在行地址", onClick: copyLineAddress },
          {
            label: "在文件夹中显示",
            onClick: () => {
              const p = currentPathRef.current;
              if (!p) {
                showToast("文件尚未保存，暂无路径");
                return;
              }
              revealInFinder(p);
            },
          },
        ],
      });
      return;
    }

    // 图片/二进制：只有路径级操作
    if (kind === "image" || kind === "binary") {
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: "复制文件路径", onClick: () => void copyPath() },
          {
            label: "在文件夹中显示",
            onClick: () => {
              const p = currentPathRef.current;
              if (!p) {
                showToast("文件尚未保存，暂无路径");
                return;
              }
              revealInFinder(p);
            },
          },
        ],
      });
      return;
    }

    // 预览模式：有跨块选区时取选区首尾所在行(范围地址)；否则取点击位置的块行
    const lineOfNode = (node: Node | null): number | null => {
      const el =
        node?.nodeType === 1
          ? (node as HTMLElement).closest("[data-line]")
          : node?.parentElement?.closest("[data-line]") ?? null;
      return el ? Number((el as HTMLElement).dataset.line) : null;
    };
    let line: number | null = null;
    let endLine: number | null = null;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
      const a = lineOfNode(sel.anchorNode);
      const f = lineOfNode(sel.focusNode);
      if (a != null && f != null) {
        line = Math.min(a, f);
        endLine = Math.max(a, f);
      } else {
        line = a ?? f;
      }
    }
    if (line == null) {
      const el = (e.target as HTMLElement).closest("[data-line]");
      line = el ? Number((el as HTMLElement).dataset.line) : null;
    }
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: "复制", onClick: copySelectionPlain },
        { label: "separator", separator: true, onClick: () => {} },
        { label: "复制所在行地址", onClick: () => void copyReadLineAddress(line, endLine) },
        {
          label: "在文件夹中显示",
          onClick: () => {
            const p = currentPathRef.current;
            if (!p) {
              showToast("文件尚未保存，暂无路径");
              return;
            }
            revealInFinder(p);
          },
        },
      ],
    });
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

  const revealInFinder = (path: string | null) => {
    if (!path) return;
    import("@tauri-apps/plugin-opener").then(({ revealItemInDir }) => revealItemInDir(path));
  };

  // 跳转到行：编辑模式用 CodeMirror 精确定位；Markdown 阅读模式按 data-line 就近定位
  const jumpToLine = useCallback(
    (line: number) => {
      const view = editorViewRef.current;
      if (view) {
        const doc = view.state.doc;
        const target = doc.line(Math.max(1, Math.min(line, doc.lines)));
        view.dispatch({
          selection: { anchor: target.from, head: target.to },
          effects: EditorView.scrollIntoView(target.from, { y: "center" }),
        });
        view.focus();
        return;
      }
      if (mode === "read" && kind === "md") {
        const host = mdRef.current;
        if (host) {
          const blocks = Array.from(host.querySelectorAll<HTMLElement>("[data-line]"));
          let best: HTMLElement | null = null;
          let bestLine = 0;
          for (const b of blocks) {
            const l = Number(b.dataset.line) || 0;
            if (l <= line && l >= bestLine) {
              bestLine = l;
              best = b;
            }
          }
          if (best) {
            best.scrollIntoView({ block: "center" });
            return;
          }
        }
      }
      showToast("跳转到行仅在编辑模式可用");
    },
    [mode, kind, showToast]
  );

  const openMoreMenu = (e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({
      x: rect.right,
      y: rect.bottom + 4,
      header: "contentWidth",
      items: [
        { label: "新建窗口", kbd: mod() + "N", onClick: () => void api.newWindow() },
        { label: "新建文件", kbd: mod() + "T", onClick: newDoc },
        { label: "最近文件", kbd: mod() + "P", onClick: () => setShowQuickSwitcher(true) },
        { label: "separator", separator: true, onClick: () => {} },
        ...(kind === "md"
          ? [
              {
                label: mode === "split" ? "退出分栏" : "分栏预览",
                kbd: mod() + "\\",
                onClick: toggleSplit,
              },
            ]
          : []),
        {
          label: mode === "read" ? "查看源码" : "返回预览",
          kbd: mod() + "E",
          onClick: toggleSource,
        },
        { label: "separator", separator: true, onClick: () => {} },
        { label: "打开文件", kbd: mod() + "O", onClick: pickFile },
        { label: "打开文件夹", kbd: modShift() + "O", onClick: () => void openFolder() },
        {
          label: "按路径打开",
          onClick: () => {
            setQuickSwitcherPathOnly(true);
            setShowQuickSwitcher(true);
          },
        },
        {
          label: "跳转到行",
          kbd: mod() + "L",
          onClick: () => setShowGoToLine(true),
        },
        ...(isJsonDoc
          ? [{ label: "格式化 JSON", kbd: modShift() + "F", onClick: () => void formatJsonDoc() }]
          : []),
        { label: "separator", separator: true, onClick: () => {} },
        { label: "设置", kbd: mod() + ",", onClick: () => setShowSettings(true) },
        { label: "separator", separator: true, onClick: () => {} },
        {
          label: "关闭文档",
          kbd: mod() + "W",
          onClick: () => {
            if (activeId) void closeDoc(activeId);
          },
        },
        { label: "保存", kbd: mod() + "S", onClick: saveFile },
        { label: "另存为", kbd: modShift() + "S", onClick: () => saveAs() },
        { label: "查找替换", kbd: mod() + "F", onClick: () => {
          const view = editorViewRef.current;
          let q = "";
          if (view) {
            const { from, to } = view.state.selection.main;
            if (to > from && to - from < 200) q = view.state.sliceDoc(from, to).replace(/\n+/g, " ");
          }
          setSearchPanel((p) => ({ open: true, replace: false, query: q, seq: p.seq + 1 }));
        } },
      ],
    });
  };

  const charCount = content.length;
  // 大文件跳过三遍正则的全文统计（-1 表示未统计），只在保存/打开的体量下才即时算
  const wordCount = useMemo(() => {
    if (content.length > 300_000) return -1;
    const t = content.replace(/```[\s\S]*?```/g, " ").replace(/[#>*`~\-_\[\]()!|]/g, " ");
    const cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
    const words = t.split(/\s+/).filter(Boolean).length;
    return cjk + words;
  }, [content]);
  const totalLines = showGoToLine
    ? (editorViewRef.current?.state.doc.lines ?? countLines(content))
    : 0;

  return (
    <div className={`app${dragOver ? " dragging" : ""}`}>
      {/* 窗口级标题栏：Mac 红绿灯留白 + 居中文档名 + 右侧按钮；Windows 自绘窗口控制键 */}
      <div
        className="titlebar"
        data-tauri-drag-region
        onDoubleClick={
          isWindows
            ? (e) => {
                // 双击标题栏空白处最大化/还原（Mac 系统自带）
                if ((e.target as HTMLElement).hasAttribute("data-tauri-drag-region")) {
                  void getCurrentWindow().toggleMaximize();
                }
              }
            : undefined
        }
      >
        {isMac && <div className="tb-spacer" data-tauri-drag-region />}
        <div className="tb-title">{active?.name ?? "Sparrow"}</div>
        <div className="tb-actions">
          {active && kind === "md" && (
            <div className="tb-mode-group" role="group" aria-label="视图模式">
              <button
                type="button"
                className={`tb-mode-btn${mode === "read" ? " active" : ""}`}
                title={`阅读 (${mod()}E)`}
                aria-label="阅读"
                aria-pressed={mode === "read"}
                onClick={() => setDocMode("read")}
              >
                <Icon name="eye" size={14} />
              </button>
              <button
                type="button"
                className={`tb-mode-btn${mode === "split" ? " active" : ""}`}
                title={`分栏 (${mod()}\\ )`.replace(" )", ")")}
                aria-label="分栏"
                aria-pressed={mode === "split"}
                onClick={() => setDocMode("split")}
              >
                <Icon name="split" size={14} />
              </button>
              <button
                type="button"
                className={`tb-mode-btn${mode === "edit" ? " active" : ""}`}
                title={`源码 (${mod()}E)`}
                aria-label="源码"
                aria-pressed={mode === "edit"}
                onClick={() => setDocMode("edit")}
              >
                <Icon name="pencil" size={14} />
              </button>
            </div>
          )}
          {active && kind === "text" && (
            <button
              className="tb-toggle"
              title={mode === "read" ? `编辑 (${mod()}E)` : csvToggle ? `表格 (${mod()}E)` : `查看 (${mod()}E)`}
              aria-label={mode === "read" ? "编辑" : csvToggle ? "表格" : "查看"}
              onClick={toggleSource}
            >
              <Icon name={mode === "read" ? "pencil" : "eye"} size={14} />
              <span>{mode === "read" ? "编辑" : csvToggle ? "表格" : "查看"}</span>
            </button>
          )}
          {active && isJsonDoc && (
            <button
              className="tb-toggle"
              title={`格式化 JSON (${modShift()}F)`}
              aria-label="格式化 JSON"
              onClick={() => void formatJsonDoc()}
            >
              <Icon name="format" size={14} />
              <span>格式化</span>
            </button>
          )}
          <button
            className={`tb-icon${sidebarVisible ? " active" : ""}`}
            title={`侧边栏 (${modShift()}B)`}
            aria-label="侧边栏"
            onClick={toggleSidebar}
          >
            <Icon name="panel" size={16} />
          </button>
          <button className="tb-icon" title="更多" aria-label="更多" onClick={openMoreMenu}>
            <Icon name="more" size={16} />
          </button>
        </div>
        {isWindows && <WindowControls />}
      </div>

      <div className="app-body">
        {sidebarVisible && (
          <Sidebar
            root={root}
            currentPath={currentPath}
            onOpenFile={(p) => void openPath(p)}
            onOpenDir={() => void openFolder()}
            onRefresh={refreshTree}
            onTreeChanged={refreshTree}
            onReveal={(p) => revealInFinder(p)}
            askConfirm={askConfirm}
            askPrompt={askPrompt}
            onToast={showToast}
          />
        )}
        <div className={`content ${contentWidth ?? "normal"}`} onContextMenu={handleContextMenu}>
          {docs.length > 0 && (
            <div className="tabbar">
              <div className="tabbar-tabs" ref={tabsRef}>
                {docs.map((d) => (
                  <div
                    key={d.id}
                    data-tab-id={d.id}
                    className={`tab${d.id === activeId ? " active" : ""}`}
                    title={d.path ?? ""}
                    onClick={() => switchDoc(d.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      // 不让冒泡到 .content 的内容区菜单
                      e.stopPropagation();
                      const idx = docs.findIndex((x) => x.id === d.id);
                      setMenu({
                        x: e.clientX,
                        y: e.clientY,
                        items: [
                          { label: "关闭标签页", onClick: () => void closeDocs([d.id], d.id) },
                          { label: "关闭其他标签页", onClick: () => void closeDocs(docs.filter((x) => x.id !== d.id).map((x) => x.id), d.id) },
                          { label: "关闭右侧标签页", onClick: () => void closeDocs(docs.slice(idx + 1).map((x) => x.id), d.id) },
                          ...(d.path
                            ? ([
                                { label: "separator", separator: true, onClick: () => {} },
                                { label: "在文件夹中显示", onClick: () => revealInFinder(d.path) },
                              ] as MenuItem[])
                            : []),
                        ],
                      });
                    }}
                  >
                    <span className="tab-name">{d.name}</span>
                    {/* 未保存标记：自动保存开启时只在"保存中"短暂显示（打字不闪）；
                        关闭自动保存时恢复传统语义——有改动就一直显示 */}
                    {(settings.autoSave ?? "afterDelay") === "off"
                      ? d.dirty && <span className="tab-dot" title="未保存" />
                      : (d.dirty && savingIds.has(d.id)) && (
                          <span className="tab-dot tab-dot-saving" title="保存中" />
                        )}
                    <button
                      className="tab-close"
                      title="关闭"
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeDoc(d.id);
                      }}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  </div>
                ))}
              </div>
              <button
                className="tab-new"
                title={`新建文件 (${mod()}T)`}
                aria-label="新建文件"
                onClick={newDoc}
              >
                <Icon name="plus" size={14} />
              </button>
            </div>
          )}

          <div className="content-main" ref={contentMainRef}>
            {active ? (
              kind === "image" ? (
                <ImageView path={currentPath!} />
              ) : kind === "binary" ? (
                <UnsupportedView path={currentPath!} onReveal={(p) => revealInFinder(p)} />
              ) : kind === "text" ? (
                mode === "read" ? (
                  csvView && csvRows ? (
                    <CsvTable rows={csvRows} onCopy={(tsv, n) => void copyCsvRows(tsv, n)} />
                  ) : (
                    <div className="content-scroll" ref={contentScrollRef}>
                      <pre ref={plainViewRef} className={`plain-view${settings.plainTextWrap ?? true ? "" : " nowrap"}`}>
                        {content}
                      </pre>
                    </div>
                  )
                ) : (
                  <MarkdownEditor
                    value={content}
                    theme={resolvedTheme}
                    language={editorLanguage}
                    editorRef={editorViewRef}
                    onScroller={handleEditorScroller}
                    showLineNumbers={lineNumbersOn}
                    tabSize={tabSize}
                    wrap={editorWrapEffective}
                    onChange={(v) => updateActive({ content: v, dirty: true })}
                  />
                )
              ) : mode === "read" ? (
                <div className="content-scroll" ref={contentScrollRef}>
                  <div
                    className={`md-container markdown-body${resolvedTheme === "dark" ? " dark" : ""}`}
                    ref={mdRef}
                    dangerouslySetInnerHTML={{ __html: html }}
                  />
                </div>
              ) : mode === "split" ? (
                <div
                  className={`split-pane${splitDragging ? " resizing" : ""}`}
                  ref={splitPaneRef}
                >
                  <div className="split-editor" style={{ flexBasis: `${splitRatio * 100}%` }}>
                    <MarkdownEditor
                      value={content}
                      theme={resolvedTheme}
                      editorRef={editorViewRef}
                      onScroller={handleEditorScroller}
                      showLineNumbers={lineNumbersOn}
                      tabSize={tabSize}
                      wrap={editorWrapEffective}
                      onChange={(v) => updateActive({ content: v, dirty: true })}
                      onPasteImage={pasteImage}
                    />
                  </div>
                  <div
                    className="split-divider"
                    role="separator"
                    aria-orientation="vertical"
                    title="拖动调整比例，双击复位"
                    onMouseDown={startSplitResize}
                    onDoubleClick={resetSplitRatio}
                  />
                  <div className="split-preview">
                    <div className="content-scroll split-scroll" ref={contentScrollRef}>
                      <div
                        className={`md-container markdown-body${resolvedTheme === "dark" ? " dark" : ""}`}
                        ref={mdRef}
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <MarkdownEditor
                  value={content}
                  theme={resolvedTheme}
                  editorRef={editorViewRef}
                  onScroller={handleEditorScroller}
                  showLineNumbers={lineNumbersOn}
                  tabSize={tabSize}
                  wrap={editorWrapEffective}
                  language={editorLanguage}
                  onChange={(v) => updateActive({ content: v, dirty: true })}
                  onPasteImage={pasteImage}
                />
              )
            ) : (
              <WelcomeScreen
                onNewFile={newDoc}
                onOpenFile={pickFile}
                onOpenDir={() => void openFolder()}
                recentFiles={settings.recentFiles ?? []}
                onOpenRecent={(p) => void openRecent(p)}
              />
            )}
            {/* 长文回顶部：滚动超过一屏才淡入，外圈是阅读进度 */}
            {active && (
              <ScrollToTop
                getScroller={getActiveScroller}
                resetKey={`${activeId ?? ""}|${kind}|${mode}`}
              />
            )}
          </div>

          {active && (
            <div className="statusbar">
              <span
                className="sb-path"
                title={currentPath ? "点击复制路径" : ""}
                role="button"
                tabIndex={currentPath ? 0 : -1}
                onClick={copyPath}
                onKeyDown={(e) => {
                  if (currentPath && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    void copyPath();
                  }
                }}
              >
                {currentPath ?? ""}
              </span>
              <span className="sb-info">
                {kind === "image"
                  ? "图片"
                  : kind === "binary"
                  ? "不支持预览"
                  : `${csvToggle
                      ? mode === "read" ? "表格" : "源码"
                      : kind === "text"
                      ? mode === "read" ? "查看" : "编辑"
                      : mode === "read" ? "阅读" : mode === "split" ? "分栏" : "源码"}${
                      isJsonDoc && active?.hugeSingleLine ? " · 压缩 JSON" : ""
                    } · ${wordCount < 0 ? "—" : `${wordCount} 字`} · ${charCount} 字符`}
              </span>
            </div>
          )}
        </div>
      </div>

      {searchPanel.open && (
        <SearchPanel
          key={searchPanel.seq}
          viewRef={editorViewRef}
          previewRef={mode === "read" && kind === "text" ? plainViewRef : mdRef}
          isRead={mode === "read"}
          content={content}
          isJsonDoc={isJsonDoc}
          hugeSingleLine={!!active?.hugeSingleLine}
          jsonSearch={jsonSearch}
          initialQuery={searchPanel.query}
          initialFocus={searchPanel.replace ? "replace" : "find"}
          onToast={showToast}
          onClose={() => setSearchPanel((p) => ({ ...p, open: false }))}
        />
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          header={
            menu.header === "contentWidth" ? (
              <ContentWidthPicker
                value={contentWidth ?? "normal"}
                onChange={(v) => setContentWidth(v)}
              />
            ) : undefined
          }
          items={menu.items ?? []}
          onClose={() => setMenu(null)}
        />
      )}

      {showQuickSwitcher && (
        <QuickSwitcher
          recentFiles={settings.recentFiles ?? []}
          workspaceTree={root}
          pathOnly={quickSwitcherPathOnly}
          onOpen={(path) => {
            setShowQuickSwitcher(false);
            void openAny(path);
          }}
          onClose={() => setShowQuickSwitcher(false)}
        />
      )}

      {showGoToLine && (
        <GoToLine
          totalLines={totalLines}
          onJump={(n) => jumpToLine(n)}
          onClose={() => setShowGoToLine(false)}
        />
      )}

      {toast && <div className="toast">{toast}</div>}

      {dialog?.kind === "confirm" && (
        <ConfirmDialog
          message={dialog.message}
          danger={dialog.danger}
          confirmText={dialog.confirmText}
          onConfirm={() => {
            dialog.resolve(true);
            setDialog(null);
          }}
          onClose={() => {
            dialog.resolve(false);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "prompt" && (
        <PromptDialog
          message={dialog.message}
          defaultValue={dialog.defaultValue}
          placeholder={dialog.placeholder}
          onConfirm={(v) => {
            dialog.resolve(v);
            setDialog(null);
          }}
          onClose={() => {
            dialog.resolve(null);
            setDialog(null);
          }}
        />
      )}

      {showSettings && (
        <SettingsView
          settings={settings}
          onChange={updateSettings}
          onClose={() => setShowSettings(false)}
          onOpenRecent={async (path) => {
            setShowSettings(false);
            await openRecent(path);
          }}
        />
      )}
    </div>
  );
}

function WelcomeScreen({
  onNewFile,
  onOpenFile,
  onOpenDir,
  recentFiles = [],
  onOpenRecent,
}: {
  onNewFile: () => void;
  onOpenFile: () => void;
  onOpenDir: () => void;
  recentFiles?: string[];
  onOpenRecent: (path: string) => void;
}) {
  const recent = recentFiles.slice(0, 8);
  return (
    <div className="welcome" data-tauri-drag-region>
      <svg className="welcome-wing" viewBox="0 0 120 64" aria-hidden="true">
        <path d="M6 46 Q 34 8, 60 40 Q 86 8, 114 46" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="welcome-logo">Sparrow</div>
      <div className="welcome-tag">轻巧的纯文本编辑器，支持 Markdown</div>
      <div className="welcome-actions">
        <button className="welcome-btn primary" onClick={onNewFile}>
          <Icon name="plus" size={15} />
          <span>新建文件</span>
          <kbd>{mod()}T</kbd>
        </button>
        <button className="welcome-btn secondary" onClick={onOpenFile}>
          <Icon name="file" size={15} />
          <span>打开文件</span>
          <kbd>{mod()}O</kbd>
        </button>
        <button className="welcome-btn ghost" onClick={onOpenDir}>
          <Icon name="folder" size={15} />
          <span>打开文件夹</span>
          <kbd>{modShift()}O</kbd>
        </button>
      </div>
      {recent.length > 0 && (
        <div className="welcome-recent">
          <div className="welcome-recent-title">最近打开</div>
          <div className="welcome-recent-list">
            {recent.map((p) => (
              <button
                key={p}
                className="welcome-recent-item"
                title={p}
                onClick={() => onOpenRecent(p)}
              >
                <Icon name={ext(p) ? "file" : "folder"} size={13} />
                <span className="welcome-recent-name">{basename(p)}</span>
                <span className="welcome-recent-path">{p}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="welcome-hint">也可拖拽任意文本文件或文件夹到窗口</div>
    </div>
  );
}
