import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "./Icon";
import { basename } from "../lib/platform";
import { api } from "../lib/tauri";
import type { ContentHit, FileEntry, PathResolution } from "../types";

interface Props {
  recentFiles: string[];
  /** 当前工作区文件树（内存评分搜索 + 相对路径基准） */
  workspaceTree: FileEntry | null;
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

/** 子序列模糊匹配：q 的字符按顺序出现即可（dft → draft.md） */
function isSubseq(q: string, s: string): boolean {
  if (!q) return false;
  let i = 0;
  for (const ch of s) {
    if (ch === q[i]) i++;
    if (i === q.length) return true;
  }
  return false;
}

/** 相关性评分（越大越靠前）：文件名全等 > 前缀 > 包含（越靠前越好）> 路径包含 > 模糊子序列。
 *  q 需已小写；返回 0 表示不匹配。 */
export function scorePath(path: string, q: string): number {
  const name = basename(path).toLowerCase();
  if (name === q) return 100;
  if (name.startsWith(q)) return 80;
  const at = name.indexOf(q);
  if (at > 0) return 60 - Math.min(at, 19);
  if (path.toLowerCase().includes(q)) return 40;
  if (isSubseq(q, name)) return 20;
  return 0;
}

/** 在内存工作区树里按评分搜索；同分浅层优先，再按字母序。上限 8 条。 */
function searchTree(tree: FileEntry | null, q: string): string[] {
  if (!tree || !q) return [];
  const hits: { path: string; score: number; depth: number }[] = [];
  const walk = (node: FileEntry, depth: number) => {
    const s = scorePath(node.path, q);
    if (s > 0) hits.push({ path: node.path, score: s, depth });
    for (const c of node.children ?? []) walk(c, depth + 1);
  };
  walk(tree, 0);
  hits.sort((a, b) => b.score - a.score || a.depth - b.depth || a.path.localeCompare(b.path));
  return hits.slice(0, 8).map((h) => h.path);
}

type Row =
  | { type: "header"; label: string }
  | { type: "path"; input: string; resolution: PathResolution }
  | { type: "file"; path: string }
  | { type: "content"; hit: ContentHit };

export default function QuickSwitcher({ recentFiles, workspaceTree, pathOnly = false, onOpen, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [resolution, setResolution] = useState<PathResolution | null>(null);
  const [remote, setRemote] = useState<{ spotlight: string[]; content: string[]; workspaceContent: ContentHit[] }>({
    spotlight: [],
    content: [],
    workspaceContent: [],
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const workspaceDir = workspaceTree?.path ?? null;

  // 最近文件：空查询按原顺序（即最近顺序）；有查询走评分排序
  const recentMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recentFiles;
    return recentFiles
      .map((p) => ({ p, s: scorePath(p, q) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.p);
  }, [query, recentFiles]);

  // 工作区：内存树即时匹配（无需防抖），>=2 字符起搜
  const workspaceMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return searchTree(workspaceTree, q);
  }, [query, workspaceTree]);

  // 输入变化 → 防抖后并行查：路径解析（路径模式任意输入 / 面板模式 / ~ ./ 开头）
  // 或 搜索（Spotlight 文件名/全文 + 工作区内容 grep）
  useEffect(() => {
    const q = query.trim();
    let cancelled = false;
    setResolution(null);
    setRemote({ spotlight: [], content: [], workspaceContent: [] });
    if (!q || q.length < 2) return;
    const timer = setTimeout(async () => {
      if (pathOnly || looksLikePathInput(q)) {
        const r = await api.resolvePath(q, workspaceDir ?? undefined).catch(() => null);
        if (!cancelled) setResolution(r);
        return;
      }
      const [spotlight, content, workspaceContent] = await Promise.all([
        api.searchSpotlight(q),
        api.searchSpotlightContent(q),
        workspaceDir ? api.searchWorkspaceContent(workspaceDir, q) : Promise.resolve([] as ContentHit[]),
      ]);
      if (!cancelled) setRemote({ spotlight, content, workspaceContent });
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, workspaceDir, pathOnly]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const seen = new Set<string>();
    const q = query.trim().toLowerCase();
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
    addSection("最近", recentMatches);
    addSection("工作区", workspaceMatches);
    // 工作区内容命中：本地 grep，比 Spotlight 更可靠；文件名节已出现过的文件跳过
    const contentFresh = remote.workspaceContent
      .filter((h) => !seen.has(h.path))
      .sort(
        (a, b) =>
          scorePath(b.path, q) - scorePath(a.path, q) || a.path.localeCompare(b.path)
      );
    if (contentFresh.length > 0) {
      out.push({ type: "header", label: "工作区内容" });
      for (const h of contentFresh) {
        seen.add(h.path);
        out.push({ type: "content", hit: h });
      }
    }
    addSection("Spotlight", remote.spotlight);
    addSection("Spotlight 内容", remote.content);
    return out;
  }, [resolution, recentMatches, workspaceMatches, remote, pathOnly, query]);

  // 可选中项（header 不参与键盘导航）
  const items = rows.filter(
    (r): r is Extract<Row, { type: "path" | "file" | "content" }> => r.type !== "header"
  );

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
    onOpen(item.type === "path" ? item.resolution.path : item.type === "content" ? item.hit.path : item.path);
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
            placeholder={pathOnly ? "输入文件或文件夹路径（支持 ~ 与相对路径）" : "搜索文件名或内容，或输入 / ~/ 开头的路径"}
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
            if (row.type === "content") {
              // 内容命中行：文件名 + "行号 · 命中片段"
              const index = items.indexOf(row);
              return (
                <button
                  key={`${row.hit.path}:${row.hit.lineNo}`}
                  className={`quick-switcher-item${index === selected ? " active" : ""}`}
                  data-index={index}
                  onClick={() => choose(index)}
                  onMouseEnter={() => setSelected(index)}
                >
                  <Icon name="file" size={14} />
                  <span className="quick-switcher-name">{basename(row.hit.path)}</span>
                  <span className="quick-switcher-path">
                    L{row.hit.lineNo} · {row.hit.snippet}
                  </span>
                </button>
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
