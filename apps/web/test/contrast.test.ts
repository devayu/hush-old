import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/** Reads the real tokens, so a colour that is too pale to read fails here before anyone has to notice it. */
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function tokens(selector: string): Record<string, string> {
  const block = css.slice(css.indexOf(`\n${selector} {`)).split("}")[0] ?? "";
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}

const light = tokens(":root");
const themes: Record<string, Record<string, string>> = { light, dark: { ...light, ...tokens(".dark") } };

function luminance(theme: Record<string, string>, name: string): number {
  let value = theme[name] ?? "";
  for (let ref = /^var\(--([\w-]+)\)$/.exec(value); ref; ref = /^var\(--([\w-]+)\)$/.exec(value)) {
    value = theme[ref[1] as string] ?? "";
  }
  if (value === "white") value = "#ffffff";
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`--${name} is not a plain colour: "${value}"`);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(theme: Record<string, string>, ink: string, paper: string): number {
  const [a, b] = [luminance(theme, ink), luminance(theme, paper)].sort((x, y) => y - x) as [number, number];
  return (a + 0.05) / (b + 0.05);
}

const SURFACES = ["background", "plate", "surface", "chrome", "elevated", "hover"];
const CONTROLS = ["background", "plate", "surface", "elevated"];
/** What is drawn, on what, and the least it needs (WCAG 2.2 AA). */
const PAIRS: [ink: string, papers: string[], least: number][] = [
  ["foreground", [...SURFACES, "secret", "revealed", "warning-subtle"], 4.5],
  ["foreground-2", SURFACES, 4.5],
  ["foreground-3", [...SURFACES, "revealed"], 4.5],
  ["accent-text", SURFACES, 4.5],
  ["warning-text", [...SURFACES, "revealed", "warning-subtle"], 4.5],
  ["destructive-text", [...SURFACES, "destructive-subtle"], 4.5],
  ["primary-foreground", ["primary", "destructive", "destructive-hover"], 4.5],
  ["frame", CONTROLS, 3],
  ["destructive", ["background", "plate", "elevated"], 3],
  ["warning", ["plate", "revealed", "warning-subtle"], 3],
  ["mark", ["plate", "surface", "hover"], 3],
  ["ring", SURFACES, 3],
];

describe.each(Object.keys(themes))("colours in %s", (name) => {
  const theme = themes[name] as Record<string, string>;
  test.each(PAIRS)("%s can be read on %j", (ink, papers, least) => {
    const weak = papers
      .filter((p) => ratio(theme, ink, p) < least)
      .map((p) => `${p} ${ratio(theme, ink, p).toFixed(2)}`);
    expect(weak).toEqual([]);
  });
});
