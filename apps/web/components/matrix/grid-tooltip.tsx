"use client";

import * as React from "react";
import { createPortal } from "react-dom";

type Tip = { text: string; x: number; y: number };

const OPEN_DELAY = 300;

/**
 * One shared tooltip for a large grid (a Radix Tooltip per cell costs too much at
 * 1,000 x 7 cells). Elements opt in with `data-tip`; `data-tip-truncated` shows the
 * tip only when the element's text is cut off. Opens after 300 ms, closes instantly.
 * Purely visual: every cell already carries the same text in its accessible name.
 */
export function useGridTooltip() {
  const [tip, setTip] = React.useState<Tip | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = React.useRef<HTMLElement | null>(null);

  const hide = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    current.current = null;
    setTip(null);
  }, []);

  const show = React.useCallback((target: EventTarget | null) => {
    const el = target instanceof Element ? (target.closest("[data-tip]") as HTMLElement | null) : null;
    if (el === current.current) return;
    if (timer.current) clearTimeout(timer.current);
    current.current = el;
    setTip(null);
    if (!el) return;
    timer.current = setTimeout(() => {
      const text = el.dataset.tip;
      if (!text) return;
      if (el.dataset.tipTruncated !== undefined) {
        const inner = (el.querySelector("[data-truncates]") as HTMLElement | null) ?? el;
        if (inner.scrollWidth <= inner.clientWidth) return;
      }
      const r = el.getBoundingClientRect();
      setTip({ text, x: r.left, y: r.top });
    }, OPEN_DELAY);
  }, []);

  React.useEffect(() => () => hide(), [hide]);

  const handlers = {
    onPointerOver: (e: React.PointerEvent) => show(e.target),
    onPointerLeave: hide,
    onFocus: (e: React.FocusEvent) => show(e.target),
    onBlur: hide,
    onScroll: hide,
  };

  const node =
    tip && typeof document !== "undefined"
      ? createPortal(
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-50 max-w-96 -translate-y-full border border-frame bg-elevated px-2 py-1 type-caption text-foreground shadow-hard [overflow-wrap:anywhere]"
            style={{ left: Math.max(8, tip.x), top: tip.y - 6 }}
          >
            {tip.text}
          </div>,
          document.body,
        )
      : null;

  return { handlers, node, hide };
}
