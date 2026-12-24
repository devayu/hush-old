"use client";

import Image from "next/image";
import { calm, type Frame, texture, useShader } from "@/components/q/use-shader";
import portrait from "../login/hush-astronaut.webp";
import { lens } from "../login/visor";

/*
 * The portrait is flat halftone on plain cobalt, so bending it leaves no seams. Every point gets a depth: the helmet is a
 * dome, the hand sits in front of it, the shoulders stay put. Moving points by depth turns the head to the pointer.
 */
const fragment = `
precision highp float;
uniform vec2 size, look, cursor;
uniform vec4 box, calmA, calmB;
uniform float time, block, ground;
uniform sampler2D art;
uniform sampler2D visor;

const vec2 ART = vec2(1086., 1448.);
const vec3 COBALT = vec3(16., 37., 223.) / 255.;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2. + a.y * a.y * .75); }
float bayer4(vec2 a) { return bayer2(.5 * a) * .25 + bayer2(a); }

// Boxes around the text. Stars stay out of them.
float quiet(vec2 p) {
  vec2 a = step(calmA.xy, p) * step(p, calmA.zw), b = step(calmB.xy, p) * step(p, calmB.zw);
  return (1. - a.x * a.y) * (1. - b.x * b.y);
}

float segment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.));
}

// The planet ahead of the astronaut, on a convex lens. Same scene as the footer.
vec4 reflection(vec2 src) {
  vec2 cell = floor((src / 2. - vec2(80., 115.)) / 2.);
  vec2 n = (cell - vec2(95., 75.)) / vec2(155., 123.);
  float nz = sqrt(max(0., 1. - dot(n, n)));
  vec3 r = vec3(2. * n * nz, 2. * nz * nz - 1.);
  float tilt = .24 + .085 * sin(time * .31) + look.x * .3;
  float pitch = .47 + .035 * cos(time * .44) - look.y * .2;
  float cy = sqrt(max(0., 1. - tilt * tilt - pitch * pitch));
  float glint = -.3 + .1 * sin(time * .33) + look.x * .6;
  float depth = r.x * tilt + r.y * cy + r.z * pitch - .61;
  float glow = 1. / (1. + abs(depth) * 18.);
  float sun = 1. / (1. + (r.x - glint) * (r.x - glint) * 26.);
  float light = (.46 + sun * .8) * glow + (depth > 0. ? .16 * (1. - depth * 2.) : 0.);
  float ink = clamp((light - bayer4(cell) - .075) * 48. + .5, 0., 1.);
  if (depth < -.12) ink = max(ink, step(.988, hash(cell)) * step(.25, fract(hash(cell + 7.) + time * .12)));
  float alpha = ink * min(1., .4 + light * .7) + (1. - ink) * .47 * nz * (1. - glow);
  return vec4(vec3(238. * ink, 6. + 241. * ink, 91. + 164. * ink) / 255., alpha);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 q = (p - box.xy) / box.zw * ART;

  // Lean from the neck, then turn.
  float neck = smoothstep(1180., 760., q.y);
  vec2 arm = q - vec2(543., 1060.);
  float lean = look.x * .06 * neck;
  vec2 shift = vec2(-arm.y, arm.x) * lean;
  vec2 dome = (q - vec2(543., 500.)) / vec2(500., 480.);
  float head = max(0., 1. - dot(dome, dome));
  float hand = smoothstep(300., 70., segment(q, vec2(543., 700.), vec2(520., 1080.)));
  float near = mix(head, 1.05, hand);
  shift += look * vec2(92., 56.) * near;
  shift += look * vec2(-14., -4.) * smoothstep(860., 1300., q.y) * (1. - hand);
  shift.y += sin(time * 1.15) * 5. * smoothstep(1448., 900., q.y);
  vec2 src = q - shift;
  vec2 uv = src / ART;

  vec3 color = COBALT;
  float inside = step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.);

  // Square blocks drift in from two corners and gather around the pointer.
  vec2 cell = floor(p / block);
  vec2 mid = (cell + .5) * block;
  vec2 w = mid / size;
  float wave = sin(cell.x * .09 + time * .4) + cos(cell.y * .13 - time * .4) + sin((cell.x + cell.y) * .17 + time * .4);
  float edge = min((1. - w.x) + .75 * w.y, w.x + .75 * (1. - w.y));
  float grain = hash(cell);
  float density = clamp(1. - edge * 2.3 + wave * .085, 0., 1.) * step(grain * .42, 1. - edge * 2.3 + wave * .085);
  color = mix(color, wave > 0. ? vec3(.18, .33, 1.) : vec3(0., 0., .34), density * (wave > 0. ? .6 : .2));
  float nearby = 1. - length(mid - cursor) / (block * 13.);
  color = mix(color, vec3(1.), step(grain, nearby * 1.1) * nearby * .22);

  // Stars sit a little behind.
  vec2 field = floor((p + look * block * 1.6) / (block * .5));
  float star = step(.9982, hash(field + 31.)) * quiet(p);
  color = mix(color, vec3(1.), star * (.35 + .65 * step(.35, fract(hash(field) + time * .16))));

  if (inside > 0.) {
    // Break the cropped sides and the bottom of the portrait into blocks.
    vec2 m = (mid - box.xy) / box.zw * ART;
    float side = min(m.x, ART.x - m.x) / 250. + smoothstep(1010., 820., m.y);
    float floorEdge = (ART.y * ground - m.y) / 260.;
    float keep = min(side, floorEdge) + .05 * wave;
    if (keep > .06 + grain * .9) {
      color = mix(color, vec3(1.), texture2D(art, uv).r);
      // Hide the field and stars inside the suit.
      float body = smoothstep(1.02, .98, length((src - vec2(540., 520.)) / vec2(478., 482.)));
      body = max(body, smoothstep(840., 900., src.y) * smoothstep(0., 60., src.x) * smoothstep(1086., 1020., src.x));
      color = mix(color, mix(COBALT, vec3(1.), texture2D(art, uv).r), body);
      vec4 seen = reflection(src);
      color = mix(color, seen.rgb, seen.a * texture2D(visor, uv).r);
    }
  }
  gl_FragColor = vec4(color, 1.);
}`;

