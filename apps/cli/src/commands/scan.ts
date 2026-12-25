import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, parse, resolve } from "node:path";
import {
  type ProjectsListResponse,
  type SecretRevealResponse,
  SHARED_PROJECT,
  type SharedKeysResponse,
  type SharedSource,
} from "@hush/shared";
import { normalizeApiUrl, PROJECT_FILE } from "../config";
import { builtFromOthers } from "../env-files";
import { CliError, EXIT } from "../errors";
import { type Found, findProjects, projectsIn, type SameValue, sameValues, type Use } from "../find-projects";
import { addToGitignore } from "../git";
import { ensureOk, envPath, HttpFailure, orgPath, request, requestJson, toCliError } from "../http";
import { askYes } from "../prompt";
import { compareSaved, type Link, link, read, send, type Target, warnCommitted, writeProjectFile } from "../save";
import { selectMany } from "../select";
import { count, groupBy, list, printable, say, sum } from "../text";
import { ensureSignedIn } from "./login";

type Opts = { api?: string; org?: string; yes?: boolean; dryRun?: boolean; noShared?: boolean };
type Context = { apiUrl: string; token: string; org: string };
/** What hush has before anything is saved. */
type InHush = { projects: Map<string, Set<string>>; shared: SharedKeysResponse | null };

const keysOf = (p: Found) => sum(p.folder.sets.map((s) => s.values.size));
const perEnv = (p: Found) => p.folder.sets.map((s) => `${s.env} ${s.values.size}`).join("  ");
const useId = (u: Use) => `${u.project}/${u.env}/${u.key}`;
/** Its env file is in the repo, and the repo says which of your projects to put it in. That is for you to decide. */
const cameWithRepo = (p: Found) => p.file !== null && p.committed.length > 0;

/**
 * `hush scan [FOLDER] [--dry-run] [-y] [--no-shared]`: finds every project with env files and brings the chosen ones
 * into hush. Can run again at any time: it adds what is missing and never replaces a value.
 */
export async function scan(opts: Opts, folder = "."): Promise<number> {
  const start = startFolder(folder);
  const ask = process.stdin.isTTY && process.stderr.isTTY && !opts.yes && !opts.dryRun;
  if (process.stderr.isTTY) say(`Looking through ${printable(start)}`);
  const { found, skipped } = findProjects(start);

  const files = sum(found.flatMap((p) => p.folder.sets.map((s) => s.files.length)));
  say(`${count(found.length, "project")}, ${count(files, "env file")}, ${count(sum(found.map(keysOf)), "key")}`);
  for (const { path, why } of skipped) say(`Skipped   ${printable(path)}: ${why}`);
  if (found.length === 0) return 0;

  const width = Math.min(40, Math.max(...found.map((p) => p.name.length)));
  const row = (p: Found) =>
    `${p.name.padEnd(width)}  ${perEnv(p)}${p.path === p.name ? "" : `  (${printable(p.path)})`}`;
  if (!ask) for (const p of found) say(`  ${row(p)}`);
  notes(found);

  if (opts.dryRun) {
    const same = opts.noShared ? [] : sameValues(found);
    if (same.length > 0) say("Same value in several projects, so it could be one shared key:");
    for (const s of same) say(`  ${describe(s)}`);
    say("Nothing was sent. Leave out --dry-run to import.");
    return 0;
  }
  if (!ask && !opts.yes) {
    throw new CliError("nothing was changed yet; run hush scan -y to import everything", EXIT.usage);
  }

  const chosen = await chooseProjects(found, row, ask);
  if (chosen.length === 0) {
    say("Nothing was changed.");
    return 0;
  }
  const ctx = await ensureSignedIn(opts);
  const inHush = await lookUp(ctx);
  const refused = new Map<string, string[]>();
  const refuse = (p: Found, why: string) => refused.set(why, [...(refused.get(why) ?? []), p.path]);
  const ready = chosen.filter((p) => {
    const why = whyNot(p, ctx, inHush);
    if (why) refuse(p, why);
    return !why;
  });

  const same = opts.noShared || !inHush.shared ? [] : await chooseShared(sameValues(ready), inHush, ask);
  const links = await saveShared(ctx, inHush, same);
  const done: Found[] = [];
  for (const p of ready) {
    try {
      await bring(ctx, inHush, p, links);
      done.push(p);
    } catch (e) {
      // A limit or a value it refused. The next project can still work, but not without a network or a sign-in.
      if (!(e instanceof CliError) || e.exitCode !== EXIT.general) throw e;
      refuse(p, e.message);
    }
  }
  await tidyGit(done, ask);

  for (const [why, paths] of refused) say(`Left out  ${list(paths.map(printable))}: ${why}`);
  if (done.length > 0) {
    say(`Done. ${count(done.length, "project")} in hush. In each folder: hush run -- <your command>`);
    say("Your env files are still there. hush up in a folder offers to delete the ones it has saved.");
  }
  if (refused.size === 0) return 0;
  say("Run hush scan again whenever you like. It only adds what is missing.");
  return EXIT.general;
}

