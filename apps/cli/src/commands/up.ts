import { existsSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isValidSlug, type ProjectDetailResponse, type SecretsListResponse } from "@hush/shared";
import { findProjectFile, nonEmpty, PROJECT_FILE } from "../config";
import {
  builtFromOthers,
  choose,
  type EnvFile,
  type EnvFolder,
  type EnvSet,
  hashOf,
  readEnvFolder,
} from "../env-files";
import { CliError, EXIT } from "../errors";
import { addToGitignore, everCommitted, isIgnored, repoRoot, toPosixRelative } from "../git";
import { ensureOk, envPath, HttpFailure, orgPath, request, requestJson, toCliError } from "../http";
import { readPackage, suggestName } from "../project-name";
import { askYes, readLine } from "../prompt";
import { compareSaved, read, send, type Target, warnCommitted, writeProjectFile } from "../save";
import { count, groupBy, list, printable, say, sum } from "../text";
import { ensureSignedIn } from "./login";

type Opts = { api?: string; org?: string; project?: string; yes?: boolean; overwrite?: boolean };
/** What an environment in hush is missing, and where it says something else than the files. */
type Changes = { set: EnvSet; add: Map<string, string>; differ: Map<string, string> };

/**
 * `hush up [-p NAME] [-y] [--overwrite]`: signs in, makes the project, brings in its env files and writes
 * `.hush.json`. Can run again at any time: it adds what is missing and never replaces a value without a yes.
 */
export async function up(opts: Opts): Promise<number> {
  const found = findProjectFile();
  const wanted = nonEmpty(opts.project);
  // Another project on purpose, such as one app of a monorepo.
  const file = found && (!wanted || wanted === found.data.project) ? found : null;
  const dir = file ? dirname(file.path) : process.cwd();
  if (existsSync(join(dir, PROJECT_FILE)) && !file) {
    throw new CliError(`${PROJECT_FILE} here names another project; delete it first`, EXIT.usage);
  }
  if (realpathSync(dir) === realpathSync(homedir())) {
    throw new CliError("this is your home folder; run hush up in the folder of a project", EXIT.usage);
  }
  const ask = process.stdin.isTTY && !opts.yes;
  const folder = readEnvFolder(dir);

  const ctx = await ensureSignedIn(opts);
  const { project, isNew } = await findProject(ctx, dir, { named: wanted ?? nonEmpty(file?.data.project), file, ask });
  const target: Target = { apiUrl: ctx.apiUrl, token: ctx.token, org: ctx.org, project };

  say(`Project   ${ctx.org}/${project}${isNew ? " (new)" : ""}`);
  await settleConflicts(folder, ask);
  const changes = await compare(target, folder, isNew);
  describe(folder, changes);

  const adds = changes.filter((c) => c.add.size > 0);
  const nothing = !isNew && adds.length === 0 && changes.every((c) => c.differ.size === 0) && file;
  if (!nothing && !ask && !opts.yes) {
    throw new CliError("nothing was changed yet; run hush up -y to go ahead", EXIT.usage);
  }
  if (ask && (isNew || adds.length > 0)) {
    const what = adds.length > 0 ? `Import ${count(sum(adds.map((c) => c.add.size)), "key")}?` : `Create ${project}?`;
    if (!(await askYes(what, true))) {
      say("Nothing was changed.");
      return 0;
    }
  }

  if (isNew) {
    await requestJson(ctx.apiUrl, ctx.token, orgPath(ctx.org, "/projects"), {
      method: "POST",
      body: { slug: project, name: project },
    });
  }
  for (const { set, add } of adds) await save(target, set.env, add, false);
  for (const { set, differ } of changes) {
    if (differ.size === 0) continue;
    const yes =
      opts.overwrite ||
      (ask && (await askYes(`${set.env}: replace ${list(differ.keys())} in hush with what your files say?`, false)));
    if (yes) {
      await save(target, set.env, differ, true);
      differ.clear();
    } else say(`Kept what hush has in ${set.env} for ${list(differ.keys())}.`);
  }

  if (!file) {
    const missing = writeProjectFile(dir, target, folder);
    say(`Wrote     ${PROJECT_FILE}. Commit it; it holds no secrets`);
    if (missing.length > 0) say(`Missing   ${list(missing)}: named in your example file, without a value in dev`);
  }
  await tidyGit(dir, folder, ask, opts.yes);
  if (ask) await offerDelete(dir, target, folder);
  say(`Done. Start with: hush run -- ${startCommand(dir)}`);
  return 0;
}