const pointer = { x: -9999, y: -9999 };

const options = {
  fragment,
  async setup({ gl, set, canvas }: Pick<Frame, "gl" | "set" | "canvas">) {
    const image = canvas.parentElement?.querySelector("img");
    if (!image) return;
    await image.decode().catch(() => undefined);
    texture({ gl, set }, 0, "art", image);
    const mask = document.createElement("canvas");
    mask.width = 543;
    mask.height = 724;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fill(new Path2D(lens));
    texture({ gl, set }, 1, "visor", mask);
  },
  draw({ canvas, ratio, set }: Frame) {
    const frame = canvas.getBoundingClientRect();
    const art = canvas.parentElement?.querySelector("img")?.getBoundingClientRect();
    if (!art) return;
    set("box", (art.x - frame.x) * ratio, (art.y - frame.y) * ratio, art.width * ratio, art.height * ratio);
    set("cursor", (pointer.x - frame.x) * ratio, (pointer.y - frame.y) * ratio);
    set("block", 10 * ratio);
    calm(canvas, ratio, set);
    // Where the portrait has to have dissolved by: the bottom of the canvas or of the portrait.
    set("ground", Math.min(1, (frame.bottom - art.y) / art.height));
  },
};

/** Fills the nearest positioned parent. `className` places the portrait; the canvas redraws it in the same spot. */
export function Astronaut({ className }: { className: string }) {
  const ref = useShader(options);
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 overflow-hidden"
      ref={(node) => {
        if (!node) return;
        const move = (e: PointerEvent) => {
          pointer.x = e.pointerType === "mouse" ? e.clientX : -9999;
          pointer.y = e.clientY;
        };
        addEventListener("pointermove", move, { passive: true });
        return () => removeEventListener("pointermove", move);
      }}
    >
      <Image
        src={portrait}
        alt=""
        preload
        sizes="(min-width: 64rem) 56vw, 100vw"
        className={`portrait-fade absolute max-w-none mix-blend-lighten forced-colors:mix-blend-normal ${className}`}
      />
      <canvas ref={ref} className="absolute inset-0 size-full opacity-0 data-ready:opacity-100 forced-colors:hidden" />
    </div>
  );
}
