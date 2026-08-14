import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import Icon from "./Icon";

/**
 * Windows 自绘窗口控制按钮（最小化 / 最大化-还原 / 关闭）。
 * 仅在 platform-windows 下由 App 标题栏渲染；Mac 走系统红绿灯。
 */
export default function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const win = getCurrentWindow();

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const sync = () => {
      win
        .isMaximized()
        .then(setMaximized)
        .catch(() => {});
    };
    sync();
    win
      .onResized(sync)
      .then((u) => {
        unlisten = u;
      })
      .catch(() => {});
    return () => unlisten?.();
  }, [win]);

  return (
    <div className="win-controls">
      <button
        className="win-btn"
        title="最小化"
        aria-label="最小化"
        onClick={() => void win.minimize()}
      >
        <Icon name="winMinimize" size={14} />
      </button>
      <button
        className="win-btn"
        title={maximized ? "向下还原" : "最大化"}
        aria-label={maximized ? "向下还原" : "最大化"}
        onClick={() => void win.toggleMaximize()}
      >
        <Icon name={maximized ? "winRestore" : "winMaximize"} size={14} />
      </button>
      <button className="win-btn close" title="关闭" aria-label="关闭" onClick={() => void win.close()}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
