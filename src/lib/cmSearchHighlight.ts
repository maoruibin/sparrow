import { ViewPlugin, Decoration, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { RangeSetBuilder } from "@codemirror/state";
import { getSearchQuery } from "@codemirror/search";

/**
 * 自绘查找面板的命中高亮。
 *
 * 背景：CodeMirror 内置的命中高亮（@codemirror/search 的 searchHighlighter）只在
 * 它自家搜索面板打开时才绘制（源码第一行就是 `if (!panel) return Decoration.none`）。
 * 麻雀用 App 层自绘面板、从不打开 CM 面板，导致编辑模式查找永远只有"当前一处"
 * 被选中、其余命中无高亮。这里复刻内置实现的可视区逻辑、去掉 panel 前置条件。
 *
 * 性能：只遍历 view.visibleRanges（视口内），超大文件 / 压缩单行都安全——
 * 超长行在视口外的那部分本就被 CM 的 line-gap 虚拟化排除出 visibleRanges。
 */

const matchMark = Decoration.mark({ class: "cm-searchMatch" });
const selectedMatchMark = Decoration.mark({ class: "cm-searchMatch cm-searchMatch-selected" });

const REGEXP_HIGHLIGHT_MARGIN = 250;

function queryKey(q: ReturnType<typeof getSearchQuery>): string {
  // replace 文本不影响高亮，不进 key
  return `${q.search}\u0000${q.caseSensitive}\u0000${q.regexp}\u0000${q.wholeWord}`;
}

export const searchMatchHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet = Decoration.none;
    lastKey = "";

    constructor(view: EditorView) {
      this.decorations = this.highlight(view);
    }

    update(update: ViewUpdate) {
      const key = queryKey(getSearchQuery(update.state));
      if (key !== this.lastKey || update.docChanged || update.selectionSet || update.viewportChanged) {
        this.lastKey = key;
        this.decorations = this.highlight(update.view);
      }
    }

    highlight(view: EditorView): DecorationSet {
      const query = getSearchQuery(view.state);
      if (!query.valid) return Decoration.none;
      const builder = new RangeSetBuilder<Decoration>();
      for (let i = 0, ranges = view.visibleRanges, l = ranges.length; i < l; i++) {
        let { from, to } = ranges[i];
        // 与内置实现一致：合并靠近的视口区间，留出边距防止边缘命中漏画
        while (i < l - 1 && to > ranges[i + 1].from - 2 * REGEXP_HIGHLIGHT_MARGIN) to = ranges[++i].to;
        const cursor = query.getCursor(view.state, from, to);
        for (let r = cursor.next(); !r.done; r = cursor.next()) {
          const m = r.value;
          if (m.to > m.from) {
            const selected = view.state.selection.ranges.some(
              (sel) => sel.from === m.from && sel.to === m.to
            );
            builder.add(m.from, m.to, selected ? selectedMatchMark : matchMark);
          }
        }
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations }
);