async function findProject(
  ctx: { apiUrl: string; token: string; org: string },
  dir: string,
  { named, file, ask }: { named?: string; file: { path: string } | null; ask: boolean },
): Promise<{ project: string; isNew: boolean }> {
  const exists = async (slug: string) => {
    if (!isValidSlug(slug)) {
      throw new CliError(`${JSON.stringify(slug)} can't be a project name: use a-z, 0-9 and -`, EXIT.usage);
    }
    try {
      await ensureOk(await request(ctx.apiUrl, ctx.token, orgPath(ctx.org, `/projects/${slug}`)));
      return true;
    } catch (e) {
      if (e instanceof HttpFailure && e.status === 404) return false;
      throw toCliError(e);
    }
  };

  if (named) {
    if (await exists(named)) return { project: named, isNew: false };
    if (!file) return { project: named, isNew: true };
    throw new CliError(
      `${PROJECT_FILE} names ${ctx.org}/${named}, which your account can't open. Ask its owner, or delete ${PROJECT_FILE} and run hush up again for a project of your own`,
      EXIT.general,
    );
  }

  let project = suggestName(dir);
  while (await exists(project)) {
    if (!ask) {
      throw new CliError(
        `hush already has a project ${project}. If it is this one, run hush up -p ${project}. If not, choose another name with -p`,
        EXIT.usage,
      );
    }
    if (await askYes(`hush already has a project ${project}. Is it this one?`, true)) return { project, isNew: false };
    project = (await readLine("Name for the new project: ")).trim();
    if (!project) throw new CliError("no name, so nothing was changed", EXIT.general);
  }
  return { project, isNew: true };
}

async function settleConflicts({ sets }: EnvFolder, ask: boolean): Promise<void> {
  for (const set of sets) {
    const groups = groupBy(set.conflicts, (c) => c.files.join("\0"));
    for (const conflicts of groups.values()) {
      const files = conflicts[0]?.files ?? [];
      const keys = conflicts.map((c) => c.key);
      const last = files.at(-1) ?? "";
      say(`${files.join(" and ")} disagree on ${list(keys)}.`);
      if (!ask) {
        say(`Taking ${last}, as your framework does.`);
        continue;
      }
      if (await askYes(`Take ${last}, as your framework does?`, true)) continue;
      const others = files.slice(0, -1).reverse();
      const picked = others.length === 1 ? others[0] : (await readLine(`Which file? (${others.join(", ")}) `)).trim();
      if (!picked || !others.includes(picked)) throw new CliError("no such file, so nothing was changed", EXIT.general);
      choose(set, keys, picked);
    }
  }
}

async function compare(target: Target, folder: EnvFolder, isNew: boolean): Promise<Changes[]> {
  if (isNew) return folder.sets.map((set) => ({ set, add: new Map(set.values), differ: new Map() }));
  const detail = await requestJson<ProjectDetailResponse>(
    target.apiUrl,
    target.token,
    orgPath(target.org, `/projects/${target.project}`),
  );
  const changes: Changes[] = [];
  for (const set of folder.sets) {
    if (!detail.environments.some((e) => e.slug === set.env)) {
      const why = `${target.project} has no environment ${set.env}`;
      folder.skipped.push(...set.files.map(({ name }) => ({ name, why })));
      continue;
    }
    const stored = await read(target, set.env);
    const add = new Map([...set.values].filter(([key]) => !Object.hasOwn(stored, key)));
    const differ = new Map([...set.values].filter(([key, v]) => Object.hasOwn(stored, key) && stored[key] !== v));
    if (differ.size > 0) await leaveShared(target, set.env, differ);
    changes.push({ set, add, differ });
  }
  return changes;
}

/** One that comes from a shared key is not changed from one project. */
async function leaveShared(target: Target, env: string, differ: Map<string, string>): Promise<void> {
  const { apiUrl, token, org, project } = target;
  const { secrets } = await requestJson<SecretsListResponse>(apiUrl, token, envPath(org, project, env, "/secrets"));
  const shared = secrets.filter((s) => s.shared && differ.delete(s.key)).map((s) => s.key);
  if (shared.length === 0) return;
  const come = shared.length === 1 ? "comes from a shared key" : "come from shared keys";
  say(`Kept      ${list(shared)} in ${env}: your files differ, but ${come}. Change that in the dashboard.`);
}

