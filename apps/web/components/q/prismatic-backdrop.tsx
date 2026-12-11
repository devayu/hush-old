"use client";

import { useTheme } from "next-themes";
import * as React from "react";
import { cn } from "@/lib/utils";

type Variant = "hero" | "ambient";

const VERTEX_SHADER = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * Optical prismatic caustic shader inspired by refracted studio light on frosted
 * ceramic and brushed titanium. Uses chromatic dispersion across a curved diagonal
 * light shaft, a cool lower-right atmospheric reflection, slow specular shimmer,
 * damped pointer tilt, and interleaved gradient noise dithering (zero 8-bit banding).
 */
const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;
uniform vec2 u_pointer;
uniform float u_theme;    // 0.0 = dark (smoked obsidian + titanium), 1.0 = light (satin ceramic + pearl)
uniform float u_ambient;  // 0.0 = hero (/login), 1.0 = ambient (dashboard shell)

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 renderDark(vec2 uv, float d, float s, float t, float pool, float ulShadow, float bottomBounce, float ambient) {
  vec3 baseShadow = vec3(0.036, 0.044, 0.056);  // #090b0e
  vec3 baseMid    = vec3(0.063, 0.075, 0.095);  // #101318
  vec3 warmEdge   = vec3(0.455, 0.320, 0.245);  // warm champagne-bronze dispersion
  vec3 specCore   = vec3(0.480, 0.515, 0.575);  // brushed titanium-pearl specular core
  vec3 coolDisp   = vec3(0.205, 0.310, 0.525);  // cool steel-sapphire edge
  vec3 poolBlue   = vec3(0.165, 0.275, 0.510);  // lower-right sapphire atmospheric wash

  float disp = 0.068 + 0.014 * sin(t * 0.72 + s * 1.7);
  float shimmer = 0.88 + 0.12 * sin(s * 3.1 - t * 1.1 + d * 4.5);

  float halo     = exp(-pow(d / 0.42, 2.0));
  float warmBand = exp(-pow((d - disp * 0.75) / 0.23, 2.0));
  float core     = exp(-pow((d + 0.012) / 0.115, 2.0)) * shimmer;
  float sheen    = exp(-pow((d + 0.004 - 0.018 * sin(s * 2.2 - t * 0.9)) / 0.052, 2.0));
  float coolBand = exp(-pow((d - disp * 2.35) / 0.30, 2.0));

  float gain = mix(1.0, 0.76, ambient);

  vec3 col = mix(baseMid, baseShadow, ulShadow * 0.85);
  col = mix(col, mix(baseMid, specCore * 0.55, 0.5), halo * 0.58 * gain);
  col += warmEdge * warmBand * 0.42 * gain;
  col += coolDisp * coolBand * 0.36 * gain;
  col += specCore * core * 0.44 * gain;
  col += vec3(0.76, 0.78, 0.84) * sheen * 0.16 * gain;
  col += poolBlue * pool * 0.58 * gain;
  col += vec3(0.12, 0.18, 0.30) * bottomBounce * 0.35 * gain;

  // Keep top-left reading region calm on ambient dashboard screens so heading contrast stays high.
  float calmMask = smoothstep(0.65, 0.0, length((uv - vec2(0.12, 0.88)) * vec2(1.1, 1.3)));
  col = mix(col, baseMid, calmMask * ambient * 0.32);

  return col;
}

