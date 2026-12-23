import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExportResponse } from "@hush/shared";
import { type CommonFlags, isProdEnv, nonEmpty, PROJECT_FILE, type ProjectFile, resolveTarget } from "../config";
import { CliError, EXIT } from "../errors";
import { envPath, requestJson } from "../http";
import { readHidden, readLine } from "../prompt";
import {
  getProjectName,
  listProjectEnv,
  planPush,
  pushProjectEnv,
  VERCEL_TARGETS,
  type VercelLink,
  type VercelTarget,
} from "../vercel";

export type PushVercelOpts = CommonFlags & {
  target?: string;
  vercelProject?: string;
  vercelTeam?: string;
  only?: string;
  dryRun?: boolean;
  yes?: boolean;
};

export const PUSH_USAGE =
  "usage: hush push vercel [-p project] [-e env] [--target production|preview|development] [--vercel-project ID] [--vercel-team ID] [--only KEY,KEY] [--dry-run] [-y]";

function resolveVercelTarget(flag: string | undefined, env: string): VercelTarget {
  if (flag !== undefined) {
    const found = VERCEL_TARGETS.find((t) => t === flag);
    if (!found) throw new CliError(`invalid --target "${flag}" (expected ${VERCEL_TARGETS.join(", ")})`, EXIT.usage);
    return found;
  }
  if (isProdEnv(env)) return "production";
  if (env === "staging" || env === "preview") return "preview";
  if (env === "dev" || env === "development") return "development";
  throw new CliError(`no default Vercel target for environment "${env}"; pass --target`, EXIT.usage);
}

/** `--only` > `push.vercel` in `.hush.json` > null (every key). */
function selectedKeys(only: string | undefined, pf: ProjectFile | undefined): string[] | null {
  const fromFile: unknown = pf?.push?.vercel;
  if (only === undefined && fromFile === undefined) return null;
  const list = only !== undefined ? only.split(",").map((k) => k.trim()) : fromFile;
  if (!Array.isArray(list) || list.length === 0 || !list.every((k) => typeof k === "string" && k)) {
    const where = only !== undefined ? "--only" : `"push.vercel" in ${PROJECT_FILE}`;
    throw new CliError(`${where} must list at least one key name`, EXIT.usage);
  }
  return [...new Set(list as string[])];
}

/** Flags > `VERCEL_PROJECT_ID` / `VERCEL_ORG_ID` > `.vercel/project.json` in cwd. A team never mixes with another source's project. */
function resolveVercelProject(opts: PushVercelOpts): { projectId: string; teamId?: string } {
  const team = (id: string | undefined) => (id?.startsWith("team_") ? id : undefined);
  const flagTeam = nonEmpty(opts.vercelTeam);
  if (flagTeam && !team(flagTeam)) throw new CliError("--vercel-team must be a team ID (team_...)", EXIT.usage);
  const envProject = nonEmpty(process.env.VERCEL_PROJECT_ID);
  const envTeam = team(nonEmpty(process.env.VERCEL_ORG_ID));

  const flagProject = nonEmpty(opts.vercelProject);
  if (flagProject) return { projectId: flagProject, teamId: flagTeam ?? envTeam };
  if (envProject) return { projectId: envProject, teamId: flagTeam ?? envTeam };

  const file = join(process.cwd(), ".vercel", "project.json");
  if (existsSync(file)) {
    let link: { projectId?: unknown; orgId?: unknown } | null = null;
    try {
      link = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      // reported below
    }
    if (typeof link?.projectId !== "string" || !link.projectId) {
      throw new CliError(`${file} is not a valid Vercel link; run: vercel link`, EXIT.usage);
    }
    return {
      projectId: link.projectId,
      teamId: flagTeam ?? team(typeof link.orgId === "string" ? link.orgId : undefined),
    };
  }
  throw new CliError("no Vercel project: run vercel link here, or pass --vercel-project", EXIT.usage);
}

