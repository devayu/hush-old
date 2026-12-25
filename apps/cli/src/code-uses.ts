import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { repoRoot, runGit } from "./git";

const CODE = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte", ".astro"]);
/** Files whose words never prove that a key is used. */
const NOT_PROOF = new Set([".md", ".mdx", ".lock", ".map", ".svg"]);
/** Made by tools. Skipped even when git has them. */
export const SKIPPED_DIRS = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "venv",
  "__pycache__",
]);
const TEST_FILE =
  /(^|\/)(__tests__|__mocks__|tests?|e2e|cypress)\/|\.(test|spec|stories|e2e)\.[a-z]+$|\.d\.[cm]?ts$|\.min\.js$/;
const MAX_BYTES = 1_048_576;

/** Set by the runtime, the framework or the host, so nobody keeps them in hush. */
const PROVIDED =
  /^(NODE_ENV|PORT|HOST|CI|TZ|HOME|PATH|PWD|USER|SHELL|LANG|TERM|TMPDIR|TEMP|EDITOR|NO_COLOR|FORCE_COLOR|MODE|DEV|PROD|SSR|BASE_URL|NEXT_RUNTIME|NEXT_PHASE|NETLIFY|VERCEL|(NEXT_PUBLIC_|VITE_|NUXT_ENV_)?VERCEL_[A-Z_]+|(GITHUB|RUNNER|RAILWAY|FLY|RENDER|CF_PAGES|AWS_LAMBDA|HUSH|XDG|NPM_CONFIG)_[A-Z0-9_]+)$/;

type Place = { file: string; line: number };
export type Uses = {
  /** Keys the code needs, and the first places that do. */
  needed: Map<string, Place[]>;
  /** Keys the code can do without: it has a default or only checks if they are there. */
  optional: Set<string>;
  /** Some name is put together while the code runs. */
  dynamic: boolean;
  /** Whether any file of the project has this word in it. */
  mentions: (key: string) => boolean;
};

const ENV = String.raw`(?:process|Bun|import\.meta)\s*(?:\?\.|\.)\s*env`;
const NAME = "[A-Z_][A-Z0-9_]*";
const READ = new RegExp(
  String.raw`\b${ENV}\s*(?:(?:\?\.|\.)\s*(${NAME})\b|(?:\?\.)?\[\s*["'\`](${NAME})["'\`]\s*\])|\bDeno\.env\.get\(\s*["'\`](${NAME})["'\`]\s*\)`,
  "g",
);
const DYNAMIC = new RegExp(String.raw`\b${ENV}\s*(?:\?\.)?\[\s*[^"'\`\s]`);
const UNPACKED = new RegExp(String.raw`\{([^{}]*)\}\s*=\s*${ENV}\b(?!\s*(?:\.|\?\.|\[))`, "g");
const SVELTE = /\bimport\s*\{([^}]*)\}\s*from\s*["']\$env\/static\/(?:private|public)["']/g;

/** Finds which environment variables the code in `dir` reads. The code never leaves this computer. */
export function findUses(dir: string): Uses {
  const needed = new Map<string, Place[]>();
  const optional = new Set<string>();
  const texts: string[] = [];
  let dynamic = false;

  for (const file of listFiles(dir)) {
    const text = readText(join(dir, file));
    if (text === null) continue;
    if (!NOT_PROOF.has(extname(file)) && !/^\.env|\/\.env/.test(file)) texts.push(text);
    if (!CODE.has(extname(file)) || TEST_FILE.test(file)) continue;
    const code = withoutComments(text);
    dynamic ||= DYNAMIC.test(code);
    const seen = (key: string, at: number, canMiss: boolean) => {
      if (PROVIDED.test(key)) return;
      if (canMiss) return optional.add(key);
      const line = code.slice(0, at).split("\n").length;
      needed.set(key, [...(needed.get(key) ?? []), { file, line }]);
    };
    for (const m of code.matchAll(READ)) {
      const key = m[1] ?? m[2] ?? m[3] ?? "";
      const after = code.slice(m.index + m[0].length, m.index + m[0].length + 200);
      if (/^\s*=(?!=)/.test(after)) continue; // set here, not read
      seen(key, m.index, canBeMissing(code.slice(Math.max(0, m.index - 40), m.index), after));
    }
    for (const m of [...code.matchAll(UNPACKED), ...code.matchAll(SVELTE)]) {
      for (const part of (m[1] ?? "").split(",")) {
        const key = part.trim().match(new RegExp(`^${NAME}`))?.[0];
        if (key) seen(key, m.index, /=/.test(part));
      }
    }
  }
  return { needed, optional, dynamic, mentions: (key) => texts.some((text) => hasWord(text, key)) };
}

function canBeMissing(before: string, after: string): boolean {
  if (/!\s*$/.test(before)) return !/^[\s\S]{0,120}?\bthrow\b/.test(after);
  if (/^\s*(\?\?|\|\||&&|[!=]==?|\?(?!\.))/.test(after)) return true;
  if (/\btypeof\s+$/.test(before)) return true;
  return /\bif\s*\(\s*$/.test(before) && /^\s*\)/.test(after);
}

function hasWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (!/[A-Z0-9_]/.test(text[at - 1] ?? "") && !/[A-Z0-9_]/.test(text[at + word.length] ?? "")) return true;
  }
  return false;
}

/** Blanks whole-line comments, so the line numbers stay right. */
function withoutComments(text: string): string {
  return text
    .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

function listFiles(dir: string): string[] {
  const skipped = (file: string) => file.split("/").some((part) => SKIPPED_DIRS.has(part));
  if (repoRoot(dir)) {
    const res = runGit(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], dir);
    if (res?.exitCode === 0) return [...new Set(res.stdout.split("\0"))].filter((file) => file && !skipped(file));
  }
  const files: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !SKIPPED_DIRS.has(entry.name)) walk(path);
      } else if (entry.isFile()) files.push(path);
    }
  };
  walk("");
  return files;
}

function readText(path: string): string | null {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    const text = readFileSync(path, "utf8");
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}
