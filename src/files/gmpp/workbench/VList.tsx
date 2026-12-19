// SPDX-License-Identifier: GPL-3.0-or-later
// A fixed-row-height windowed list: only the rows in view (and a few more) are in the page. Scrolling is the
// element's own; scrollToIndex() moves it. Without layout (a test, a hidden pane) a default height is used.
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface VListHandle {
  scrollToIndex(i: number, align?: 'start' | 'center' | 'nearest'): void;
  /** the first and last rows in view */
  visible(): [number, number];
}

export interface VListProps {
  count: number;
  rowHeight: number;
  /** the rows in view are asked for here */
  render(i: number): ReactNode;
  ariaLabel: string;
  className?: string;
  overscan?: number;
  /** called when the rows in view change */
  onRange?(first: number, last: number): void;
  /** the height used when the element has none */
  fallbackHeight?: number;
}

export const VList = forwardRef<VListHandle, VListProps>(function VList({ count, rowHeight, render, ariaLabel, className, overscan = 8, onRange, fallbackHeight = 400 }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(fallbackHeight);
  useLayoutEffect(() => {
    const e = el.current;
    if (!e) return;
    const measure = (): void => setHeight(e.clientHeight || fallbackHeight);
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(measure);
    ro.observe(e);
    return () => ro.disconnect();
  }, [fallbackHeight]);
  const first = Math.max(0, Math.floor(top / rowHeight));
  const last = Math.min(count - 1, Math.ceil((top + height) / rowHeight) - 1);
  useEffect(() => onRange?.(first, last), [first, last]); // eslint-disable-line react-hooks/exhaustive-deps
  useImperativeHandle(ref, () => ({
    scrollToIndex(i, align = 'nearest') {
      const e = el.current;
      if (!e) return;
      const h = e.clientHeight || fallbackHeight;
      const y = i * rowHeight;
      let to = e.scrollTop;
      if (align === 'center') to = y - h / 2 + rowHeight / 2;
      else if (align === 'start' || y < e.scrollTop) to = y;
      else if (y + rowHeight > e.scrollTop + h) to = y + rowHeight - h;
      e.scrollTop = Math.max(0, to);
      setTop(e.scrollTop);
    },
    visible: () => [first, last],
  }));
  const from = Math.max(0, first - overscan);
  const to = Math.min(count - 1, last + overscan);
  const rows: ReactNode[] = [];
  for (let i = from; i <= to; i++) rows.push(render(i));
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- deliberate tab stop: a focusable separator (splitter pattern, arrow keys) or a scrollable region that must be reachable by keyboard
    <div ref={el} className={`wb-vlist ${className ?? ''}`} role="region" aria-label={ariaLabel} tabIndex={0} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
      <div style={{ height: count * rowHeight, position: 'relative' }}>
        <div style={{ position: 'absolute', top: from * rowHeight, left: 0, right: 0 }}>{rows}</div>
      </div>
    </div>
  );
});
