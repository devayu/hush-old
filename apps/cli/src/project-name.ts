import { readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { RESERVED_PROJECT_SLUGS } from "@hush/shared";
import { repoRoot, runGit } from "./git";

/** A name for the project in `dir`: the git remote, else `package.json`, else the folder. */
export function suggestName(dir: string): string {
  const here = realpathSync(dir);
  const root = repoRoot(here);
  const top = root ?? here;
  const remote = root ? runGit(["remote", "get-url", "origin"], root)?.stdout.trim() : "";
  const name = slugify(basename((remote ?? "").replace(/\.git\/?$/, ""))) || packageName(top) || slugify(basename(top));
  // Every app of a monorepo has the same remote.
  return slugify(root && root !== here ? `${name}-${basename(here)}` : name) || "app";
}

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 59)
    .replace(/^-+|-+$/g, "");
  return RESERVED_PROJECT_SLUGS.includes(slug) ? `${slug}-app` : slug;
}

function packageName(dir: string): string {
  return slugify((readPackage(dir)?.name ?? "").replace(/^@[^/]*\//, ""));
}

type Package = { name?: string; scripts?: Record<string, string> };

export function readPackage(dir: string): Package | null {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Package | null;
    return typeof pkg === "object" && pkg !== null
      ? { name: typeof pkg.name === "string" ? pkg.name : undefined, scripts: pkg.scripts ?? {} }
      : null;
  } catch {
    return null;
  }
}