/**
 * `hush push vercel`: copies one hush environment into one Vercel target.
 * Values go straight from this process to Vercel; nothing is written to disk and only key names are printed.
 * Never deletes: other keys already in Vercel are listed and left alone.
 */
export async function pushVercel(opts: PushVercelOpts): Promise<number> {
  const project = resolveVercelProject(opts);
  const source = await resolveTarget(opts);
  const target = resolveVercelTarget(opts.target, source.env);
  const selected = selectedKeys(opts.only, source.projectFile);
  const interactive = Boolean(process.stdin.isTTY);
  if (!opts.dryRun && !opts.yes && !interactive) {
    throw new CliError("not a terminal: pass -y to push, or --dry-run to preview", EXIT.usage);
  }

  let token = nonEmpty(process.env.VERCEL_TOKEN);
  if (!token && interactive) token = nonEmpty((await readHidden("Vercel token (vercel.com/account/tokens): ")).trim());
  if (!token) throw new CliError("no Vercel token: set VERCEL_TOKEN", EXIT.auth);
  const link: VercelLink = { token, ...project };

  // Key names are enough for the plan. Values are exported (and audited) only once the push is confirmed.
  const name = await getProjectName(link);
  const from = `${source.org}/${source.project}/${source.env}`;
  const list = await requestJson<{ secrets: { key: string }[] }>(
    source.apiUrl,
    source.token,
    envPath(source.org, source.project, source.env, "/secrets"),
  );
  const inHush = list.secrets.map((s) => s.key);
  // A half-filled environment is worse than none, so a listed key that hush lacks stops the push.
  const missing = (selected ?? []).filter((k) => !inHush.includes(k));
  if (missing.length > 0) {
    throw new CliError(`missing from ${from}: ${missing.join(", ")}; nothing was pushed`, EXIT.general);
  }
  const wanted = selected ?? inHush;
  const existing = await listProjectEnv(link, target);
  const plan = planPush(wanted, existing, target);

  const say = (s: string) => process.stderr.write(`${s}\n`);
  say(`${from} -> Vercel ${name} (${link.teamId ?? "personal account"}), ${target}`);
  if (plan.create.length) say(`  create: ${plan.create.join(", ")}`);
  if (plan.update.length) say(`  overwrite: ${plan.update.join(", ")}`);
  for (const b of plan.blocked) say(`  skip: ${b.key} (${b.reason})`);
  if (plan.extra.length) say(`  already in Vercel, left alone: ${plan.extra.join(", ")}`);
  const unlisted = inHush.filter((k) => !wanted.includes(k));
  if (unlisted.length) say(`  not selected: ${unlisted.sort().join(", ")}`);

  const keys = [...plan.create, ...plan.update];
  const skipped = plan.blocked.length > 0 ? EXIT.general : EXIT.ok;
  if (keys.length === 0) {
    say("Nothing to push.");
    return skipped;
  }
  if (opts.dryRun) {
    say("Dry run: nothing was pushed.");
    return skipped;
  }
  if (!opts.yes) {
    const answer = (await readLine(`Push ${keys.length} to Vercel ${target}? [y/N] `)).trim();
    if (!/^y(es)?$/i.test(answer)) {
      say("Aborted.");
      return 0;
    }
  }

  const secrets = await requestJson<ExportResponse>(
    source.apiUrl,
    source.token,
    envPath(source.org, source.project, source.env, "/export"),
  );
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = secrets[key];
    if (value === undefined) throw new CliError(`${key} changed in hush during the push; run it again`, EXIT.general);
    values[key] = value;
  }

  const failed = await pushProjectEnv(link, target, values);
  for (const f of failed) say(`hush: Vercel rejected ${f.key} (${f.code})`);
  say(`Pushed ${keys.length - failed.length} of ${wanted.length}. Redeploy for Vercel to use them.`);
  return failed.length > 0 ? EXIT.general : skipped;
}
