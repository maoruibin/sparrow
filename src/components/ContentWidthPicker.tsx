import Icon from "./Icon";

type ContentWidth = "compact" | "normal" | "wide";

interface Props {
  value: ContentWidth;
  onChange: (value: ContentWidth) => void;
}

const OPTIONS: Array<{ value: ContentWidth; label: string; icon: "compact" | "normal" | "wide" }> = [
  { value: "compact", label: "紧凑", icon: "compact" },
  { value: "normal", label: "正常", icon: "normal" },
  { value: "wide", label: "宽屏", icon: "wide" },
];

export default function ContentWidthPicker({ value, onChange }: Props) {
  return (
    <div className="content-width-picker" role="radiogroup" aria-label="内容宽度">
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          className={`content-width-option${value === option.value ? " active" : ""}`}
          role="radio"
          aria-checked={value === option.value}
          title={option.label}
          onClick={() => onChange(option.value)}
        >
          <Icon name={option.icon} size={16} />
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
