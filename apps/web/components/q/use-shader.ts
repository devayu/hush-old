"use client";

import { useEffect, useRef } from "react";

const corners = "attribute vec2 at; void main() { gl_Position = vec4(at, 0., 1.); }";

export type Frame = {
  gl: WebGLRenderingContext;
  canvas: HTMLCanvasElement;
  /** Seconds on screen. Zero for people who asked for less motion. */
  time: number;
  /** Where the pointer is from the center of the window, eased. -1 to 1, y down. */
  look: { x: number; y: number };
  ratio: number;
  set: (name: string, ...values: number[]) => void;
};

/** Upload an image, canvas or byte mask to texture unit `unit` and bind it to the sampler `name`. */
export function texture(
  { gl, set }: Pick<Frame, "gl" | "set">,
  unit: number,
  name: string,
  pixels: TexImageSource,
  filter: number = gl.LINEAR,
) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  set(name, unit);
}

/** Tell the shader where the text is: up to two `[data-calm]` elements in the same section, as `calmA` and `calmB`. */
export function calm(canvas: HTMLCanvasElement, ratio: number, set: Frame["set"]) {
  const frame = canvas.getBoundingClientRect();
  const text = canvas.closest("section, footer")?.querySelectorAll("[data-calm]") ?? [];
  for (const [i, name] of ["calmA", "calmB"].entries()) {
    const box = text[i]?.getBoundingClientRect();
    if (!box) {
      set(name, -1, -1, -1, -1);
      continue;
    }
    const [x, y, pad] = [box.x - frame.x, box.y - frame.y, 14];
    set(name, (x - pad) * ratio, (y - pad) * ratio, (x + box.width + pad) * ratio, (y + box.height + pad) * ratio);
  }
}

type Options = {
  fragment: string;
  /** Runs once per context. Return a promise to hold the first paint until a texture is there. */
  setup: (frame: Pick<Frame, "gl" | "set" | "canvas">) => Promise<void> | void;
  draw: (frame: Frame) => void;
};

/**
 * One full-canvas fragment shader. Without WebGL the canvas stays hidden (`data-ready` is never set) and whatever sits
 * behind it shows. It stops offscreen and in hidden tabs, and paints one still frame for reduced motion.
 * Keep `options` outside the component.
 */
export function useShader(options: Options) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const aim = { x: 0, y: 0 };
    const look = { x: 0, y: 0 };
    let render: ((time: number) => void) | undefined;
    let visible = false;
    let disposed = false;
    let raf = 0;
    let last = 0;
    let time = 0;
    let seen = -10;

    async function start() {
      if (!canvas) return;
      const gl = canvas.getContext("webgl", { antialias: false, powerPreference: "low-power" });
      if (!gl) return;
      const program = gl.createProgram();
      for (const [type, source] of [
        [gl.VERTEX_SHADER, corners],
        [gl.FRAGMENT_SHADER, options.fragment],
      ] as const) {
        const shader = gl.createShader(type);
        if (!shader) return;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
      // biome-ignore lint/correctness/useHookAtTopLevel: a WebGL call, not a hook
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, "at");
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

      const at = new Map<string, WebGLUniformLocation | null>();
      const samplers = /uniform sampler2D (\w+)/g;
      const units = new Set(Array.from(options.fragment.matchAll(samplers), (m) => m[1]));
      const set = (name: string, ...v: number[]) => {
        if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name));
        const place = at.get(name) ?? null;
        if (units.has(name)) gl.uniform1i(place, v[0] ?? 0);
        else if (v.length === 1) gl.uniform1f(place, v[0] ?? 0);
        else if (v.length === 2) gl.uniform2f(place, v[0] ?? 0, v[1] ?? 0);
        else gl.uniform4f(place, v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0);
      };
      await options.setup({ gl, set, canvas });
      if (disposed || gl.isContextLost()) return;
      render = (seconds) => {
        // Cap the work on large, dense screens. The art is halftone, so a softer pixel ratio does not show.
        const area = canvas.clientWidth * canvas.clientHeight;
        const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(3.4e6 / Math.max(1, area)));
        const width = Math.round(canvas.clientWidth * ratio);
        const height = Math.round(canvas.clientHeight * ratio);
        if (!width || !height) return;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          gl.viewport(0, 0, width, height);
        }
        set("size", width, height);
        set("look", look.x, look.y);
        set("time", seconds);
        options.draw({ gl, canvas, time: seconds, look, ratio, set });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        canvas.dataset.ready = "";
      };
      sync();
    }

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      // With no pointer to follow, look around slowly.
      const idle = time - seen > 6;
      const x = idle ? Math.sin(time * 0.42) * 0.62 : aim.x;
      const y = idle ? Math.sin(time * 0.31 + 1) * 0.34 : aim.y;
      const ease = 1 - Math.exp(-dt * (idle ? 1.6 : 7));
      look.x += (x - look.x) * ease;
      look.y += (y - look.y) * ease;
      render?.(time);
      raf = requestAnimationFrame(step);
    };
    function sync() {
      cancelAnimationFrame(raf);
      if (!render || document.hidden || !visible) return;
      if (still.matches) {
        look.x = 0;
        look.y = 0;
        render(0);
        return;
      }
      last = performance.now();
      raf = requestAnimationFrame(step);
    }
    const follow = (e: PointerEvent) => {
      seen = time;
      aim.x = (e.clientX / innerWidth - 0.5) * 2;
      aim.y = (e.clientY / innerHeight - 0.5) * 2;
    };
    const lost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      render = undefined;
      delete canvas.dataset.ready;
    };
    const resize = new ResizeObserver(sync);
    const visibility = new IntersectionObserver(
      ([entry]) => {
        visible = !!entry?.isIntersecting;
        sync();
      },
      { rootMargin: "20%" },
    );
    visibility.observe(canvas);
    resize.observe(canvas);
    addEventListener("pointermove", follow, { passive: true });
    addEventListener("pointerdown", follow, { passive: true });
    still.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", start);
    void start();
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resize.disconnect();
      visibility.disconnect();
      removeEventListener("pointermove", follow);
      removeEventListener("pointerdown", follow);
      still.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", start);
    };
  }, [options]);
  return ref;
}
