import { type Dirent, existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { isValidSlug } from "@hush/shared";
import { SKIPPED_DIRS } from "./code-uses";
import { PROJECT_FILE, type ProjectFile } from "./config";
import { type EnvFolder, readEnvFolder } from "./env-files";
import { everCommitted, isIgnored, isLink, repoRoot, toPosixRelative } from "./git";
import { suggestName } from "./project-name";
import { groupBy } from "./text";

export type Found = {
  dir: string;
  /** The folder as the person knows it, from where they started. */
  path: string;
  /** The project it belongs to, or the name for a new one. */
  name: string;
  file: ProjectFile | null;
  folder: EnvFolder;
  /** Env files that git has, or once had, from the root of the repo. */
  committed: string[];
  /** Env files that git would take in. */
  open: string[];
  root: string | null;
};

/** Every folder below `start` with env files to import. Reads only; nothing is sent anywhere. */
export function findProjects(start: string): { found: Found[]; skipped: { path: string; why: string }[] } {
  const top = realpathSync(start);
  const found: Found[] = [];
  const skipped: { path: string; why: string }[] = [];
  const names = new Set<string>();

  for (const dir of foldersWithEnvFiles(top)) {
    const path = toPosixRelative(top, dir) || basename(top);
    let folder: EnvFolder;
    let file: ProjectFile | null;
    try {
      folder = readEnvFolder(dir);
      file = readProjectFile(dir);
    } catch {
      skipped.push({ path, why: `its ${PROJECT_FILE} can't be used` });
      continue;
    }
    if (folder.sets.every((s) => s.values.size === 0)) continue;

    const root = repoRoot(dir);
    const files = folder.sets.flatMap((s) =>
      s.files.map((f) => (root ? toPosixRelative(root, join(dir, f.name)) : "")),
    );
    const past = root ? everCommitted(root, files) : new Set<string>();
    found.push({
      dir,
      path,
      name: file?.project ?? freeName(dir, names),
      file,
      folder,
      committed: [...past],
      open: root ? files.filter((f) => !past.has(f) && !isIgnored(root, f)) : [],
      root,
    });
  }
  return { found, skipped };
}

/** Two folders can have the same name, such as two checkouts of one repo. */
function freeName(dir: string, taken: Set<string>): string {
  const wanted = suggestName(dir);
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted}-${n}`;
  taken.add(name);
  return name;
}

function readProjectFile(dir: string): ProjectFile | null {
  const path = join(dir, PROJECT_FILE);
  if (isLink(path)) throw new Error("a link");
  if (!existsSync(path)) return null;
  const data = JSON.parse(readFileSync(path, "utf8")) as ProjectFile;
  if (typeof data.project !== "string" || !isValidSlug(data.project)) throw new Error("no project");
  return data;
}

function* foldersWithEnvFiles(dir: string): Generator<string> {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  // The insides of a git repo, not a project. Someone else's clone can hide one, with settings of its own.
  if (["HEAD", "objects", "refs"].every((name) => entries.some((e) => e.name === name))) return;
  if (entries.some((e) => e.name === ".env" || e.name.startsWith(".env."))) yield dir;
  // A link is not a folder here, so nothing outside is reached and no circle is walked twice.
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isDirectory() && !e.name.startsWith(".") && !SKIPPED_DIRS.has(e.name))
      yield* foldersWithEnvFiles(join(dir, e.name));
  }
}

export type Use = { project: string; env: string; key: string };
/** One value that several projects have. The value stays on this computer until someone chooses to share it. */
export type SameValue = { key: string; value: string; uses: Use[] };

const LOCAL = /localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal/i;
const PLAIN_URL = /^[a-z][a-z0-9+.-]*:\/\/[^@?\s]*$/i;
const NAMES_A_KEY = /\$\{?[A-Z_]/;
const PLACEHOLDER = /change[-_ ]?me|replace[-_ ]|placeholder|^<.*>$|^x+$|\byour[-_ ]/i;

/** Settings such as `true`, `3000` or `production`, addresses and leftovers from an example are equal by chance. */
export const worthSharing = (value: string) =>
  value.length >= 12 &&
  /[^a-z]/i.test(value) &&
  ![LOCAL, PLAIN_URL, NAMES_A_KEY, PLACEHOLDER].some((ordinary) => ordinary.test(value));

/**
 * Values that two or more projects have, most used first. In one environment only one shared key can have a name, so
 * when two values want it, the one with more projects gets it.
 */
export function sameValues(projects: Iterable<{ name: string; folder: EnvFolder }>): SameValue[] {
  const uses: (Use & { value: string })[] = [];
  for (const { name, folder } of projects) {
    for (const { env, values } of folder.sets) {
      for (const [key, value] of values) if (worthSharing(value)) uses.push({ project: name, env, key, value });
    }
  }
  const groups = [...groupBy(uses, (u) => u.value)]
    .map(([value, all]) => ({ value, uses: all, projects: projectsIn(all) }))
    .filter((g) => g.projects > 1)
    .sort((a, b) => b.projects - a.projects);

  const claimed = new Set<string>();
  return groups.flatMap(({ value, uses: all }) => {
    const key = [...groupBy(all, (u) => u.key)].sort(([, a], [, b]) => b.length - a.length)[0]?.[0] ?? "";
    const free = all.filter((u) => !claimed.has(`${u.env}/${key}`));
    if (projectsIn(free) < 2) return [];
    for (const u of free) claimed.add(`${u.env}/${key}`);
    return [{ key, value, uses: free.map(({ project, env, key: name }) => ({ project, env, key: name })) }];
  });
}

export const projectsIn = (uses: { project: string }[]) => new Set(uses.map((u) => u.project)).size;
