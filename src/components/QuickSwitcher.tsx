import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "./Icon";
import { basename } from "../lib/platform";

interface Props {
  recentFiles: string[];
  onOpen: (path: string) => void;
  onClose: () => void;
}

function looksLikeFile(path: string): boolean {
  return /\.([^.]+)$/.test(path);
}

export default function QuickSwitcher({ recentFiles, onOpen, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recentFiles;
    return recentFiles.filter((path) => path.toLowerCase().includes(q));
  }, [query, recentFiles]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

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
    const path = filtered[index];
    if (path) onOpen(path);
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, Math.max(filtered.length - 1, 0)));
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
            placeholder="搜索最近打开的文件或文件夹"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
          />
        </div>
        <div className="quick-switcher-list" ref={listRef}>
          {filtered.length === 0 && <div className="quick-switcher-empty">暂无最近文件</div>}
          {filtered.map((path, index) => (
            <button
              key={path}
              className={`quick-switcher-item${index === selected ? " active" : ""}`}
              data-index={index}
              onClick={() => choose(index)}
              onMouseEnter={() => setSelected(index)}
            >
              <Icon name={looksLikeFile(path) ? "file" : "folder"} size={14} />
              <span className="quick-switcher-name">{basename(path)}</span>
              <span className="quick-switcher-path">{path}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
