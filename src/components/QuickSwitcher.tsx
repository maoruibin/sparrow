import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "./Icon";
import { basename } from "../lib/platform";
import { api } from "../lib/tauri";
import type { PathResolution } from "../types";

interface Props {
  recentFiles: string[];
  /** 当前侧栏工作区目录（相对路径基准 + 工作区搜索范围） */
  workspaceDir: string | null;
  /** 路径模式（菜单「按路径打开」/ Cmd+L）：任意输入都按路径解析，隐藏搜索结果节 */
  pathOnly?: boolean;
  onOpen: (path: string) => void;
  onClose: () => void;
}

const IMAGE_EXTS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tiff", "avif", "heic", "ico",
]);

function ext(path: string): string {
  const m = path.match(/\.([^.]+)$/);
  return m ? m[1].toLowerCase() : "";
}

function isImageFile(path: string): boolean {
  return IMAGE_EXTS.has(ext(path));
}

function looksLikePathInput(q: string): boolean {
  return q.startsWith("/") || q.startsWith("~") || q.startsWith("./");
}

type Row =
  | { type: "header"; label: string }
  | { type: "path"; input: string; resolution: PathResolution }
  | { type: "file"; path: string };

export default function QuickSwitcher({ recentFiles, workspaceDir, pathOnly = false, onOpen, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [resolution, setResolution] = useState<PathResolution | null>(null);
  const [remote, setRemote] = useState<{ workspace: string[]; spotlight: string[] }>({
    workspace: [],
    spotlight: [],
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filteredRecent = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recentFiles;
    return recentFiles.filter((path) => path.toLowerCase().includes(q));
  }, [query, recentFiles]);

  // 输入变化 → 防抖后并行查：路径解析（路径模式任意输入 / 面板模式 / ~ ./ 开头）
  // 或 文件名搜索（工作区 + Spotlight）
  useEffect(() => {
    const q = query.trim();
    let cancelled = false;
    setResolution(null);
    setRemote({ workspace: [], spotlight: [] });
    if (!q || q.length < 2) return;
    const timer = setTimeout(async () => {
      if (pathOnly || looksLikePathInput(q)) {
        const r = await api.resolvePath(q, workspaceDir ?? undefined).catch(() => null);
        if (!cancelled) setResolution(r);
        return;
      }
      const [workspace, spotlight] = await Promise.all([
        workspaceDir ? api.searchWorkspaceFiles(workspaceDir, q) : Promise.resolve([]),
        api.searchSpotlight(q),
      ]);
      if (!cancelled) setRemote({ workspace, spotlight });
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, workspaceDir, pathOnly]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const seen = new Set<string>();
    if (resolution) {
      out.push({ type: "path", input: query.trim(), resolution });
      seen.add(resolution.path);
    }
    if (pathOnly) return out;
    const addSection = (label: string, paths: string[]) => {
      const fresh = paths.filter((p) => !seen.has(p));
      if (fresh.length === 0) return;
      out.push({ type: "header", label });
      for (const p of fresh) {
        seen.add(p);
        out.push({ type: "file", path: p });
      }
    };
    addSection("最近", filteredRecent);
    addSection("工作区", remote.workspace);
    addSection("Spotlight", remote.spotlight);
    return out;
  }, [resolution, filteredRecent, remote, pathOnly]);

  // 可选中项（header 不参与键盘导航）
  const items = rows.filter((r): r is Extract<Row, { type: "path" | "file" }> => r.type !== "header");

  useEffect(() => {
    setSelected(0);
  }, [query, resolution, remote]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const item = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    item?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const choose = (index: number) => {
    const item = items[index];
    if (!item) return;
    if (item.type === "path" && !item.resolution.exists) return; // 路径不存在不可选
    onOpen(item.type === "path" ? item.resolution.path : item.path);
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, Math.max(items.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(selected);
    }
  };

  return (
    <div className="quick-switcher-mask" onClick={onClose}>
      <div className="quick-switcher" onClick={(e) => e.stopPropagation()}>
        <div className="quick-switcher-input">
          <Icon name="search" size={15} />
          <input
            ref={inputRef}
            value={query}
            placeholder={pathOnly ? "输入文件或文件夹路径（支持 ~ 与相对路径）" : "搜索文件名，或输入 / ~/ 开头的路径"}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
          />
        </div>
        <div className="quick-switcher-list" ref={listRef}>
          {rows.length === 0 && (
            <div className="quick-switcher-empty">
              {pathOnly ? "输入路径后回车打开；文件夹与任意类型文件均支持" : "无匹配结果；粘贴路径可直接打开"}
            </div>
          )}
          {rows.map((row, i) => {
            if (row.type === "header") {
              return (
                <div key={`h-${i}`} className="quick-switcher-section">
                  {row.label}
                </div>
              );
            }
            const isPathRow = row.type === "path";
            const path = isPathRow ? row.resolution.path : row.path;
            const isDir = isPathRow && row.resolution.isDir;
            const missing = isPathRow && !row.resolution.exists;
            const index = items.indexOf(row);
            const icon = isDir || (!isPathRow && !/\.[^.]+$/.test(path))
              ? "folder"
              : isImageFile(path)
                ? "image"
                : "file";
            return (
              <button
                key={path}
                className={`quick-switcher-item${index === selected ? " active" : ""}${missing ? " missing" : ""}`}
                data-index={index}
                onClick={() => choose(index)}
                onMouseEnter={() => setSelected(index)}
              >
                <Icon name={icon} size={14} />
                <span className="quick-switcher-name">
                  {isPathRow && !row.resolution.exists ? row.input : basename(path)}
                </span>
                <span className="quick-switcher-path">
                  {isPathRow && !row.resolution.exists ? `${path}（不存在）` : path}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
