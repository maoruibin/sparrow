import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";

interface Props {
  /** 当前视图的滚动容器；null 表示当前视图不滚动（图片/占位页等） */
  getScroller: () => HTMLElement | null;
  /** 依赖键：文档 id / 模式变化时重新绑定滚动监听 */
  resetKey: string;
}

/** 滚动超过这个距离才显示（约一屏，短文档不打扰） */
const SHOW_AFTER_PX = 400;
/** 距离两端不足这个值时，对应方向按钮置灰（已在顶/底就没必要再跳） */
const EDGE_PX = 24;

/**
 * 长文快速跳转胶囊：↑ 到顶 / 进度槽（可点击跳转）/ ↓ 到底。
 *
 * 设计取舍（design.md 原则 2「如非必要勿增实体」）：
 * - 不做常驻控件，只在真的滚远了才出现——出现即说明需要
 * - 上下两个方向按钮共享一个胶囊外框，中间的进度槽顺带回答「我读到哪了」，
 *   并可直接点击跳到该进度位置（等价于拖滚动条，但不需要精准瞄准细窄滚动条）
 * - 视觉尺寸克制，点击热区由 CSS 伪元素向外扩展（见 .scroll-nav-btn::before /
 *   .scroll-nav-track::before），点起来比看着大得多
 * - 已到顶/到底时对应按钮置灰，避免无效点击
 */
export default function ScrollToTop({ getScroller, resetKey }: Props) {
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const [atTop, setAtTop] = useState(true);
  const [atBottom, setAtBottom] = useState(false);

  const rafRef = useRef<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    setVisible(false);
    setProgress(0);
    setAtTop(true);
    setAtBottom(false);

    let retryFrame: number | null = null;
    let retries = 0;

    const bind = () => {
      // 编辑器场景下 CodeMirror 可能晚于本组件挂载（子组件 effect 时序 / 模式切换），
      // 取不到就等下一帧重试，最多约 20 帧（≈330ms）
      const el = getScroller();
      if (!el) {
        if (retries++ < 20) retryFrame = requestAnimationFrame(bind);
        return;
      }

      const read = () => {
        const { scrollTop, scrollHeight, clientHeight } = el;
        const max = scrollHeight - clientHeight;
        setVisible(scrollTop > SHOW_AFTER_PX);
        setProgress(max > 0 ? Math.min(1, Math.max(0, scrollTop / max)) : 0);
        setAtTop(scrollTop <= EDGE_PX);
        setAtBottom(max > 0 ? scrollTop >= max - EDGE_PX : true);
      };

      // rAF 合并：滚动事件高频，state 只在一帧内更新一次
      const onScroll = () => {
        if (rafRef.current !== null) return;
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          read();
        });
      };

      read();
      el.addEventListener("scroll", onScroll, { passive: true });
      // 容器尺寸变化（切分栏比例、改窗口大小）会让 scrollHeight 变，重算一次
      const ro = new ResizeObserver(onScroll);
      ro.observe(el);

      cleanupRef.current = () => {
        el.removeEventListener("scroll", onScroll);
        ro.disconnect();
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    };

    bind();
    return () => {
      if (retryFrame !== null) cancelAnimationFrame(retryFrame);
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
    // getScroller 是每次渲染新建的闭包，用 resetKey 驱动重绑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const jump = (to: "top" | "bottom") => {
    const el = getScroller();
    if (!el) return;
    // 尊重系统的「减少动态效果」设置
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      top: to === "top" ? 0 : el.scrollHeight,
      behavior: reduce ? "auto" : "smooth",
    });
  };

  /** 点击进度槽：按点击的纵向比例直接定位（等价于点滚动条，但热区宽得多） */
  const jumpToRatio = (e: React.MouseEvent<HTMLElement>) => {
    const el = getScroller();
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    // 键盘触发（detail === 0）没有坐标，退化为跳到中点
    const ratio =
      e.detail === 0 ? 0.5 : Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    el.scrollTo({ top: ratio * max, behavior: "auto" });
  };

  if (!visible) return null;

  return (
    <div className="scroll-nav" role="group" aria-label="长文快速跳转">
      <button
        type="button"
        className="scroll-nav-btn"
        title="回到顶部 (⌘↑)"
        aria-label="回到顶部"
        disabled={atTop}
        onClick={() => jump("top")}
      >
        <Icon name="arrowUp" size={13} />
      </button>
      {/* 进度槽：视觉 2px，热区由 CSS 扩到 ~22px；点击按比例跳转 */}
      <button
        type="button"
        className="scroll-nav-track"
        title={`跳到 ${Math.round(progress * 100)}%（点击可定位）`}
        aria-label="按进度跳转"
        onClick={jumpToRatio}
      >
        <span className="scroll-nav-thumb" style={{ top: `${progress * 100}%` }} />
      </button>
      <button
        type="button"
        className="scroll-nav-btn"
        title="跳到底部 (⌘↓)"
        aria-label="跳到底部"
        disabled={atBottom}
        onClick={() => jump("bottom")}
      >
        <Icon name="arrowDown" size={13} />
      </button>
    </div>
  );
}