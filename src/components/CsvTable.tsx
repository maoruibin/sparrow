import { useMemo, useState } from "react";

/** 表格最大渲染行数：超出只渲染前 N 行（复制仍然作用于全部行） */
const MAX_RENDER_ROWS = 5000;

interface Props {
  rows: string[][];
  onCopy: (rows: string[][], selectedCount: number | null) => void;
}

/** CSV 表格视图：首行为表头；点击/⌘点/⇧点选行；复制为 TSV 可直接粘进 Excel/WPS/飞书 */
export default function CsvTable({ rows, onCopy }: Props) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);

  const colCount = useMemo(() => rows.reduce((m, r) => Math.max(m, r.length), 0), [rows]);
  const [header, ...body] = rows;
  const rendered = body.slice(0, MAX_RENDER_ROWS);
  const truncated = body.length - rendered.length;

  const toggleRow = (i: number, e: React.MouseEvent) => {
    setSelected((prev) => {
      const next = new Set(e.metaKey || e.ctrlKey ? prev : new Set<number>());
      if (e.shiftKey && anchor !== null) {
        const [a, b] = anchor <= i ? [anchor, i] : [i, anchor];
        for (let k = a; k <= b; k++) next.add(k);
      } else if (next.has(i)) {
        next.delete(i);
      } else {
        next.add(i);
      }
      return next;
    });
    if (!(e.metaKey || e.ctrlKey)) setAnchor(i);
  };

  const copySelected = () => {
    if (selected.size === 0) return;
    const picked = [header, ...[...selected].sort((a, b) => a - b).map((i) => body[i])];
    onCopy(picked, selected.size);
  };
  const copyAll = () => onCopy(rows, null);

  return (
    <div className="csv-view">
      <div className="csv-toolbar">
        <span className="csv-info">
          {body.length} 行 · {colCount} 列
          {selected.size > 0 ? ` · 已选 ${selected.size} 行` : ""}
          {truncated > 0 ? ` · 仅渲染前 ${MAX_RENDER_ROWS} 行（复制不受限）` : ""}
        </span>
        <button className="csv-copy-btn" onClick={copySelected} disabled={selected.size === 0}>
          复制选中{selected.size > 0 ? `（${selected.size}）` : ""}
        </button>
        <button className="csv-copy-btn" onClick={copyAll}>
          复制全部
        </button>
      </div>
      <div className="csv-scroll">
        <table className="csv-table">
          <thead>
            <tr>
              <th className="csv-rowno"></th>
              {Array.from({ length: colCount }, (_, c) => (
                <th key={c}>{header?.[c] ?? ""}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rendered.map((r, i) => (
              <tr
                key={i}
                className={selected.has(i) ? "selected" : ""}
                onClick={(e) => toggleRow(i, e)}
              >
                <td className="csv-rowno">{i + 1}</td>
                {Array.from({ length: colCount }, (_, c) => (
                  <td key={c}>{r[c] ?? ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
