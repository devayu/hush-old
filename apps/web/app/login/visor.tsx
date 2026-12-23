"use client";

import { useCallback, useRef } from "react";
import { thresholdAt, usePixelCanvas } from "@/components/q/use-pixel-canvas";

// Half-resolution portrait coordinates. The glove occludes the bottom of the lens.
export const lens =
  "M84 270 C84 176 147 120 265 119 C382 118 455 165 455 269 C455 366 384 404 282 413 L289 359 Q287 327 272 326 Q255 324 245 384 L241 412 C139 402 84 359 84 270Z";
const size = 2;
const width = 190;
const height = 150;

function createLens() {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  const ctx = layer.getContext("2d");
  if (!ctx) return;
  const pixels = ctx.createImageData(width, height);
  // Cache the reflection vector of each sample on the convex visor.
  const rays = Array.from({ length: width * height }, (_, i) => {
    const x = i % width;
    const y = Math.floor(i / width);
    const nx = (x - width / 2) / 155;
    const ny = (y - height / 2) / 123;
    const nz = Math.sqrt(1 - nx * nx - ny * ny);
    return {
      x: 2 * nx * nz,
      y: 2 * ny * nz,
      z: 2 * nz * nz - 1,
      threshold: thresholdAt(x, y),
    };
  });
  const mask = new Path2D(lens);
  return (target: CanvasRenderingContext2D, t: number, dx: number, dy: number) => {
    const tilt = 0.24 + 0.085 * Math.sin(t * 0.31) + dx * 0.15;
    const pitch = 0.47 + 0.035 * Math.cos(t * 0.44) - dy * 0.12;
    const cy = Math.sqrt(1 - tilt * tilt - pitch * pitch);
    const glint = -0.46 + 0.17 * Math.sin(t * 0.33) + dx * 0.22;
    for (let i = 0; i < rays.length; i++) {
      const r = rays[i];
      if (!r) continue;
      // The reflected planet subtends a fixed angle. Scatter light along its limb.
      const depth = r.x * tilt + r.y * cy + r.z * pitch - 0.61;
      const glow = 1 / (1 + Math.abs(depth) * 18);
      const sun = 1 / (1 + (r.x - glint) ** 2 * 32);
      const light = (0.51 + sun * 0.65) * glow + (depth > 0 ? 0.16 * (1 - depth * 2) : 0);
      const ink = Math.max(0, Math.min(1, (light - r.threshold) * 48 + 0.5));
      const j = i * 4;
      pixels.data[j] = 238 * ink;
      pixels.data[j + 1] = 6 + 241 * ink;
      pixels.data[j + 2] = 91 + 164 * ink;
      pixels.data[j + 3] = ink * (82 + light * 180) + (1 - ink) * 120 * r.z * (1 - glow);
    }
    ctx.putImageData(pixels, 0, 0);
    target.clearRect(80, 115, 380, 300);
    target.save();
    target.clip(mask);
    target.imageSmoothingEnabled = false;
    target.drawImage(layer, 80, 115, width * size, height * size);
    target.restore();
  };
}

export function Visor() {
  const render = useRef<ReturnType<typeof createLens>>(undefined);
  const aim = useRef({ x: 0, y: 0, dx: 0, dy: 0 });
  const paint = useCallback((ctx: CanvasRenderingContext2D, seconds: number) => {
    render.current ??= createLens();
    const p = aim.current;
    p.dx = seconds ? p.dx + (p.x - p.dx) * 0.16 : 0;
    p.dy = seconds ? p.dy + (p.y - p.dy) * 0.16 : 0;
    render.current?.(ctx, seconds, p.dx, p.dy);
  }, []);
  const ref = usePixelCanvas(paint, 0, 40);
  return (
    <canvas
      ref={ref}
      width={543}
      height={724}
      className="absolute inset-0 size-full object-cover object-[50%_10%]"
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse") return;
        const rect = e.currentTarget.getBoundingClientRect();
        aim.current.x = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
        aim.current.y = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      }}
      onPointerLeave={() => {
        aim.current.x = 0;
        aim.current.y = 0;
      }}
    />
  );
}
