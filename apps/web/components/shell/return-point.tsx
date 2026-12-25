"use client";

import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";

type Point = { scroll: number[]; focus: string | null };

const scrollers = () => document.querySelectorAll<HTMLElement>("#content, #content .pane-scroll");

/** Only links and grid cells: what leads to another page. */
function selectorOf(el: Element | null): string | null {
  const from = el?.closest<HTMLElement>("#content a[href], #content [data-cell]");
  if (!from) return null;
  return from.dataset.cell
    ? `[data-cell="${CSS.escape(from.dataset.cell)}"]`
    : `a[href="${CSS.escape(from.getAttribute("href") ?? "")}"]`;
}

/**
 * Back and forward return to the same rows and the same link. The browser does this for the window, but on large
 * screens only the panes scroll. A link always opens its page at the top.
 */
export function ReturnPoint() {
  const path = usePathname();
  const points = useRef(new Map<string, Point>());
  const shown = useRef(path);
  const returning = useRef(false);

  useEffect(() => {
    const point = () => {
      const saved = points.current.get(shown.current) ?? { scroll: [], focus: null };
      points.current.set(shown.current, saved);
      return saved;
    };
    const onScroll = () => {
      point().scroll = [...scrollers()].map((el) => el.scrollTop);
    };
    const onFocus = (e: FocusEvent) => {
      point().focus = selectorOf(e.target as Element);
    };
    const onPop = () => {
      returning.current = window.location.pathname !== shown.current;
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("focusin", onFocus);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  useLayoutEffect(() => {
    if (shown.current === path) return;
    shown.current = path;
    const saved = points.current.get(path);
    if (!returning.current) points.current.delete(path);
    else if (saved) {
      const { scroll, focus } = saved;
      for (const [i, el] of scrollers().entries()) el.scrollTop = scroll[i] ?? 0;
      if (focus && document.activeElement === document.body) {
        document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
      }
    }
    returning.current = false;
  }, [path]);
  return null;
}
