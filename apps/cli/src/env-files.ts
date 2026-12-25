import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { isValidSecretKey, isValidSecretValue, parseDotenv } from "@hush/shared";

/** The files that belong to an environment. In a conflict the later one wins, as in Next.js, Vite and Bun. */
const FILES: Record<string, string[]> = {
  dev: [".env", ".env.development", ".env.local", ".env.development.local"],
  staging: [".env.staging", ".env.staging.local"],
  prod: [".env.production", ".env.production.local"],
};
const EXAMPLE = /^\.env(\.[a-z]+)?\.(example|sample|template|dist)$/;
const MAX_BYTES = 1_048_576;
/** Written into env files by other tools, for this computer and a short time. */
const NOT_SECRETS = new Set(["VERCEL_OIDC_TOKEN"]);

export type EnvFile = {
  name: string;
  env: string;
  values: Map<string, string>;
  /** Lines that were not taken, and why. Never the text of the line: it can be half of a value. */
  leftOut: { why: string; what: string }[];
  /** To see later if someone changed the file in the meantime. */
  hash: string;
};
type Conflict = { key: string; files: string[] };
/** What all files of one environment say together. */
export type EnvSet = { env: string; files: EnvFile[]; values: Map<string, string>; conflicts: Conflict[] };
export type EnvFolder = {
  sets: EnvSet[];
  /** Key names from `.env.example` and the like. */
  examples: string[];
  /** Env files that were not read. */
  skipped: { name: string; why: string }[];
};

/** Reads the env files directly in `dir`. Nothing is sent anywhere. */
export function readEnvFolder(dir: string): EnvFolder {
  const names = readdirSync(dir).filter((name) => name === ".env" || name.startsWith(".env."));
  const envOf = new Map(Object.entries(FILES).flatMap(([env, files]) => files.map((f) => [f, env] as const)));
  const skipped: EnvFolder["skipped"] = [];
  const examples = new Set<string>();
  const files = new Map<string, EnvFile>();

  for (const name of names.sort()) {
    const env = envOf.get(name);
    const isExample = EXAMPLE.test(name);
    if (!env && !isExample) {
      if (isFile(dir, name)) skipped.push({ name, why: "no environment has that name" });
      continue;
    }
    const text = readText(dir, name);
    if (typeof text !== "string") {
      if (text) skipped.push({ name, why: text.why });
    } else if (isExample) {
      for (const { key } of parseDotenv(text)) if (isValidSecretKey(key)) examples.add(key);
    } else if (env) {
      files.set(name, readFile(name, env, text));
    }
  }

  const sets: EnvSet[] = [];
  for (const [env, order] of Object.entries(FILES)) {
    const found = order.flatMap((name) => files.get(name) ?? []);
    if (found.length > 0) sets.push(combine(env, found));
  }
  return { sets, examples: [...examples], skipped };
}

export const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** Settles a conflict in favour of one file. */
export function choose(set: EnvSet, keys: string[], fileName: string): void {
  const file = set.files.find((f) => f.name === fileName);
  for (const key of keys) {
    const value = file?.values.get(key);
    if (value !== undefined) set.values.set(key, value);
  }
}

/** Keys whose value names another key of the same environment, as in `postgres://$DB_HOST/app`. */
export function builtFromOthers(set: EnvSet): string[] {
  return [...set.values].flatMap(([key, value]) =>
    [...value.matchAll(/\$\{?([A-Z_][A-Z0-9_]*)/g)].some(([, name = ""]) => name !== key && set.values.has(name))
      ? [key]
      : [],
  );
}

function combine(env: string, files: EnvFile[]): EnvSet {
  const values = new Map<string, string>();
  const holders = new Map<string, string[]>();
  for (const file of files) {
    for (const [key, value] of file.values) {
      values.set(key, value);
      holders.set(key, [...(holders.get(key) ?? []), file.name]);
    }
  }
  const differs = (key: string) => new Set(files.flatMap((f) => f.values.get(key) ?? [])).size > 1;
  const conflicts = [...holders].flatMap(([key, names]) => (differs(key) ? [{ key, files: names }] : []));
  return { env, files, values, conflicts };
}

function readFile(name: string, env: string, text: string): EnvFile {
  const values = new Map<string, string>();
  const leftOut: EnvFile["leftOut"] = [];
  for (const { key, value, line } of parseDotenv(text)) {
    if (!isValidSecretKey(key)) {
      const why = /^HUSH_/.test(key) ? "belongs to hush itself" : "isn't a name hush can keep (A-Z, 0-9 and _)";
      leftOut.push({ what: `line ${line}`, why });
    } else if (NOT_SECRETS.has(key)) leftOut.push({ what: key, why: "expires within a day" });
    else if (value === "") leftOut.push({ what: key, why: "is empty" });
    else if (!isValidSecretValue(value)) leftOut.push({ what: key, why: "is larger than 64 KB" });
    else if (value.startsWith("encrypted:")) leftOut.push({ what: key, why: "is encrypted by dotenvx" });
    else if (/-----BEGIN /.test(value) && !/-----END /.test(value)) {
      leftOut.push({ what: key, why: "goes over several lines without quotes" });
    } else {
      values.set(key, value);
      continue;
    }
    // The last line for a key counts, also when it can't be used.
    values.delete(key);
  }
  return { name, env, values, leftOut, hash: hashOf(text) };
}

function isFile(dir: string, name: string): boolean {
  try {
    return lstatSync(join(dir, name)).isFile();
  } catch {
    return false;
  }
}

/** The text, or why it can't be used, or null when there is nothing to say about it. */
function readText(dir: string, name: string): string | { why: string } | null {
  const path = join(dir, name);
  try {
    const link = lstatSync(path).isSymbolicLink();
    // A repo can bring a link to any file of yours.
    if (link && relative(realpathSync(dir), realpathSync(path)).startsWith("..")) {
      return { why: "it links to a file outside this folder" };
    }
    if (!link && !lstatSync(path).isFile()) return null;
    if (lstatSync(realpathSync(path)).size > MAX_BYTES) return { why: "it is larger than 1 MB" };
    const text = readFileSync(path, "utf8");
    return text.includes("\0") ? { why: "it isn't plain UTF-8 text" } : text;
  } catch {
    return { why: "it can't be read" };
  }
}
