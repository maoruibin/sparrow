import { useEffect, useRef } from "react";
import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine } from "@codemirror/view";
import { EditorState, Compartment, type Extension } from "@codemirror/state";
import { search } from "@codemirror/search";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { resolveLanguageExtension } from "../lib/editorLanguages";
import { searchMatchHighlighter } from "../lib/cmSearchHighlight";
import { findDeclaration, wordAt } from "../lib/gotoSymbol";

const lightTheme = EditorView.theme({
  "&": { backgroundColor: "#ffffff", color: "#1c1917" },
  ".cm-content": { caretColor: "#d97706" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "rgba(245, 158, 11, 0.2) !important" },
  ".cm-gutters": { backgroundColor: "#fafaf9", color: "#a8a29e", border: "none" },
  ".cm-activeLine": { backgroundColor: "rgba(0,0,0,0.03)" },
  ".cm-activeLineGutter": { backgroundColor: "rgba(0,0,0,0.04)" },
});

/** 折叠 gutter 的展开/收起箭头：线性 SVG（design.md 禁 Unicode 字符图标） */
function foldMarkerDOM(open: boolean): HTMLElement {
  const span = document.createElement("span");
  span.className = `fold-marker ${open ? "fold-open" : "fold-closed"}`;
  span.setAttribute("aria-label", open ? "收起" : "展开");
  span.innerHTML =
    `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor"` +
    ` stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${open ? "M4 6l4 4 4-4" : "M6 4l4 4-4 4"}"/></svg>`;
  return span;
}

/** JSON 折叠：gutter 箭头 + 键位。foldGutter 自带 codeFolding（光标移入折叠区自动展开）；
 * 折叠范围只对可视区行计算，超大文件也稳。
 * 例外：压缩成单行的大文档（如 233KB 无换行 JSON）折叠无意义，且 Lezer 要解析整行，
 * 跳过可省掉一次长任务（这也是曾引发页面卡死的高风险路径）。 */
const SINGLE_LINE_FOLD_LIMIT = 100_000;

function jsonFoldExtensions(doc: string): Extension[] {
  if (!doc.includes("\n") && doc.length > SINGLE_LINE_FOLD_LIMIT) return [];
  return [foldGutter({ markerDOM: foldMarkerDOM }), keymap.of(foldKeymap)];
}

interface Props {
  value: string;
  theme: "light" | "dark";
  onChange: (value: string) => void;
  /** 语言模式：md 加载 Markdown，text 为纯文本，其余按扩展名高亮 */
  language?: string;
  /** 是否显示行号 */
  showLineNumbers?: boolean;
  /** Tab 缩进宽度（空格数） */
  tabSize?: number;
  /** 是否自动换行 */
  wrap?: boolean;
  /** 暴露 EditorView 实例给父组件（右键菜单复制/剪切/粘贴用） */
  editorRef?: { current: EditorView | null };
  /** 注册 CodeMirror 滚动容器（分屏滚动联动用） */
  onScroller?: (el: HTMLDivElement | null) => void;
  /** 处理剪贴板图片（由父组件负责插入占位符、上传/保存与回填） */
  onPasteImage?: (file: File) => void | Promise<void>;
}

