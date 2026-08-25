import { useEffect, useRef, type ReactNode } from "react";

export interface MenuItem {
  label: string;
  kbd?: string;
  danger?: boolean;
  separator?: boolean;
  onClick: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: MenuItem[];
  header?: ReactNode;
  onClose: () => void;
}

export default function ContextMenu({ x, y, items, header, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.right > vw) el.style.left = `${x - rect.width}px`;
    if (rect.bottom > vh) el.style.top = `${y - rect.height}px`;
  }, [x, y]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const el = ref.current;
      if (el && !el.contains(e.target as Node)) onClose();
    };
    const keyClose = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", keyClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", keyClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return (
    <div className="context-menu" ref={ref} style={{ left: x, top: y }}>
      {header && <div className="context-menu-header">{header}</div>}
      {items.map((item, i) =>
        item.separator ? (
          <div className="menu-sep" key={i} />
        ) : (
          <button
            key={i}
            className={`menu-item${item.danger ? " danger" : ""}`}
            onClick={() => {
              item.onClick();
              onClose();
            }}
          >
            <span>{item.label}</span>
            {item.kbd && <span className="menu-kbd">{item.kbd}</span>}
          </button>
        )
      )}
    </div>
  );
}