function startFolder(folder: string): string {
  const path = resolve(folder);
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new CliError(`${printable(folder)} is not a folder`, EXIT.usage);
  }
  const real = realpathSync(path);
  if (real === realpathSync(homedir()) || real === parse(real).root) {
    throw new CliError(
      "that is too much to look through; name the folder with your projects: hush scan ~/code",
      EXIT.usage,
    );
  }
  return path;
}

function notes(found: Found[]): void {
  for (const p of found) {
    const at = (name: string) => printable(`${p.path}/${name}`);
    for (const set of p.folder.sets) {
      for (const [names, conflicts] of groupBy(set.conflicts, (c) => c.files.join(" and "))) {
        const last = conflicts[0]?.files.at(-1);
        say(
          `Note      ${printable(p.path)}: ${names} disagree on ${list(conflicts.map((c) => c.key))}. Taking ${last}.`,
        );
      }
      const built = builtFromOthers(set);
      if (built.length > 0)
        say(`Note      ${printable(p.path)}: ${list(built)} in ${set.env} names other keys, kept as it is`);
      for (const f of set.files) {
        for (const [why, items] of groupBy(f.leftOut, (l) => l.why)) {
          if (why !== "is empty") say(`Left out  ${at(f.name)}: ${list(items.map((l) => l.what))} ${why}`);
        }
      }
    }
    for (const { name, why } of p.folder.skipped) say(`Skipped   ${at(name)}: ${why}`);
  }
  const committed = found.flatMap((p) => p.committed.map((f) => printable(`${p.path}/${basename(f)}`)));
  if (committed.length > 0) warnCommitted(committed);
}

async function chooseProjects(found: Found[], row: (p: Found) => string, ask: boolean): Promise<Found[]> {
  if (ask) {
    const options = found.map((p) => ({ label: row(p), on: !cameWithRepo(p) }));
    const picked = await selectMany("Import into hush:", options);
    return found.filter((_, i) => picked?.includes(i));
  }
  const left = found.filter(cameWithRepo);
  if (left.length > 0) {
    say(`Left out  ${list(left.map((p) => printable(p.path)))}: the env file came with the repo. Run hush up there.`);
  }
  return found.filter((p) => !cameWithRepo(p));
}

const describe = ({ key, uses }: SameValue) => {
  const other = [...new Set(uses.map((u) => u.key))].filter((name) => name !== key);
  const also = other.length > 0 ? `, also named ${list(other)}` : "";
  return `${key}  ${count(projectsIn(uses), "project")}: ${list(new Set(uses.map((u) => u.project)))}${also}`;
};

async function chooseShared(all: SameValue[], { shared }: InHush, ask: boolean): Promise<SameValue[]> {
  const linked = new Set(shared?.keys.flatMap((k) => k.usedBy.map(useId)));
  const same = all.filter((s) => s.uses.some((u) => !linked.has(useId(u))));
  if (same.length === 0) return [];
  if (!ask) return same;
  const options = same.map((s) => ({ label: describe(s), on: true }));
  const picked = await selectMany("Same value in several projects. Keep it once, as a shared key:", options);
  return same.filter((_, i) => picked?.includes(i));
}

async function lookUp({ apiUrl, token, org }: Context): Promise<InHush> {
  const { projects } = await requestJson<ProjectsListResponse>(apiUrl, token, orgPath(org, "/projects"));
  return {
    projects: new Map(projects.map((p) => [p.slug, new Set(p.envs.map((e) => e.slug))])),
    shared: await readShared({ apiUrl, token, org }),
  };
}

/** Null from an API that is older than shared keys. */
async function readShared({ apiUrl, token, org }: Context): Promise<SharedKeysResponse | null> {
  try {
    const res = await ensureOk(await request(apiUrl, token, orgPath(org, "/shared")));
    return (await res.json()) as SharedKeysResponse;
  } catch (e) {
    if (e instanceof HttpFailure && e.status === 404) return null;
    throw toCliError(e);
  }
}

function whyNot({ file, name }: Found, ctx: Context, { projects }: InHush): string | null {
  if (!file) {
    return projects.has(name) ? `hush already has a project ${name}. Run hush up there to say if it is the same` : null;
  }
  // The file comes with the repo, so it can't choose where your keys go. It can only match where you are signed in.
  const sameApi = !file.api || normalized(file.api) === ctx.apiUrl;
  if (!sameApi) return `${PROJECT_FILE} names another hush`;
  if ((file.org && file.org !== ctx.org) || !projects.has(name)) {
    return `${PROJECT_FILE} names a project your account can't open`;
  }
  return null;
}

function normalized(url: string): string | null {
  try {
    return normalizeApiUrl(url);
  } catch {
    return null;
  }
}