export default function MarkdownEditor({
  value,
  theme,
  onChange,
  onScroller,
  editorRef,
  language = "md",
  showLineNumbers = true,
  tabSize = 4,
  wrap = true,
  onPasteImage,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeComp = useRef(new Compartment());
  const langComp = useRef(new Compartment());
  const lineNumComp = useRef(new Compartment());
  const tabSizeComp = useRef(new Compartment());
  const wrapComp = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onScrollerRef = useRef(onScroller);
  onScrollerRef.current = onScroller;
  const onPasteImageRef = useRef(onPasteImage);
  onPasteImageRef.current = onPasteImage;
  const suppressOnChangeRef = useRef(false);
  // 编辑器自己发出的内容（引用相同）：value-sync effect 用引用相等短路，避免每键一次 O(n) 全文拷贝比较
  const lastEmittedRef = useRef<string | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const languageRef = useRef(language);
  languageRef.current = language;

  useEffect(() => {
    const state = EditorState.create({
      doc: valueRef.current,
      extensions: [
        lineNumComp.current.of(showLineNumbers ? lineNumbers() : []),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        syntaxHighlighting(defaultHighlightStyle),
        highlightActiveLine(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        tabSizeComp.current.of([indentUnit.of(" ".repeat(tabSize)), EditorState.tabSize.of(tabSize)]),
        // 语言 +（仅 JSON 的）折叠 gutter 同一个 Compartment，语言切换时一起换
        langComp.current.of([
          resolveLanguageExtension(language),
          ...(language === "json" ? jsonFoldExtensions(valueRef.current) : []),
        ]),
        // 自绘查找面板的命中高亮：CM 内置高亮只在自己面板打开时才画，这里补上（只画可视区）
        searchMatchHighlighter,
        wrapComp.current.of(wrap ? EditorView.lineWrapping : []),
        // 页内查找：状态 + 命中高亮（无 keymap/panel，快捷键与 UI 由 App 层自绘）
        search(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !suppressOnChangeRef.current) {
            const text = update.state.doc.toString();
            lastEmittedRef.current = text;
            onChangeRef.current(text);
          }
        }),
        EditorView.domEventHandlers({
          paste: (event) => {
            if (!onPasteImageRef.current) return false;
            const file = Array.from(event.clipboardData?.items ?? [])
              .map((item) => item.getAsFile())
              .find((f) => f?.type.startsWith("image/"));
            if (!file) return false;
            event.preventDefault();
            void onPasteImageRef.current(file);
            return true;
          },
          mousedown: (event, view) => {
            // 仅左键 + Cmd/Ctrl：点击方法名跳转到同文件声明
            if (event.button !== 0 || !(event.metaKey || event.ctrlKey)) return false;
            const lang = languageRef.current;
            if (!lang || lang === "md" || lang === "text") return false;
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos === null) return false;
            const word = wordAt(view.state.doc.toString(), pos);
            if (!word) return false;
            const def = findDeclaration(view.state.doc.toString(), lang, word.word, word.from);
            if (!def) return false;
            view.dispatch({
              selection: { anchor: def.from, head: def.to },
              effects: EditorView.scrollIntoView(def.from, { y: "center" }),
            });
            view.focus();
            return true;
          },
        }),
        themeComp.current.of(theme === "dark" ? oneDark : lightTheme),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current! });
    viewRef.current = view;
    if (editorRef) editorRef.current = view;
    onScrollerRef.current?.(view.scrollDOM as HTMLDivElement);
    return () => {
      onScrollerRef.current?.(null);
      if (editorRef) editorRef.current = null;
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: themeComp.current.reconfigure(theme === "dark" ? oneDark : lightTheme),
    });
  }, [theme]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: langComp.current.reconfigure([
        resolveLanguageExtension(language),
        ...(language === "json" ? jsonFoldExtensions(valueRef.current) : []),
      ]),
    });
  }, [language]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: lineNumComp.current.reconfigure(showLineNumbers ? lineNumbers() : []),
    });
  }, [showLineNumbers]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: tabSizeComp.current.reconfigure([
        indentUnit.of(" ".repeat(tabSize)),
        EditorState.tabSize.of(tabSize),
      ]),
    });
  }, [tabSize]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: wrapComp.current.reconfigure(wrap ? EditorView.lineWrapping : []),
    });
  }, [wrap]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    // 打字回环：App state 里的 content 就是编辑器刚发出的同一个字符串引用，直接短路
    if (value === lastEmittedRef.current) return;
    if (view.state.doc.toString() !== value) {
      suppressOnChangeRef.current = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: value },
        });
      } finally {
        suppressOnChangeRef.current = false;
      }
    }
  }, [value]);

  return <div className="edit-container" ref={hostRef} />;
}
