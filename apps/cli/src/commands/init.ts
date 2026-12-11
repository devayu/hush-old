import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isValidSlug } from "@quickie/shared";
import { PROJECT_FILE, type ProjectFile, resolveApiUrl, resolveToken } from "../config";
import { CliError, EXIT } from "../errors";
import { getMe } from "../http";

/**
 * `quickie init -p <project> [-e <env>] [--org <org>] [--force]` writes
 * `.quickie.json` in cwd. It never contains secrets or tokens.
 * M0: requires `-p` (the interactive project picker needs the projects list, M2).
 */
export async function init(opts: {
  api?: string;
  org?: string;
  project?: string;
  env?: string;
  force?: boolean;
}): Promise<number> {
  const path = join(process.cwd(), PROJECT_FILE);
  if (existsSync(path) && !opts.force) {
    throw new CliError(`${PROJECT_FILE} already exists; pass --force to overwrite`, EXIT.usage);
  }
  const project = opts.project ?? process.env.QUICKIE_PROJECT;
  if (!project) throw new CliError("pass -p <project>", EXIT.usage);
  const environment = opts.env ?? process.env.QUICKIE_ENV ?? "dev";
  for (const s of [project, environment]) {
    if (!isValidSlug(s)) throw new CliError(`invalid slug: ${s}`, EXIT.usage);
  }

  const api = resolveApiUrl(opts.api, undefined);
  let org = opts.org ?? process.env.QUICKIE_ORG;
  if (!org) {
    const me = await getMe(api, resolveToken(api));
    org = me.orgs[0]?.slug;
    if (!org) throw new CliError("this token has no org", EXIT.auth);
  }

  const data: ProjectFile = { api, org, project, environment };
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  process.stderr.write(`Wrote ${PROJECT_FILE} (${org}/${project}/${environment}). Commit it; it holds no secrets.\n`);
  return 0;
}