function describe(folder: EnvFolder, changes: Changes[]): void {
  const rows = changes.flatMap(({ set }) =>
    set.files.map((f) => [f.name, count(f.values.size, "key"), set.env] as const),
  );
  const width = (i: 0 | 1) => Math.max(0, ...rows.map((r) => r[i].length));
  rows.forEach(([name, keys, env], i) => {
    say(`${i ? "         " : "Found    "} ${name.padEnd(width(0))}  ${keys.padStart(width(1))}  -> ${env}`);
  });
  if (rows.length === 0) say("Found     no env files to import");

  for (const { set, add, differ } of changes) {
    const same = set.values.size - add.size - differ.size;
    if (same > 0 || differ.size > 0) {
      const parts = [`${add.size} new`, `${same} already in hush`];
      if (differ.size > 0) parts.push(`${differ.size} different: ${list(differ.keys())}`);
      say(`${set.env}: ${parts.join(", ")}`);
    }
    const built = builtFromOthers(set);
    if (built.length > 0) {
      say(`${set.env}: ${list(built)} ${built.length === 1 ? "names" : "name"} other keys, such as $NAME. hush keeps`);
      say("  that text as it is, so replace it with the finished value.");
    }
    for (const file of set.files) {
      for (const [why, items] of groupBy(file.leftOut, (l) => l.why)) {
        say(`Left out  ${file.name}: ${list(items.map((l) => l.what))} ${why}`);
      }
    }
  }
  for (const { name, why } of folder.skipped) say(`Skipped   ${name}: ${why}`);
}

/** Says what it did once hush has it for sure. */
async function save(target: Target, env: string, values: Map<string, string>, replace: boolean): Promise<void> {
  await send(target, env, values, replace);
  await compareSaved(target, env, values);
  say(`Saved     ${count(values.size, "key")} in ${env}, read back and compared`);
}

/** The real env files must not get into git, and the ones that did need new keys. */
async function tidyGit(dir: string, folder: EnvFolder, ask: boolean, yes = false): Promise<void> {
  const root = repoRoot(dir);
  if (!root) return;
  const here = realpathSync(dir);
  const paths = folder.sets.flatMap((s) => s.files.map((f) => toPosixRelative(root, join(here, f.name))));
  if (paths.length === 0) return;

  const committed = everCommitted(root, paths);
  if (committed.size > 0) {
    warnCommitted(committed);
  }
  const open = paths.filter((path) => !committed.has(path) && !isIgnored(root, path));
  if (open.length === 0) return;
  if (yes || (ask && (await askYes(`git doesn't ignore ${list(open)}. Add to .gitignore?`, true)))) {
    if (addToGitignore(root, open)) say(`Added     ${list(open.map(printable))} to .gitignore`);
    else
      say(
        `Careful:  .gitignore is a link to another file, so hush left it alone. Ignore ${list(open.map(printable))} yourself.`,
      );
  } else say(`Careful:  git doesn't ignore ${list(open)}.`);
}

/** Only files of which hush holds every value, and that nobody changed since. */
async function offerDelete(dir: string, target: Target, folder: EnvFolder): Promise<void> {
  const safe: EnvFile[] = [];
  for (const set of folder.sets) {
    if (folder.skipped.some((s) => set.files.some((f) => f.name === s.name))) continue;
    const stored = await read(target, set.env);
    for (const file of set.files) {
      const complete = file.leftOut.every((l) => l.why === "is empty");
      if (file.values.size > 0 && complete && [...file.values].every(([k, v]) => stored[k] === v)) safe.push(file);
    }
  }
  if (safe.length === 0) return;
  const names = safe.map((f) => f.name);
  if (!(await askYes(`hush has everything in ${list(names)}. Delete ${names.length === 1 ? "it" : "them"}?`, false))) {
    return;
  }
  for (const { name, hash } of safe) {
    const path = join(dir, name);
    if (hashOf(readFileSync(path, "utf8")) !== hash) say(`Kept      ${name}, because it changed in the meantime`);
    else {
      unlinkSync(path);
      say(`Deleted   ${name}`);
    }
  }
}

function startCommand(dir: string): string {
  const scripts = readPackage(dir)?.scripts;
  const script = scripts && ["dev", "start"].find((name) => Object.hasOwn(scripts, name));
  if (!script) return "<your command>";
  const has = (...names: string[]) => names.some((name) => existsSync(join(dir, name)));
  const runner = has("bun.lock", "bun.lockb")
    ? "bun"
    : has("pnpm-lock.yaml")
      ? "pnpm"
      : has("yarn.lock")
        ? "yarn"
        : "npm";
  return `${runner} run ${script}`;
}