vec3 renderLight(vec2 uv, float d, float s, float t, float pool, float ulShadow, float bottomBounce, float ambient) {
  vec3 baseShadow = vec3(0.735, 0.758, 0.802);  // cool architectural shadow (#bbc1cd)
  vec3 baseMid    = vec3(0.865, 0.880, 0.912);  // frosted satin ceramic (#dde0e9)
  vec3 warmPeach  = vec3(0.968, 0.842, 0.745);  // warm champagne-peach prism dispersion
  vec3 specPearl  = vec3(0.996, 0.986, 0.972);  // luminous pearl-white specular beam
  vec3 coolLav    = vec3(0.755, 0.800, 0.935);  // soft spectral periwinkle edge
  vec3 poolBlue   = vec3(0.565, 0.655, 0.890);  // lower-right periwinkle reflection

  float disp = 0.072 + 0.015 * sin(t * 0.72 + s * 1.7);
  float shimmer = 0.90 + 0.10 * sin(s * 3.1 - t * 1.1 + d * 4.5);

  float halo     = exp(-pow(d / 0.44, 2.0));
  float warmBand = exp(-pow((d - disp * 0.82) / 0.23, 2.0));
  float core     = exp(-pow((d + 0.010) / 0.125, 2.0)) * shimmer;
  float sheen    = exp(-pow((d + 0.002 - 0.018 * sin(s * 2.2 - t * 0.9)) / 0.058, 2.0));
  float coolBand = exp(-pow((d - disp * 2.25) / 0.31, 2.0));

  float strength = mix(1.0, 0.82, ambient);

  vec3 col = mix(baseMid, baseShadow, ulShadow * 0.75 * strength);
  col = mix(col, specPearl, halo * 0.46 * strength);
  col = mix(col, warmPeach, warmBand * 0.56 * strength);
  col = mix(col, coolLav, coolBand * 0.44 * strength);
  col = mix(col, specPearl, core * 0.64 * strength);
  col = mix(col, vec3(1.0, 0.995, 0.988), sheen * 0.34 * strength);
  col = mix(col, poolBlue, pool * 0.66 * strength);
  col = mix(col, vec3(0.68, 0.74, 0.91), bottomBounce * 0.38 * strength);

  // Keep upper-left calm for crisp text contrast on dashboard views.
  float calmMask = smoothstep(0.65, 0.0, length((uv - vec2(0.12, 0.88)) * vec2(1.1, 1.3)));
  col = mix(col, vec3(0.91, 0.925, 0.95), calmMask * ambient * 0.28);

  return col;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  float t = u_time * 0.14;
  vec2 m = (u_pointer - 0.5) * 0.055;

  // Diagonal light shaft sweeping from upper-center-right down toward mid-lower-left.
  vec2 n = normalize(vec2(0.74, -0.67));
  vec2 tang = vec2(0.67, 0.74);
  vec2 centered = (uv - vec2(0.36, 0.60) - m * 0.75) * vec2(min(aspect, 1.65) / 1.35, 1.0);

  float s = dot(centered, tang);
  float bend = 0.052 * sin(s * 2.5 + t * 0.85) + 0.022 * cos(s * 4.2 - t * 0.62);
  float d = dot(centered, n) + bend;

  // Lower-right cool periwinkle / sapphire reflection pool.
  vec2 poolCenter = vec2(0.90, 0.07) + vec2(0.035 * sin(t * 0.55), 0.028 * cos(t * 0.48)) - m * 0.9;
  float poolDist = length((uv - poolCenter) * vec2(1.05, 1.18));
  float pool = exp(-pow(poolDist / 0.56, 2.0));

  // Upper-left architectural studio shadow plane.
  float ulShadow = exp(-pow(length((uv - vec2(0.04, 0.94)) * vec2(0.95, 1.1)) / 0.58, 2.0));

  // Soft lower horizon light bounce.
  float bottomBounce = exp(-pow((uv.y - 0.02) / 0.22, 2.0)) * smoothstep(0.0, 0.85, uv.x);

  vec3 col;
  if (u_theme <= 0.001) {
    col = renderDark(uv, d, s, t, pool, ulShadow, bottomBounce, u_ambient);
  } else if (u_theme >= 0.999) {
    col = renderLight(uv, d, s, t, pool, ulShadow, bottomBounce, u_ambient);
  } else {
    vec3 darkCol = renderDark(uv, d, s, t, pool, ulShadow, bottomBounce, u_ambient);
    vec3 lightCol = renderLight(uv, d, s, t, pool, ulShadow, bottomBounce, u_ambient);
    col = mix(darkCol, lightCol, smoothstep(0.0, 1.0, u_theme));
  }

  // Sub-pixel interleaved gradient noise: eliminates 8-bit banding + adds satin mineral texture.
  float grain = ign(gl_FragCoord.xy) - 0.5;
  col += grain * (2.6 / 255.0);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

/**
 * Full-viewport fixed WebGL prismatic caustic backdrop with a pure-CSS fallback
 * underneath (zero SSR flash, graceful degradation if WebGL is unavailable).
 * Respects `prefers-reduced-motion: reduce` by rendering a single balanced still frame.
 */
export function PrismaticBackdrop({ variant = "ambient", className }: { variant?: Variant; className?: string }) {
  const { resolvedTheme } = useTheme();
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = React.useState(false);

  const targetThemeRef = React.useRef(resolvedTheme === "light" ? 1 : 0);
  const redrawRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    targetThemeRef.current = resolvedTheme === "light" ? 1 : 0;
    redrawRef.current?.();
  }, [resolvedTheme]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;

    const opts: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    };
    const gl = (canvas.getContext("webgl2", opts) ?? canvas.getContext("webgl", opts)) as WebGLRenderingContext | null;
    if (!gl) return;

    let program: WebGLProgram | null = null;
    let buffer: WebGLBuffer | null = null;
    let uResolution: WebGLUniformLocation | null = null;
    let uTime: WebGLUniformLocation | null = null;
    let uPointer: WebGLUniformLocation | null = null;
    let uTheme: WebGLUniformLocation | null = null;
    let uAmbient: WebGLUniformLocation | null = null;

    const initPipeline = (): boolean => {
      program = createProgram(gl);
      if (!program) return false;
      buffer = gl.createBuffer();
      if (!buffer) return false;

      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

      const posLoc = gl.getAttribLocation(program, "a_pos");
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      uResolution = gl.getUniformLocation(program, "u_resolution");
      uTime = gl.getUniformLocation(program, "u_time");
      uPointer = gl.getUniformLocation(program, "u_pointer");
      uTheme = gl.getUniformLocation(program, "u_theme");
      uAmbient = gl.getUniformLocation(program, "u_ambient");
      return true;
    };

    if (!initPipeline()) return;

    const ambientVal = variant === "ambient" ? 1 : 0;
    let currentTheme = targetThemeRef.current;
    const pointer = { x: 0.5, y: 0.5 };
    const pointerTarget = { x: 0.5, y: 0.5 };
    let elapsed = 0;
    let lastTs = 0;
    let rafId = 0;
    let contextLost = false;
    let firstFrameDrawn = false;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      // 0.75x scale keeps ceramic grain crisp while cutting fragment cost ~2x.
      const scale = dpr * 0.75;
      const w = Math.max(1, Math.floor(window.innerWidth * scale));
      const h = Math.max(1, Math.floor(window.innerHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const draw = () => {
      if (contextLost || !program) return;
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGLRenderingContext.useProgram is a WebGL API call, not a React hook.
      gl.useProgram(program);
      gl.uniform2f(uResolution, canvas.width, canvas.height);
      gl.uniform1f(uTime, elapsed);
      gl.uniform2f(uPointer, pointer.x, pointer.y);
      gl.uniform1f(uTheme, currentTheme);
      gl.uniform1f(uAmbient, ambientVal);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!firstFrameDrawn) {
        firstFrameDrawn = true;
        setReady(true);
      }
    };

    const tick = (ts: number) => {
      rafId = 0;
      if (document.hidden || contextLost) return;

      const dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.1) : 0;
      lastTs = ts;

      const targetTheme = targetThemeRef.current;
      if (reducedMotion) {
        currentTheme = targetTheme;
        pointer.x = 0.5;
        pointer.y = 0.5;
        draw();
        return;
      }

      elapsed += dt;
      // Smooth 320ms theme crossfade + gentle damped cursor parallax.
      const themeStep = 1 - Math.exp(-dt * 9.5);
      currentTheme += (targetTheme - currentTheme) * themeStep;
      if (Math.abs(targetTheme - currentTheme) < 0.001) currentTheme = targetTheme;

      const ptrStep = 1 - Math.exp(-dt * 3.8);
      pointer.x += (pointerTarget.x - pointer.x) * ptrStep;
      pointer.y += (pointerTarget.y - pointer.y) * ptrStep;

      draw();
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (rafId || document.hidden || contextLost) return;
      lastTs = 0;
      if (reducedMotion) {
        currentTheme = targetThemeRef.current;
        draw();
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    const stop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    redrawRef.current = () => {
      if (reducedMotion) {
        currentTheme = targetThemeRef.current;
        draw();
      } else {
        start();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (reducedMotion || e.pointerType === "touch") return;
      pointerTarget.x = e.clientX / Math.max(window.innerWidth, 1);
      pointerTarget.y = 1 - e.clientY / Math.max(window.innerHeight, 1);
    };

    const onPointerLeave = () => {
      pointerTarget.x = 0.5;
      pointerTarget.y = 0.5;
    };

    const onResize = () => {
      resize();
      draw();
    };

    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      stop();
      start();
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      stop();
      setReady(false);
    };

    const onContextRestored = () => {
      contextLost = false;
      firstFrameDrawn = false;
      if (initPipeline()) {
        resize();
        start();
      }
    };

    resize();
    start();

    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    motionQuery.addEventListener("change", onMotionChange);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    return () => {
      redrawRef.current = null;
      stop();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      motionQuery.removeEventListener("change", onMotionChange);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
    };
  }, [variant]);

  return (
    <div
      aria-hidden="true"
      data-prism-variant={variant}
      className={cn(
        "prism-fallback pointer-events-none fixed inset-0 z-0 overflow-hidden select-none",
        variant === "ambient" && "prism-fallback-ambient",
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        className={cn(
          "block size-full transition-opacity duration-300 motion-reduce:transition-none",
          ready ? "opacity-100" : "opacity-0",
        )}
      />
    </div>
  );
}
