import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * A repo's own settings can name programs for git to run, and a clone can carry a second repo as plain files. hush
 * looks into folders that other people made, so none of that may run: no monitor, hook, signature check or fetch.
 */
const SAFE = [
  "core.fsmonitor=false",
  "core.hooksPath=/dev/null",
  "log.showSignature=false",
  "safe.bareRepository=explicit",
];
const NO_FETCH = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };

/** Null when git is missing or took too long. */
export function runGit(args: string[], cwd: string, timeout = 10_000): { exitCode: number; stdout: string } | null {
  try {
    const res = spawnSync("git", [...SAFE.flatMap((setting) => ["-c", setting]), ...args], {
      cwd,
      env: { ...process.env, ...NO_FETCH },
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
      timeout,
      maxBuffer: 64 * 1024 * 1024,
    });
    return res.error || res.status === null ? null : { exitCode: res.status, stdout: res.stdout };
  } catch {
    return null;
  }
}

/** The folder of the repo that `dir` is in. A repo that says it belongs to another folder doesn't count. */
export function repoRoot(dir: string): string | null {
  const top = runGit(["rev-parse", "--show-toplevel"], dir);
  if (top?.exitCode !== 0) return null;
  try {
    const root = realpathSync(top.stdout.replace(/\r?\n$/, ""));
    return toPosixRelative(root, realpathSync(dir)).startsWith("../") ? null : root;
  } catch {
    return null;
  }
}

export function toPosixRelative(from: string, to: string): string {
  const rel = relative(from, to);
  return sep === "/" ? rel : rel.split(sep).join("/");
}

export function isIgnored(root: string, rel: string): boolean {
  return runGit(["check-ignore", "-q", "--", rel], root)?.exitCode === 0;
}

/** Which of these files git has ever recorded, on any branch. Such a file is in every clone. */
export function everCommitted(root: string, rels: string[]): Set<string> {
  const literal = rels.map((rel) => `:(top,literal)${rel}`);
  const tracked = runGit(["ls-files", "-z", "--", ...literal], root)?.stdout ?? "";
  const past = runGit(["log", "--all", "--format=", "--name-only", "-z", "--", ...literal], root)?.stdout ?? "";
  // The log starts each commit on a new line.
  const seen = new Set([...tracked.split("\0"), ...past.split("\0").flatMap((s) => [s, s.replace(/^\n+/, "")])]);
  return new Set(rels.filter((rel) => seen.has(rel)));
}

/** True for a link, also when it leads nowhere. Writing to one changes a file somewhere else, and a repo can bring one. */
export const isLink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/** One line of `.gitignore` that means this file and nothing else. */
const pattern = (rel: string) =>
  rel
    .replace(/[\\*?[\]]/g, "\\$&")
    .replace(/^[#!]/, "\\$&")
    .replace(/\p{Cc}/gu, "?");

/** False when `.gitignore` is a link: then nothing was written. git itself doesn't read such a file either. */
export function addToGitignore(root: string, rels: string[]): boolean {
  const path = join(root, ".gitignore");
  if (isLink(path)) return false;
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  const gap = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  writeFileSync(path, `${existing}${gap}${rels.map(pattern).join("\n")}\n`);
  return true;
}
