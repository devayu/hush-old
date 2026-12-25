import { SECRET_KEY_RE } from "./names";

type DotenvEntry = { key: string; value: string; line: number };

export class DotenvSerializeError extends Error {
  constructor(
    readonly key: string,
    message: string,
  ) {
    super(message);
    this.name = "DotenvSerializeError";
  }
}

/**
 * Parse a .env file into ordered entries. Supports `KEY=value`, `export KEY=value`,
 * single quotes and backticks (literal), double quotes (with \n, \r, \t, \", \\ and \$ escapes,
 * may span lines), and unquoted values with trailing ` # comment` stripped.
 * Validation of key names is left to the caller.
 */
export function parseDotenv(text: string): DotenvEntry[] {
  const out: DotenvEntry[] = [];
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let i = 0;
  let line = 1;
  const n = src.length;

  while (i < n) {
    // skip blank space at line start
    while (i < n && (src[i] === " " || src[i] === "\t")) i++;
    if (i >= n) break;
    if (src[i] === "\n") {
      i++;
      line++;
      continue;
    }
    if (src[i] === "#") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    const startLine = line;
    let lineEnd = src.indexOf("\n", i);
    if (lineEnd === -1) lineEnd = n;
    const eq = src.indexOf("=", i);
    if (eq === -1 || eq > lineEnd) {
      i = lineEnd;
      continue;
    }
    let key = src.slice(i, eq).trim();
    if (key.startsWith("export ")) key = key.slice(7).trim();
    i = eq + 1;
    while (i < n && (src[i] === " " || src[i] === "\t")) i++;

    let value = "";
    const q = src[i];
    if (q === '"' || q === "'" || q === "`") {
      i++;
      let closed = false;
      while (i < n) {
        const ch = src[i] as string;
        if (ch === q) {
          closed = true;
          i++;
          break;
        }
        if (ch === "\n") line++;
        if (q === '"' && ch === "\\" && i + 1 < n) {
          const nx = src[i + 1];
          const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\", $: "$" };
          if (nx !== undefined && nx in map) {
            value += map[nx];
            i += 2;
            continue;
          }
        }
        value += ch;
        i++;
      }
      if (!closed) {
        // unterminated quote: treat rest of the original line as the raw value
        value = src.slice(eq + 1, lineEnd).trim();
        i = lineEnd;
        line = startLine;
      } else {
        while (i < n && src[i] !== "\n") i++;
      }
    } else {
      let raw = src.slice(i, lineEnd);
      const hash = raw.search(/\s#/);
      if (hash !== -1) raw = raw.slice(0, hash);
      value = raw.trim();
      i = lineEnd;
    }
    if (key) out.push({ key, value, line: startLine });
  }
  return out;
}

/** The output is often run by a shell. A server that is not to be trusted must not get a command in as a key. */
function checkKey(key: string): void {
  if (!SECRET_KEY_RE.test(key)) {
    throw new DotenvSerializeError(key, "the API answered with a key name that is not allowed; nothing was written");
  }
}

/**
 * Serialize a KEY->value map to dotenv format.
 * Keys are sorted; values are double-quoted with `\n` as `\\n`, `\r` as `\\r` and `$` as `\\$`.
 * Refuses values containing `"` or `\\` so `@next/env` round-trips unambiguously.
 */
export function serializeDotenv(map: Record<string, string>, opts: { header?: string } = {}): string {
  const lines: string[] = [];
  if (opts.header) lines.push(opts.header);
  for (const key of Object.keys(map).sort()) {
    checkKey(key);
    const value = map[key] ?? "";
    if (value.includes('"') || value.includes("\\")) {
      throw new DotenvSerializeError(
        key,
        `cannot serialize ${key} as dotenv (value contains '"' or '\\\\'); use 'hush run' or '--format json'`,
      );
    }
    const escaped = value.replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\$/g, "\\$");
    lines.push(`${key}="${escaped}"`);
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

/**
 * Serialize a KEY->value map to POSIX shell `export KEY='value'` lines.
 * Keys are sorted; single quotes are escaped as `'\\''`.
 */
export function serializeShell(map: Record<string, string>, opts: { header?: string } = {}): string {
  const lines: string[] = [];
  if (opts.header) lines.push(opts.header);
  for (const key of Object.keys(map).sort()) {
    checkKey(key);
    const value = map[key] ?? "";
    const escaped = value.replace(/'/g, "'\\''");
    lines.push(`export ${key}='${escaped}'`);
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}
