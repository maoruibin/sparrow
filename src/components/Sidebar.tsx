import { useState } from "react";
import type { FileEntry } from "../types";
import { api } from "../lib/tauri";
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
}

interface MenuState {
  x: number;
  y: number;
  entry: FileEntry;
  parentPath?: string;
}

export default function Sidebar({
  root,
  currentPath,
  onOpenFile,
  onOpenDir,
  onRefresh,
  onTreeChanged,
  onReveal,
}: SidebarProps) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);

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
      await api.createTextFile(parentPath, name);
      onTreeChanged();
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
    if (!confirm(`确定删除「${entry.name}」？`)) return;
    try {
      await api.deletePath(entry.path);
      onTreeChanged();
    } catch (e) {
      console.error("delete failed", e);
    }
  };

  const fileMenu = (entry: FileEntry) => {
    const items = [
      { label: "打开", onClick: () => onOpenFile(entry.path) },
      {
        label: "重命名",
        onClick: () => setRenaming({ path: entry.path, name: entry.name }),
      },
      { label: "在 Finder 中显示", onClick: () => onReveal(entry.path) },
      { label: "separator", separator: true, onClick: () => {} },
      { label: "删除", danger: true, onClick: () => handleDelete(entry) },
    ];
    return items;
  };

  const dirMenu = (entry: FileEntry) => {
    const items: any[] = [
      {
        label: "新建文件",
        onClick: () => {
          const name = prompt("新文件名：", "未命名");
          if (name) handleNewFile(entry.path, name);
        },
      },
      {
        label: "新建文件夹",
        onClick: () => {
          const name = prompt("新文件夹名：", "新建文件夹");
          if (name) handleNewDir(entry.path, name);
        },
      },
      { label: "separator", separator: true, onClick: () => {} },
      { label: "重命名", onClick: () => setRenaming({ path: entry.path, name: entry.name }) },
      { label: "在 Finder 中显示", onClick: () => onReveal(entry.path) },
      { label: "separator", separator: true, onClick: () => {} },
      { label: "删除", danger: true, onClick: () => handleDelete(entry) },
    ];
    return items;
  };

  const handleContextMenu = (e: React.MouseEvent, entry: FileEntry, parentPath?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, entry, parentPath });
  };

  return (
    <div className="sidebar">
      <div className="sidebar-header">
        <span className="title">{root ? root.name : "未打开文件夹"}</span>
        <button
          className="icon-btn"
          title="打开文件夹"
          aria-label="打开文件夹"
          onClick={onOpenDir}
        >
          <Icon name="folder" size={15} />
        </button>
        <button className="icon-btn" title="刷新" aria-label="刷新" onClick={onRefresh}>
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
          <div className="empty-state" style={{ padding: 24 }}>
            <div className="big-icon">
              <Icon name="folder" size={30} />
            </div>
            <div className="tip">
              点击上方按钮或
              <br />
              拖拽文件夹到窗口打开
            </div>
          </div>
        )}
      </div>
      <div className="sidebar-footer">{root ? root.path : "MdLite"}</div>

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
  onContextMenu: (e: React.MouseEvent, entry: FileEntry, parentPath?: string) => void;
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
  const active = currentPath === entry.path;
  const isRenaming = renaming?.path === entry.path;

  const handleClick = () => {
    if (isDir) {
      setOpen((o) => !o);
    } else {
      onOpenFile(entry.path);
    }
  };

  return (
    <div>
      <div
        className={`tree-node${active ? " active" : ""}`}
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
