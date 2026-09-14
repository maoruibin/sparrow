import { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";

interface Props {
  path: string;
}

/** 图片只读展示：点击在「适应窗口 / 原始大小」间切换，底部显示像素尺寸 */
export default function ImageView({ path }: Props) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <div className={`image-view${zoomed ? " zoomed" : ""}`}>
      <div className="image-stage">
        {failed ? (
          <div className="image-error">图片无法解码（可能是 HEIC 等系统未支持的编码）</div>
        ) : (
          <img
            src={convertFileSrc(path)}
            alt={path}
            draggable={false}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setFailed(true)}
            onClick={() => setZoomed((z) => !z)}
            title={zoomed ? "点击适应窗口" : "点击查看原始大小"}
          />
        )}
      </div>
      <div className="image-info">
        {size ? `${size.w} × ${size.h} px · ` : ""}
        {zoomed ? "原始大小" : "适应窗口"}
      </div>
    </div>
  );
}
