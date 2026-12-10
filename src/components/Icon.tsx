/**
 * 麻雀 Sparrow 统一线性图标。
 * 规范：viewBox 0 0 16 16、stroke-width 1.3、圆角端点、无填充。
 * 业务代码只按语义取用，样式统一走 currentColor。
 */
type IconName =
  | "folder"
  | "file"
  | "chevronRight"
  | "refresh"
  | "book"
  | "sun"
  | "moon"
  | "monitor"
  | "plus"
  | "panel"
  | "pencil"
  | "eye"
  | "split"
  | "more"
  | "close"
  | "search"
  | "image"
  | "arrowLeft"
  | "winMinimize"
  | "winMaximize"
  | "winRestore"
  | "log"
  | "compact"
  | "normal"
  | "wide"
  | "format"
  | "arrowUp"
  | "arrowDown";

const PATHS: Record<IconName, string[]> = {
  folder: [
    "M2.5 5h3.6l1.3 1.4h6.1v5.6a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1z",
    "M2.5 5V4a1 1 0 0 1 1-1h3.5l1.3 1.4",
  ],
  file: ["M4 2.5h5l3 3v8H4z", "M9 2.5v3h3"],
  chevronRight: ["M6.5 3.5 10.5 8 6.5 12.5"],
  refresh: [
    "M14 8a6 6 0 1 1-6-6c1.68 0 3.29 0.67 4.5 1.83L14 5.33",
    "M14 2v3.33h-3.33",
  ],
  book: [
    "M2.5 3.8h3.9a1.9 1.9 0 0 1 1.9 1.9v6.7a1.6 1.6 0 0 0-1.6-1.6H2.5z",
    "M13.5 3.8H9.6a1.9 1.9 0 0 0-1.9 1.9v6.7a1.6 1.6 0 0 1 1.6-1.6h4.2z",
  ],
  sun: [
    "M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5",
    "M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1",
    "M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1",
  ],
  moon: ["M8 2a4 4 0 0 0 6 6 6 6 0 1 1-6-6Z"],
  monitor: ["M1.8 2.8h12.4a1 1 0 0 1 1 1v7.6a1 1 0 0 1-1 1H1.8a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1z", "M5.8 14.6h4.4M8 14.6v-3.2"],
  plus: ["M8 3.5v9M3.5 8h9"],
  panel: ["M2.5 2.8h11a1 1 0 0 1 1 1v8.4a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1z", "M6 2.8v10.4"],
  pencil: ["M3 10.5 10 3.5l2.5 2.5L5.5 13z", "M3 10.5 2 14l3.5-1", "M9 4.5l2.5 2.5"],
  eye: ["M1.5 8s2.2-4 6.5-4 6.5 4 6.5 4-2.2 4-6.5 4S1.5 8 1.5 8Z", "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"],
  split: [
    "M2.5 2.8h11a1 1 0 0 1 1 1v8.4a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1z",
    "M8 2.8v10.4",
  ],
  more: ["M3.5 8h.01M8 8h.01M12.5 8h.01"],
  close: ["M4 4l8 8M12 4l-8 8"],
  search: ["M7 11.5A4.5 4.5 0 1 0 7 2.5a4.5 4.5 0 0 0 0 9z", "M10.5 10.5 14 14"],
  image: [
    "M2.5 2.8h11a1 1 0 0 1 1 1v8.4a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1z",
    "M2.5 11.5 6 8l2 2 1.5-1.5 4 4",
  ],
  arrowLeft: ["M12.5 3.5 6.5 8l6 4.5"],
  winMinimize: ["M3.5 8h9"],
  winMaximize: ["M3.5 3.5h9v9h-9z"],
  winRestore: ["M3 10.8V4.3a1.3 1.3 0 0 1 1.3-1.3h6.5", "M5.5 5.5h7v7h-7z"],
  log: ["M4 2.5h5l3 3v8H4z", "M9 2.5v3h3", "M6 8h4M6 10h4M6 12h2.5"],
  compact: ["M2.5 3.5h11v9h-11z", "M6 5.5h4v5H6z"],
  normal: ["M2.5 3.5h11v9h-11z", "M4.5 5.5h7v5h-7z"],
  wide: ["M2.5 3.5h11v9h-11z", "M3.5 5.5h9v5h-9z"],
  format: [
    "M6.2 2.8c-1.4 0-2 .8-2 1.9v1.4c0 .8-.6 1.5-1.7 1.5v.8c1.1 0 1.7.7 1.7 1.5v1.4c0 1.1.6 1.9 2 1.9",
    "M9.8 2.8c1.4 0 2 .8 2 1.9v1.4c0 .8.6 1.5 1.7 1.5v.8c-1.1 0-1.7.7-1.7 1.5v1.4c0 1.1-.6 1.9-2 1.9",
  ],
  arrowUp: ["M8 12.8V3.6", "M4.2 7.4 8 3.6l3.8 3.8"],
  arrowDown: ["M8 3.2v9.2", "M4.2 8.6 8 12.4l3.8-3.8"],
};

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

export default function Icon({ name, size = 16, className }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
