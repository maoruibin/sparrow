import { useRef, useState } from "react";
import type { FileEntry } from "../types";
import { api } from "../lib/tauri";
import { isMac } from "../lib/platform";
import ContextMenu from "./ContextMenu";
import Icon from "./Icon";

interface SidebarProps {
  root: FileEntry | null;
  currentPath: string | null;
  onOpenFile: (path: string) => void;
  onOpenDir: () => void;
  onRefresh: () => void;
  onTreeChanged: () => void;
  onReveal: (path: string) => void;
  askConfirm: (
    message: string,
    opts?: { danger?: boolean; confirmText?: string }
  ) => Promise<boolean>;
  askPrompt: (
    message: string,
    opts?: { defaultValue?: string; placeholder?: string }
  ) => Promise<string | null>;
  onToast: (msg: string) => void;
}

interface MenuState {
  x: number;
  y: number;
  entry: FileEntry;
}

/** 侧边栏：文件夹浏览树（点文件 → 开 Tab；右键 → 文件操作） */
export default function Sidebar({
  root,
  currentPath,
  onOpenFile,
  onOpenDir,
  onRefresh,
  onTreeChanged,
  onReveal,
  askConfirm,
  askPrompt,
  onToast,
}: SidebarProps) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);
  const [width, setWidth] = useState(250);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    resizeRef.current = { startX: e.clientX, startWidth: width };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.classList.add("sidebar-resizing");
  };

  const moveResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    const next = resizeRef.current.startWidth + e.clientX - resizeRef.current.startX;
    const max = Math.max(180, window.innerWidth - 320);
    setWidth(Math.max(180, Math.min(max, next)));
  };

  const endResize = () => {
    resizeRef.current = null;
    document.body.classList.remove("sidebar-resizing");
  };

  const copyPath = (entry: FileEntry) => {
    navigator.clipboard.writeText(entry.path);
    onToast("已复制路径");
  };

  const handleRename = async (entry: FileEntry, newName: string) => {
    const name = newName.trim();
    if (!name || name === entry.name) return;
    try {
      await api.renamePath(entry.path, name);
      onTreeChanged();
    } catch (e) {
      console.error("rename failed", e);
    }
  };

  const handleNewFile = async (parentPath: string, name: string) => {
    try {
      const p = await api.createTextFile(parentPath, name);
      onTreeChanged();
      onOpenFile(p);
    } catch (e) {
      console.error("create file failed", e);
    }
  };

  const handleNewDir = async (parentPath: string, name: string) => {
    try {
      await api.createDirectory(parentPath, name);
      onTreeChanged();
    } catch (e) {
      console.error("create dir failed", e);
    }
  };

  const handleDelete = async (entry: FileEntry) => {
    if (
      !(await askConfirm(`确定删除「${entry.name}」？`, { danger: true, confirmText: "删除" }))
    )
      return;
    try {
      await api.deletePath(entry.path);
      onTreeChanged();
      onToast("已删除");
    } catch (e) {
      console.error("delete failed", e);
    }
  };

  const fileMenu = (entry: FileEntry) => [
    { label: "打开", onClick: () => onOpenFile(entry.path) },
    { label: isMac ? "在 Finder 中显示" : "在资源管理器中显示", onClick: () => onReveal(entry.path) },
    { label: "复制路径", onClick: () => copyPath(entry) },
    { label: "重命名", onClick: () => setRenaming({ path: entry.path, name: entry.name }) },
    { label: "separator", separator: true, onClick: () => {} },
    { label: "删除", danger: true, onClick: () => handleDelete(entry) },
  ];

  const dirMenu = (entry: FileEntry) => [
    { label: "新建文件", onClick: async () => {
        const name = await askPrompt("新文件名：", { defaultValue: "未命名" });
        if (name) handleNewFile(entry.path, name);
      } },
    { label: "新建文件夹", onClick: async () => {
        const name = await askPrompt("新文件夹名：", { defaultValue: "新建文件夹" });
        if (name) handleNewDir(entry.path, name);
      } },
    { label: "separator", separator: true, onClick: () => {} },
    { label: isMac ? "在 Finder 中显示" : "在资源管理器中显示", onClick: () => onReveal(entry.path) },
    { label: "复制路径", onClick: () => copyPath(entry) },
    { label: "重命名", onClick: () => setRenaming({ path: entry.path, name: entry.name }) },
    { label: "separator", separator: true, onClick: () => {} },
    { label: "删除", danger: true, onClick: () => handleDelete(entry) },
  ];

  const handleContextMenu = (e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, entry });
  };

  return (
    <div className="sidebar" style={{ width }}>
      <div className="sidebar-header">
        <span className="title">{root ? root.name : "未打开文件夹"}</span>
        <button className="icon-btn" title="打开文件夹" aria-label="打开文件夹" onClick={onOpenDir}>
          <Icon name="folder" size={15} />
        </button>
        <button className="icon-btn" title="刷新" aria-label="刷新" onClick={onRefresh} disabled={!root}>
          <Icon name="refresh" size={15} />
        </button>
      </div>
      <div className="sidebar-tree">
        {root ? (
          <TreeNode
            entry={root}
            depth={0}
            currentPath={currentPath}
            onOpenFile={onOpenFile}
            onContextMenu={handleContextMenu}
            renaming={renaming}
            onRenameEnd={handleRename}
            onRenameCancel={() => setRenaming(null)}
          />
        ) : (
          <div className="tree-empty">点击右上按钮或拖拽文件夹到窗口</div>
        )}
      </div>

      <div
        className="sidebar-resizer"
        title="拖动调整侧边栏宽度"
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={menu.entry.isDir ? dirMenu(menu.entry) : fileMenu(menu.entry)}
        />
      )}
    </div>
  );
}

