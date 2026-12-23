"use client";

import { calm, type Frame, texture, useShader } from "@/components/q/use-shader";

/** The wordmark in square pixels, 5 wide and 9 tall a letter with a 1 pixel gap. */
const letters: Record<string, string[]> = {
  h: ["#....", "#....", "#....", "####.", "#...#", "#...#", "#...#", "#...#", "#...#"],
  u: [".....", ".....", ".....", "#...#", "#...#", "#...#", "#...#", "#...#", ".####"],
  s: [".....", ".....", ".....", ".####", "#....", ".###.", "....#", "....#", "####."],
};

const fragment = `
precision highp float;
uniform vec2 size, look;
uniform vec4 calmA, calmB;
uniform float time, cell;
uniform sampler2D word;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2. + a.y * a.y * .75); }
float bayer4(vec2 a) { return bayer2(.5 * a) * .25 + bayer2(a); }
// Boxes around the text. Stars stay out of them.
float quiet(vec2 p) {
  vec2 a = step(calmA.xy, p) * step(p, calmA.zw), b = step(calmB.xy, p) * step(p, calmB.zw);
  return (1. - a.x * a.y) * (1. - b.x * b.y);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
}

// Four inks, dithered between neighbours.
vec3 ink(float v, vec2 c) {
  vec3 night = vec3(0., 3., 46.) / 255., deep = vec3(5., 14., 122.) / 255.;
  vec3 cobalt = vec3(16., 37., 223.) / 255., pale = vec3(238., 243., 255.) / 255.;
  float s = clamp(v, 0., .9999) * 3.;
  float up = step(bayer4(c) + .03, fract(s));
  float n = floor(s) + up;
  return n < .5 ? night : n < 1.5 ? deep : n < 2.5 ? cobalt : pale;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 c = floor(p / cell);
  vec2 n = floor(size / cell);

  // The planet: a wide limb across the lower part, drifting against the pointer.
  float radius = max(n.x * 1.7, n.y * 1.1);
  float top = n.y * .82 + look.y * 3.;
  vec2 heart = vec2(n.x * .5 - look.x * 6., top + radius);
  vec2 ray = c - heart;
  float d = length(ray) - radius;
  float sun = n.x * (.5 + look.x * .34 + .05 * sin(time * .11));
  float away = (c.x - sun) / n.x;
  float beam = 1. / (1. + away * away * 22.);

  float v = 0.;
  if (d > 0.) {
    float air = d / n.y;
    v = .5 * beam * exp(-air * 6.) + .3 * exp(-air * 26.) + .6 * beam * exp(-air * 120.);
    v += .1 * noise(c * .021 + vec2(time * .02, 0.)) * smoothstep(.75, .1, air);
    vec2 far = c + floor(look * 2.);
    float h = hash(far);
    if (h > .9965 && v < .4 && quiet(p) > .5) v = .34 + .66 * step(.3, fract(hash(far + 3.) + time * .14));
  } else {
    float deep = -d / n.y;
    vec2 land = vec2(ray.x / n.x * 9. + time * .035, deep * 34.);
    float clouds = noise(land) * .6 + noise(land * 2.7 + 9.) * .4;
    v = (.95 * beam + .2) * exp(-deep * 26.) + clouds * .3 * beam * exp(-deep * 5.);
  }

  // hush, standing just past the horizon.
  float unit = max(2., floor(n.x * (size.x > size.y ? .66 : .86) / 23.));
  vec2 origin = floor(vec2((n.x - 23. * unit) * .5 + look.x * 3., top - 9.4 * unit + look.y * 1.5));
  vec2 g = (c - origin) / unit;
  if (d > 0. && g.x >= 0. && g.x < 23. && g.y >= 0. && g.y < 9.) {
    float on = texture2D(word, (floor(g) + .5) / vec2(32., 16.)).r;
    if (on > .5) {
      float rise = g.y / 9.;
      v = mix(.52, 1.1, smoothstep(.0, .6, rise)) * (.8 + .4 * beam);
    }
  }

  // The page above breaks into blocks of night.
  vec2 b = floor(p / (cell * 3.));
  float depth = (b.y + .5) / 9.;
  float shown = step(hash(b) * .9, depth);
  gl_FragColor = vec4(ink(v, c) * shown, shown);
}`;

const options = {
  fragment,
  setup({ gl, set }: Pick<Frame, "gl" | "set">) {
    const bitmap = new ImageData(32, 16);
    Array.from("hush").forEach((letter, i) => {
      letters[letter]?.forEach((row, y) => {
        Array.from(row).forEach((dot, x) => {
          if (dot === "#") bitmap.data.fill(255, (y * 32 + i * 6 + x) * 4, (y * 32 + i * 6 + x) * 4 + 4);
        });
      });
    });
    texture({ gl, set }, 0, "word", bitmap, gl.NEAREST);
  },
  draw({ canvas, ratio, set }: Frame) {
    set("cell", Math.round((canvas.clientWidth < 700 ? 2 : 4) * ratio));
    calm(canvas, ratio, set);
  },
};

/** The view the astronaut has: the word hush on the horizon of a dithered planet. The sun follows the pointer. */
export function Space() {
  const ref = useShader(options);
  return (
    <div aria-hidden="true" className="absolute inset-0">
      <canvas ref={ref} className="size-full opacity-0 data-ready:opacity-100 forced-colors:hidden" />
    </div>
  );
}
