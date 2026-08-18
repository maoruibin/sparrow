import { useEffect, useRef } from "react";
import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { search } from "@codemirror/search";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";

const lightTheme = EditorView.theme({
  "&": { backgroundColor: "#ffffff", color: "#1c1917" },
  ".cm-content": { caretColor: "#d97706" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "rgba(245, 158, 11, 0.2) !important" },
  ".cm-gutters": { backgroundColor: "#fafaf9", color: "#a8a29e", border: "none" },
  ".cm-activeLine": { backgroundColor: "rgba(0,0,0,0.03)" },
  ".cm-activeLineGutter": { backgroundColor: "rgba(0,0,0,0.04)" },
});

interface Props {
  value: string;
  theme: "light" | "dark";
  onChange: (value: string) => void;
  /** 语言模式：md 加载 Markdown 语法高亮，text 为纯文本 */
  language?: "md" | "text";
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
  /** 处理剪贴板图片，返回要插入的 Markdown 字符串；未处理返回 null */
  onPasteImage?: (file: File) => Promise<string | null>;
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
  const valueRef = useRef(value);
  valueRef.current = value;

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
        langComp.current.of(language === "text" ? [] : markdown({ base: markdownLanguage })),
        wrapComp.current.of(wrap ? EditorView.lineWrapping : []),
        // 页内查找：状态 + 命中高亮（无 keymap/panel，快捷键与 UI 由 App 层自绘）
        search(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.domEventHandlers({
          paste: (event, view) => {
            const file = Array.from(event.clipboardData?.items ?? [])
              .map((item) => item.getAsFile())
              .find((f) => f?.type.startsWith("image/"));
            if (!file) return false;
            event.preventDefault();
            void onPasteImageRef.current?.(file).then((insert) => {
              if (!insert) return;
              const { from, to } = view.state.selection.main;
              view.dispatch({
                changes: { from, to, insert },
                selection: { anchor: from + insert.length },
              });
            });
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
      effects: langComp.current.reconfigure(language === "text" ? [] : markdown({ base: markdownLanguage })),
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
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      });
    }
  }, [value]);

  return <div className="edit-container" ref={hostRef} />;
}
