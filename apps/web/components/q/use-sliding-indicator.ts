"use client";

import { type RefObject, useLayoutEffect, useRef } from "react";
import { LEAVING } from "@/components/q/workspace-link";

type Rect = { x: number; y: number; width: number; height: number };
type Position = { group: string; item: string | number | null; rect: Rect };

// Only the latest environment strip needs continuity across route remounts.
let lastStrip: Position | undefined;

/** What is under a navigation comes in from the side its plate went to. */
function arriveFrom(side: number) {
  const { style } = document.documentElement;
  if (side) {
    style.setProperty("--arrive-x", `${side * 32}px`);
    style.setProperty("--arrive-y", "0px");
  } else {
    style.removeProperty("--arrive-x");
    style.removeProperty("--arrive-y");
  }
}
if (typeof document !== "undefined") {
  document.addEventListener(LEAVING, () => arriveFrom(0));
  addEventListener("popstate", () => arriveFrom(0));
}

const moveAgain = () => delete document.documentElement.dataset.still;

/** The next strip and page are in place at once. For the 1 to 9 keys, which never wait for motion. */
export function skipNextSlide() {
  lastStrip = undefined;
  document.documentElement.dataset.still = "";
  addEventListener("pointerdown", moveAgain, { once: true, capture: true });
}

function transform({ x, y, width, height }: Rect) {
  return `translate3d(${x}px,${y}px,0) scale(${width},${height})`;
}

/** Position a 1px plate with transforms. Resize notifications never restart a running slide. */
export function useSlidingIndicator(
  group: string,
  containerRef: RefObject<HTMLElement | null>,
  selector: string,
  item: string | number | null,
) {
  const current = useRef<Position | undefined>(undefined);
  useLayoutEffect(() => {
    const container = containerRef.current;
    const plate = container?.querySelector<HTMLElement>(".q-glide-indicator");
    const target = container?.querySelector<HTMLElement>(selector);
    if (!plate || !container) return;
    if (!target) {
      plate.style.transform = "scale(0)";
      current.current = undefined;
      return;
    }

    const strip = group.startsWith("env-tabs:");
    const previous = current.current ?? (strip && lastStrip?.group === group ? lastStrip : undefined);
    const position = (slide: boolean) => {
      const box = container.getBoundingClientRect();
      const button = target.getBoundingClientRect();
      const rect = {
        x: button.left - box.left + container.scrollLeft - container.clientLeft,
        y: button.top - box.top + container.scrollTop - container.clientTop,
        width: button.width,
        height: button.height,
      };
      if (!rect.width || !rect.height) return;
      const end = transform(rect);
      const running = plate.getAnimations();
      const start = running.length ? getComputedStyle(plate).transform : previous && transform(previous.rect);
      if (current.current && transform(current.current.rect) === end && current.current.item === item) return;
      for (const animation of running) animation.cancel();
      plate.style.transform = end;
      current.current = { group, item, rect };
      if (strip) lastStrip = current.current;
      if (slide && previous && previous.item !== item && container.closest("nav")) {
        arriveFrom(Math.sign(rect.x - previous.rect.x));
      }
      if (slide && start && previous?.item !== item && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        plate.animate([{ transform: start }, { transform: end }], {
          duration: 255,
          easing: "cubic-bezier(.22, .82, .26, 1)",
        });
      }
      if (rect.x < container.scrollLeft || rect.x + rect.width > container.scrollLeft + container.clientWidth) {
        container.scrollLeft = Math.max(0, rect.x - (container.clientWidth - rect.width) / 2);
      }
    };
    position(true);
    const observer = new ResizeObserver(() => position(false));
    observer.observe(container);
    observer.observe(target);
    return () => observer.disconnect();
  }, [containerRef, group, selector, item]);
}
