import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";

interface Props {
  totalLines: number;
  onJump: (line: number) => void;
  onClose: () => void;
}

/** 跳转到指定行：Cmd/Ctrl+L 打开，输入行号回车定位，Esc 关闭。 */
export default function GoToLine({ totalLines, onJump, onClose }: Props) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const jump = () => {
    const n = Number.parseInt(value.trim(), 10);
    if (!Number.isFinite(n) || n < 1) return;
    onJump(Math.min(n, totalLines));
    onClose();
  };

  return (
    <div className="goto-line-mask" onClick={onClose}>
      <div className="goto-line" onClick={(e) => e.stopPropagation()}>
        <Icon name="log" size={15} />
        <input
          ref={inputRef}
          value={value}
          inputMode="numeric"
          placeholder="跳转到行"
          onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              jump();
            }
          }}
        />
        <span className="goto-line-count">/ {totalLines}</span>
      </div>
    </div>
  );
}
