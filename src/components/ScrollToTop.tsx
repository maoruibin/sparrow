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
  // 上一次读数（去重闸门，见 read() 注释）
  const lastRef = useRef<{
    visible: boolean;
    progress: number;
    atTop: boolean;
    atBottom: boolean;
  } | null>(null);

  useEffect(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    lastRef.current = null;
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
        // 去重闸门：值没变就不 setState。
        // 压缩单行大文件（如 233KB 无换行的 JSON）在 CodeMirror 的 line-gap 虚拟化下，
        // scrollHeight 会随测量反复微调；若每次都 setState，会形成
        // ResizeObserver → setState → 重排 → ResizeObserver 的自激死循环（曾导致页面完全卡死）。
        const nextProgress = max > 0 ? Math.min(1, Math.max(0, scrollTop / max)) : 0;
        const nextVisible = scrollTop > SHOW_AFTER_PX;
        const nextAtTop = scrollTop <= EDGE_PX;
        const nextAtBottom = max > 0 ? scrollTop >= max - EDGE_PX : true;
        if (lastRef.current === null) {
          lastRef.current = { visible: nextVisible, progress: nextProgress, atTop: nextAtTop, atBottom: nextAtBottom };
        } else {
          const p = lastRef.current;
          if (
            p.visible === nextVisible &&
            p.atTop === nextAtTop &&
            p.atBottom === nextAtBottom &&
            // 进度只在小数点后 3 位变化时才更新，进一步压掉亚像素抖动
            Math.abs(p.progress - nextProgress) < 0.001
          ) {
            return;
          }
          lastRef.current = { visible: nextVisible, progress: nextProgress, atTop: nextAtTop, atBottom: nextAtBottom };
        }
        setVisible(nextVisible);
        setProgress(nextProgress);
        setAtTop(nextAtTop);
        setAtBottom(nextAtBottom);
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

      // 尺寸变化只重算一次几何，且用 rAF 延后到布局稳定之后，
      // 避免在 ResizeObserver 回调里同步触发新的布局（反馈环的经典成因）
      const onResize = () => onScroll();
      const ro = new ResizeObserver(onResize);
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

  /** 到顶/到底：瞬时跳转，不做平滑滚动。
 *  长文（几 MB）的平滑滚动会一段一段地"跑"过去、耗时数秒且极耗性能，
 *  用户要的是"立刻到位"。中间进度则交给进度槽按比例定位。 */
  const jump = (to: "top" | "bottom") => {
    const el = getScroller();
    if (!el) return;
    // 直接赋 scrollTop 而不用 scrollTo：CodeMirror 的滚动容器对程序化滚动
    // 有过自己的一套补偿逻辑，直接赋值最干脆，也确保瞬时到位。
    el.scrollTop = to === "top" ? 0 : el.scrollHeight;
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
    el.scrollTop = ratio * max;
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