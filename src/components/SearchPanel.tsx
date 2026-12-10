import { useEffect, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import {
  SearchQuery,
  setSearchQuery,
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
} from "@codemirror/search";
import type { JsonSearchResult } from "../types";
import Icon from "./Icon";

interface Props {
  /** 编辑模式下的 CodeMirror 视图 */
  viewRef: { current: EditorView | null };
  /** 预览模式容器（markdown 渲染层或纯文本 pre） */
  previewRef: { current: HTMLElement | null };
  isRead: boolean;
  /** 当前文档内容（内容变化时刷新计数与高亮） */
  content: string;
  /** JSON 文档：编辑模式追加带路径的结果列表，计数走 Rust 结果（免全文档扫描） */
  isJsonDoc?: boolean;
  /** 压缩单行大文档：阅读模式跳过 DOM 高亮（对 5MB 文本节点做正则会冻结 UI） */
  hugeSingleLine?: boolean;
  /** JSON 带路径查找（由 App 决定走读盘版还是内容版） */
  jsonSearch: (query: string, caseSensitive: boolean, isRegex: boolean) => Promise<JsonSearchResult>;
  initialQuery: string;
  initialFocus: "find" | "replace";
  onToast: (msg: string) => void;
  onClose: () => void;
}

/** 页内查找/替换：编辑模式驱动 CodeMirror search 扩展，
 *  预览模式遍历文本节点包 <mark> 高亮并滚动定位（替换仅编辑模式可用）。 */
export default function SearchPanel({
  viewRef,
  previewRef,
  isRead,
  content,
  isJsonDoc = false,
  hugeSingleLine = false,
  jsonSearch,
  initialQuery,
  initialFocus,
  onToast,
  onClose,
}: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [replaceText, setReplaceText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regexp, setRegexp] = useState(false);
  const [showReplace, setShowReplace] = useState(initialFocus === "replace");
  const [badPattern, setBadPattern] = useState(false);
  const [count, setCount] = useState({ total: 0, current: 0 });
  const [jsonResult, setJsonResult] = useState<JsonSearchResult | null>(null);
  const [readHint, setReadHint] = useState<string | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);
  const curIdxRef = useRef(0);
  const jsonSeqRef = useRef(0);
  // 上次触发自动跳转的关键词签名:关键词变化才跳到第一个命中,
  // 内容变化(编辑中)只刷新计数与高亮,不抢光标
  const lastJumpKeyRef = useRef("");

  const cmQuery = () =>
    query
      ? new SearchQuery({ search: query, caseSensitive, regexp, wholeWord, replace: replaceText })
      : new SearchQuery({ search: "" });

  /** JSON 带路径查找（Rust 流式扫描）。带序号防竞态：慢响应不覆盖新结果 */
  const runJsonSearch = async () => {
    const seq = ++jsonSeqRef.current;
    try {
      const res = await jsonSearch(query, caseSensitive, regexp);
      if (seq !== jsonSeqRef.current) return;
      setJsonResult(res);
      setBadPattern(false);
    } catch {
      if (seq !== jsonSeqRef.current) return;
      // 多半是正则非法；非正则模式失败极少见，一并按坏式样处理
      setBadPattern(true);
      setJsonResult(null);
    }
  };

  /** 编辑模式跳转到指定位置（折叠区会被 CM 自动展开） */
  const jumpToPos = (pos: number, len: number) => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch({
      selection: { anchor: pos, head: pos + Math.max(0, len) },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    v.focus();
  };

  /** 编辑模式：把当前命中滚动到视口中央，避免被顶部搜索面板遮挡或落在可视区外 */
  const centerCurrentEdit = (v: EditorView) => {
    const head = v.state.selection.main.head;
    v.dispatch({ effects: EditorView.scrollIntoView(head, { y: "center" }) });
  };

  /** 编辑模式计数：全量扫文档 + 按光标位置算当前序号 */
  const recountEdit = () => {
    const v = viewRef.current;
    if (!v) return;
    const ranges: { from: number; to: number }[] = [];
    try {
      const cur = cmQuery().getCursor(v.state.doc);
      let r = cur.next();
      while (!r.done) {
        if (r.value.to > r.value.from) ranges.push({ from: r.value.from, to: r.value.to });
        r = cur.next();
      }
      setBadPattern(false);
    } catch {
      setBadPattern(true);
      setCount({ total: 0, current: 0 });
      return;
    }
    const head = v.state.selection.main.head;
    let idx = ranges.findIndex((r) => head >= r.from && head <= r.to);
    if (idx === -1) idx = ranges.findIndex((r) => r.from >= head);
    setCount({ total: ranges.length, current: ranges.length ? (idx === -1 ? 0 : idx + 1) : 0 });
  };

  /** 预览模式的正则（非正则模式转义；全字匹配包 \b） */
  const readRegex = (): RegExp | null => {
    if (!query) return null;
    const src = regexp ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = wholeWord ? `\\b(?:${src})\\b` : src;
    try {
      return new RegExp(pattern, caseSensitive ? "g" : "gi");
    } catch {
      return null;
    }
  };

  const clearReadMarks = () => {
    const host = previewRef.current;
    if (!host) return;
    host.querySelectorAll("mark.search-hit, mark.search-hit-current").forEach((m) => {
      const parent = m.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(m.textContent ?? ""), m);
      parent.normalize();
    });
    marksRef.current = [];
  };

  /** 预览模式：遍历文本节点，命中处包 mark；跳过 script/style 与 mermaid 占位 */
  const applyRead = () => {
    clearReadMarks();
    const host = previewRef.current;
    const re = readRegex();
    if (!host || !re || !query.trim()) {
      setBadPattern(!!query && !re);
      setCount({ total: 0, current: 0 });
      return;
    }
    const marks: HTMLElement[] = [];
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        const p = n.parentElement;
        if (!p || /^(script|style)$/i.test(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (p.closest(".mermaid-block")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      const text = node.nodeValue ?? "";
      re.lastIndex = 0;
      const hits: [number, number][] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        hits.push([m.index, m.index + m[0].length]);
        if (m[0].length === 0) re.lastIndex++;
        if (hits.length > 5000) break;
      }
      if (!hits.length) continue;
      const frag = document.createDocumentFragment();
      let pos = 0;
      for (const [s, e] of hits) {
        if (s > pos) frag.appendChild(document.createTextNode(text.slice(pos, s)));
        const mark = document.createElement("mark");
        mark.className = "search-hit";
        mark.textContent = text.slice(s, e);
        frag.appendChild(mark);
        marks.push(mark);
        pos = e;
      }
      if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
      node.parentNode?.replaceChild(frag, node);
    }
    marksRef.current = marks;
    curIdxRef.current = 0;
    setCount({ total: marks.length, current: marks.length ? 1 : 0 });
    if (marks.length) marks[0].classList.add("search-hit-current");
  };

  /** 预览模式跳到第 idx 个命中（循环） */
  const paintRead = (idx: number) => {
    const marks = marksRef.current;
    if (!marks.length) return;
    const safe = ((idx % marks.length) + marks.length) % marks.length;
    marks.forEach((m, i) => m.classList.toggle("search-hit-current", i === safe));
    marks[safe].scrollIntoView({ block: "center" });
    curIdxRef.current = safe;
    setCount((c) => ({ ...c, current: safe + 1 }));
  };

  // 查询变化 → 防抖同步（编辑：CM query + 计数；JSON：Rust 带路径结果；预览：DOM 高亮）
  useEffect(() => {
    const t = setTimeout(() => {
      const jumpKey = `${query}|${caseSensitive}|${wholeWord}|${regexp}`;
      const shouldJump = lastJumpKeyRef.current !== jumpKey;
      lastJumpKeyRef.current = jumpKey;
      if (isRead) {
        if (hugeSingleLine) {
          // 压缩单行大文件：整个文档是一个 DOM 文本节点，正则扫描+切分高亮会冻结 UI
          clearReadMarks();
          setReadHint("内容过大，按 ⌘E 切到编辑模式查找");
          setCount({ total: 0, current: 0 });
          return;
        }
        setReadHint(null);
        applyRead();
        // 关键词变化时跳到第一个命中(居中滚动)
        if (shouldJump && marksRef.current.length) paintRead(0);
        return;
      }
      setReadHint(null);
      const v = viewRef.current;
      if (!v) return;
      v.dispatch({ effects: setSearchQuery.of(cmQuery()) });
      // 关键词变化:选中第一个命中并滚到可见(增量查找体验)
      if (query && shouldJump) {
        findNext(v);
        centerCurrentEdit(v);
      }
      if (isJsonDoc) {
        // JSON：计数与结果列表走 Rust（避免对大文件做全文档光标扫描）
        if (query.trim()) void runJsonSearch();
        else setJsonResult(null);
      } else {
        recountEdit();
      }
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, caseSensitive, wholeWord, regexp, replaceText, content, isRead, isJsonDoc, hugeSingleLine]);

  // 卸载：清高亮（编辑清 CM query；预览 unwrap mark）
  useEffect(
    () => () => {
      const v = viewRef.current;
      if (v && !isRead) v.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "" })) });
      clearReadMarks();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // 打开时聚焦（替换模式聚焦替换框）
  useEffect(() => {
    const input = initialFocus === "replace" ? replaceInputRef.current : findInputRef.current;
    input?.focus();
    input?.select();
  }, []);

  const next = () => {
    if (isRead) {
      paintRead(curIdxRef.current + 1);
      return;
    }
    const v = viewRef.current;
    if (!v || !query) return;
    findNext(v);
    centerCurrentEdit(v);
    // JSON 文档计数来自 Rust 结果，不需要全文档扫描
    if (!isJsonDoc) recountEdit();
  };

  const prev = () => {
    if (isRead) {
      paintRead(curIdxRef.current - 1);
      return;
    }
    const v = viewRef.current;
    if (!v || !query) return;
    findPrevious(v);
    centerCurrentEdit(v);
    if (!isJsonDoc) recountEdit();
  };

  const doReplaceOne = () => {
    if (isRead) return;
    const v = viewRef.current;
    if (!v || !query) return;
    replaceNext(v);
    if (!isJsonDoc) recountEdit();
  };

  const doReplaceAll = () => {
    if (isRead) {
      onToast("预览模式下不可替换，请切到编辑模式");
      return;
    }
    const v = viewRef.current;
    if (!v || !query) return;
    const n = isJsonDoc ? (jsonResult?.total ?? 0) : count.total;
    replaceAll(v);
    if (isJsonDoc) void runJsonSearch();
    else recountEdit();
    onToast(n > 0 ? `已替换 ${n} 处` : "没有可替换的内容");
  };

  // 面板内全局键：Esc 关闭；Cmd+G/Shift+Cmd+G 导航；Cmd+F 聚焦查找框；Cmd+Option+Enter 全部替换
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === "g") {
        e.preventDefault();
        e.stopPropagation();
        e.shiftKey ? prev() : next();
      } else if (k === "f") {
        e.preventDefault();
        e.stopPropagation();
        findInputRef.current?.focus();
        findInputRef.current?.select();
      } else if (k === "enter" && e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        doReplaceAll();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const onFindKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.shiftKey ? prev() : next();
    }
  };

  const noHit = query.length > 0 && count.total === 0 && !badPattern;

  return (
    <div className="search-panel">
      <div className="search-row">
        <button
          className="search-icon-btn search-expand"
          title={showReplace ? "收起替换 (⌥⌘F)" : "展开替换 (⌥⌘F)"}
          onClick={() => {
            setShowReplace((v) => {
              const nv = !v;
              if (nv) setTimeout(() => replaceInputRef.current?.focus(), 0);
              else findInputRef.current?.focus();
              return nv;
            });
          }}
        >
          <Icon name="chevronRight" size={14} className={showReplace ? "icon-rot-down" : ""} />
        </button>
        <div className={`search-box${badPattern ? " bad" : ""}${noHit ? " none" : ""}`}>
          <Icon name="search" size={13} />
          <input
            ref={findInputRef}
            value={query}
            placeholder="查找"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onFindKeyDown}
          />
          {query && (
            <span className="search-count">
              {isJsonDoc && !isRead
                ? // JSON：计数走 Rust 结果（全量，不受 CM 扫描代价约束）
                  jsonResult
                  ? jsonResult.total > 999
                    ? "999+"
                    : String(jsonResult.total)
                  : "…"
                : count.total
                ? `${count.current}/${count.total}`
                : "0"}
            </span>
          )}
          <button
            className={`search-toggle${caseSensitive ? " on" : ""}`}
            title="区分大小写"
            onClick={() => setCaseSensitive((v) => !v)}
          >
            Aa
          </button>
          <button
            className={`search-toggle${wholeWord ? " on" : ""}`}
            title="全字匹配"
            onClick={() => setWholeWord((v) => !v)}
          >
            W
          </button>
          <button
            className={`search-toggle${regexp ? " on" : ""}`}
            title="正则表达式"
            onClick={() => setRegexp((v) => !v)}
          >
            .*
          </button>
        </div>
        <button className="search-icon-btn" title="上一个 (⇧⌘G)" onClick={prev}>
          <Icon name="chevronRight" size={14} className="icon-rot-up" />
        </button>
        <button className="search-icon-btn" title="下一个 (⌘G)" onClick={next}>
          <Icon name="chevronRight" size={14} className="icon-rot-down" />
        </button>
        <button className="search-icon-btn" title="关闭 (Esc)" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      {showReplace && (
        <div className="search-row replace-row">
          <div className="search-box">
            <Icon name="pencil" size={13} />
            <input
              ref={replaceInputRef}
              value={replaceText}
              placeholder={isRead ? "替换（编辑模式可用）" : "替换为"}
              onChange={(e) => setReplaceText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  doReplaceOne();
                }
              }}
            />
          </div>
          <button className="search-text-btn" disabled={isRead || !query} onClick={doReplaceOne}>
            替换
          </button>
          <button className="search-text-btn" disabled={isRead || !query} onClick={doReplaceAll}>
            全部替换
          </button>
        </div>
      )}
      {readHint && <div className="json-results-hint">{readHint}</div>}
      {isJsonDoc && !isRead && query.trim() && jsonResult && (
        <div className="json-results">
          <div className="json-results-meta">
            {jsonResult.total > 999 ? "999+" : jsonResult.total} 处命中
            {jsonResult.total > 30 ? " · 按字段聚合" : ""}
          </div>
          <div className="json-results-list">
            {jsonResult.total > 30
              ? // 命中很多：按字段聚合（数组下标塌缩为 []），点击跳到该字段第一处
                jsonResult.groups.map((g) => (
                  <button
                    type="button"
                    key={g.path}
                    className="json-hit-row group"
                    title={`${g.path} · ${g.count} 处`}
                    onClick={() => jumpToPos(g.firstPos, regexp ? 0 : query.length)}
                  >
                    <span className="json-hit-path">{g.path}</span>
                    <span className="json-hit-count">×{g.count}</span>
                  </button>
                ))
              : jsonResult.hits.map((h, i) => (
                  <button
                    type="button"
                    key={`${h.pos}-${i}`}
                    className="json-hit-row"
                    title={h.path}
                    onClick={() => jumpToPos(h.pos, h.matched.length)}
                  >
                    <span className="json-hit-path">{h.path}</span>
                    <span className="json-hit-preview">
                      {h.before}
                      <mark>{h.matched}</mark>
                      {h.after}
                    </span>
                  </button>
                ))}
          </div>
        </div>
      )}
    </div>
  );
}
