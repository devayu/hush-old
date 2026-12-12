"use client";

import { useEffect, useRef } from "react";

const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export function thresholdAt(x: number, y: number) {
  return ((bayer[(y % 4) * 4 + (x % 4)] ?? 0) + 0.5) / 16;
}

type Paint = (ctx: CanvasRenderingContext2D, seconds: number) => void;

/** Pause decorative canvases offscreen. A zero tile size keeps the intrinsic resolution. */
export function usePixelCanvas(paint: Paint, tile: number, interval: number) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce), (prefers-contrast: more), (forced-colors: active)");
    let visible = false;
    let timer: number | undefined;
    let time = 0;
    const sync = () => {
      window.clearInterval(timer);
      if (document.hidden || !visible || !canvas.clientWidth || !canvas.clientHeight) return;
      if (tile) {
        canvas.width = Math.ceil(canvas.clientWidth / tile);
        canvas.height = Math.ceil(canvas.clientHeight / tile);
      }
      paint(ctx, still.matches ? 0 : time);
      if (!still.matches) {
        timer = window.setInterval(() => {
          time += interval / 1000;
          paint(ctx, time);
        }, interval);
      }
    };
    const resize = new ResizeObserver(sync);
    const visibility = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      sync();
    });
    visibility.observe(canvas);
    resize.observe(canvas);
    still.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      resize.disconnect();
      visibility.disconnect();
      still.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [paint, tile, interval]);
  return ref;
}