interface TreeNodeProps {
  entry: FileEntry;
  depth: number;
  currentPath: string | null;
  onOpenFile: (path: string) => void;
  onContextMenu: (e: React.MouseEvent, entry: FileEntry) => void;
  renaming: { path: string; name: string } | null;
  onRenameEnd: (entry: FileEntry, name: string) => void;
  onRenameCancel: () => void;
}

function TreeNode({
  entry,
  depth,
  currentPath,
  onOpenFile,
  onContextMenu,
  renaming,
  onRenameEnd,
  onRenameCancel,
}: TreeNodeProps) {
  const [open, setOpen] = useState(depth === 0);
  const isDir = entry.isDir;
  const isActive = currentPath === entry.path;
  const isRenaming = renaming?.path === entry.path;

  const handleClick = () => {
    if (isDir) setOpen((o) => !o);
    else onOpenFile(entry.path);
  };

  return (
    <div>
      <div
        className={`tree-node${isActive ? " active" : ""}`}
        style={{ paddingLeft: 6 + depth * 12 }}
        onClick={handleClick}
        onContextMenu={(e) => onContextMenu(e, entry)}
        title={entry.path}
      >
        <span className={`arrow${isDir ? "" : " placeholder"}${open ? " open" : ""}`}>
          <Icon name="chevronRight" size={12} />
        </span>
        <span className="icon">
          <Icon name={isDir ? "folder" : "file"} size={14} />
        </span>
        {isRenaming ? (
          <input
            className="name rename-input"
            autoFocus
            defaultValue={entry.name}
            onBlur={(e) => {
              onRenameEnd(entry, e.target.value);
              onRenameCancel();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                onRenameEnd(entry, (e.target as HTMLInputElement).value);
                onRenameCancel();
              } else if (e.key === "Escape") {
                onRenameCancel();
              }
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span className="name">{entry.name}</span>
        )}
      </div>
      {isDir && open && entry.children && (
        <div className="tree-children">
          {entry.children.map((child) => (
            <TreeNode
              key={child.path}
              entry={child}
              depth={depth + 1}
              currentPath={currentPath}
              onOpenFile={onOpenFile}
              onContextMenu={onContextMenu}
              renaming={renaming}
              onRenameEnd={onRenameEnd}
              onRenameCancel={onRenameCancel}
            />
          ))}
        </div>
      )}
    </div>
  );
}
