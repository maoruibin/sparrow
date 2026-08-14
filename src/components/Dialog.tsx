import { useEffect, useState } from "react";

/* 自定义模态，替代浏览器原生 prompt()/confirm()。
   复用 App.css 的 .modal-mask / .modal 样式，视觉与设置弹窗统一。 */

interface ConfirmProps {
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  message,
  confirmText = "确定",
  cancelText = "取消",
  danger,
  onConfirm,
  onClose,
}: ConfirmProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal dialog-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">{message}</div>
        <div className="modal-footer" style={{ gap: 8 }}>
          <button className="toolbar-btn" onClick={onClose}>
            {cancelText}
          </button>
          <button
            className={`toolbar-btn${danger ? " danger" : " active"}`}
            onClick={onConfirm}
            autoFocus
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

interface PromptProps {
  message: string;
  defaultValue?: string;
  placeholder?: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

export function PromptDialog({
  message,
  defaultValue = "",
  placeholder,
  onConfirm,
  onClose,
}: PromptProps) {
  const [value, setValue] = useState(defaultValue);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = () => onConfirm(value.trim());

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal dialog-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">{message}</div>
        <input
          className="prompt-input"
          autoFocus
          value={value}
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
        <div className="modal-footer" style={{ gap: 8 }}>
          <button className="toolbar-btn" onClick={onClose}>
            取消
          </button>
          <button className="toolbar-btn active" onClick={submit}>
            确定
          </button>
        </div>
      </div>
    </div>
  );
}
