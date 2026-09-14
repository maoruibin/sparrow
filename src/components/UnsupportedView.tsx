import Icon from "./Icon";

interface Props {
  path: string;
  onReveal: (path: string) => void;
}

/** 二进制文件（压缩包 / PDF / Office 等）占位页：说明 + 「在文件夹中显示」入口 */
export default function UnsupportedView({ path, onReveal }: Props) {
  const name = path.match(/[^/\\]+$/)?.[0] ?? path;
  return (
    <div className="unsupported-view">
      <Icon name="file" size={40} />
      <div className="uv-name">{name}</div>
      <div className="uv-text">Sparrow 暂不支持预览这种文件（压缩包、PDF、Office 文档等二进制格式）</div>
      <button className="uv-btn" onClick={() => onReveal(path)}>
        在文件夹中显示
      </button>
    </div>
  );
}