/** Saves each value once, in every environment that needs it. Answers which name in which project can link to it. */
async function saveShared(ctx: Context, { shared }: InHush, same: SameValue[]): Promise<Map<string, SharedSource>> {
  const target: Target = { ...ctx, project: SHARED_PROJECT };
  const links = new Map<string, SharedSource>();
  const values = new Map<string, Map<string, string>>();
  for (const { key, value, uses } of same) {
    for (const env of new Set(uses.map((u) => u.env))) {
      if (shared?.keys.find((k) => k.key === key)?.values[env]) {
        const path = envPath(ctx.org, SHARED_PROJECT, env, `/secrets/${key}`);
        const there = await requestJson<SecretRevealResponse>(ctx.apiUrl, ctx.token, path, { patient: true });
        if (there.value !== value) {
          say(`Note      the shared key ${key} has another value in ${env}, so your projects keep their own`);
          continue;
        }
      } else values.set(env, (values.get(env) ?? new Map<string, string>()).set(key, value));
      for (const u of uses) if (u.env === env) links.set(useId(u), { key, env });
    }
  }
  try {
    for (const [env, all] of values) await send(target, env, all);
  } catch (e) {
    if (!(e instanceof CliError) || e.exitCode !== EXIT.general) throw e;
    say(`Note      no shared keys: ${e.message}`);
    return new Map();
  }
  const names = new Set([...values.values()].flatMap((all) => [...all.keys()]));
  if (names.size > 0) say(`Saved     ${count(names.size, "shared key")}: ${list(names)}`);
  return links;
}

async function bring(ctx: Context, inHush: InHush, p: Found, links: Map<string, SharedSource>): Promise<void> {
  const target: Target = { ...ctx, project: p.name };
  const envs = inHush.projects.get(p.name);
  const linked = new Set(inHush.shared?.keys.flatMap((k) => k.usedBy.map(useId)));
  let missing: string[] = [];
  if (!envs) {
    await requestJson(ctx.apiUrl, ctx.token, orgPath(ctx.org, "/projects"), {
      method: "POST",
      body: { slug: p.name, name: p.name },
      patient: true,
    });
    // Right away, so a scan that stops halfway goes on in the same project next time.
    missing = writeProjectFile(p.dir, target, p.folder);
  }

  const results: string[] = [];
  for (const { env, values } of p.folder.sets) {
    if (envs && !envs.has(env)) {
      say(`Skipped   ${p.name}: it has no environment ${env}`);
      continue;
    }
    const stored = envs ? await read(target, env) : {};
    const plain = new Map<string, string>();
    const fresh: Link[] = [];
    const swap: Link[] = [];
    const kept: string[] = [];
    for (const [key, value] of values) {
      const id = useId({ project: p.name, env, key });
      const shared = links.get(id);
      const has = Object.hasOwn(stored, key);
      if (has && stored[key] !== value) kept.push(key);
      else if (shared && !linked.has(id)) (has ? swap : fresh).push({ key, shared });
      else if (!has) plain.set(key, value);
    }
    if (plain.size > 0) await send(target, env, plain);
    if (fresh.length > 0) await link(target, env, fresh);
    if (swap.length > 0) await link(target, env, swap, true);
    if (plain.size + fresh.length + swap.length > 0) {
      await compareSaved(target, env, new Map([...values].filter(([key]) => !kept.includes(key))));
      const shared = fresh.length + swap.length;
      results.push(`${count(plain.size + shared, "key")} in ${env}${shared > 0 ? ` (${shared} shared)` : ""}`);
    }
    if (kept.length > 0) say(`Kept      what hush has in ${p.name} ${env} for ${list(kept)}. Your files differ.`);
  }
  say(`${envs ? "Updated  " : "Created  "} ${p.name}: ${results.join(", ") || "nothing new"}`);
  if (missing.length > 0)
    say(`Missing   ${p.name}: ${list(missing)}, named in the example file without a value in dev`);
}

async function tidyGit(done: Found[], ask: boolean): Promise<void> {
  const open = done.filter((p) => p.root && p.open.length > 0);
  if (open.length === 0) return;
  const names = open.flatMap((p) => p.open.map((f) => printable(`${p.path}/${basename(f)}`)));
  if (ask && !(await askYes(`git doesn't ignore ${list(names)}. Add to .gitignore?`, true))) return;
  for (const [root, inRoot] of groupBy(open, (p) => p.root ?? "")) {
    const names = list(inRoot.flatMap((p) => p.open.map((f) => printable(`${p.path}/${basename(f)}`))));
    const added = addToGitignore(
      root,
      inRoot.flatMap((p) => p.open),
    );
    if (added) say(`Added     ${names} to .gitignore`);
    else say(`Careful:  the .gitignore there is a link to another file. Ignore ${names} yourself.`);
  }
}
