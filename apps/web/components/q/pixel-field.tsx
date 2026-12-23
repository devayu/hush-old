"use client";

import { usePixelCanvas } from "./use-pixel-canvas";

/** Light blocks are a brighter blue, not white: white over cobalt greys it and the header looks faded. */
function paintCorners(ctx: CanvasRenderingContext2D, seconds: number, control = false) {
  const time = seconds * 0.4;
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  if (control) ctx.fillStyle = getComputedStyle(ctx.canvas).color;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      const edge = Math.min(u + 0.75 * v, 1 - u + 0.75 * (1 - v));
      if (edge > 0.62) continue;
      const wave = Math.sin(x * 0.09 + time) + Math.cos(y * 0.13 - time) + Math.sin((x + y) * 0.17 + time);
      const density = 1 - edge * 2.1 + wave * 0.085;
      const threshold = (((x * 73) ^ (y * 151) ^ (x * y * 13)) & 63) / 64;
      if (density < threshold * 0.36) continue;
      if (!control) ctx.fillStyle = wave > 0 ? "#2f55ff" : "#000057";
      const opacity = control ? 0.12 + 0.035 * wave : wave > 0 ? 0.7 : 0.36;
      ctx.globalAlpha = Math.min(1, density) * opacity;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

// On small buttons the first few tiles would otherwise all start at the same crest.
function paintControl(ctx: CanvasRenderingContext2D, seconds: number) {
  paintCorners(ctx, 4 + seconds * 2, true);
}

/** Use the portrait's field at half scale inside short controls. */
export function PixelField({ compact = false }: { compact?: boolean }) {
  const ref = usePixelCanvas(compact ? paintControl : paintCorners, compact ? 5 : 10, 150);
  return (
    <span className={compact ? "pixel-field pixel-control" : "pixel-field"} aria-hidden="true">
      <canvas ref={ref} />
    </span>
  );
}
